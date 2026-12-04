/* 快捷入口：把常用画布从左侧树里拎出来，顶栏一颗书签保存、一颗书签列表打开。
 *
 * 保存的粒度是「面板」：记下画布 id + 块 id，打开时切画布并把这个块
 * 定位到视野中央、顺手选中。只记画布时点进去还得自己再找一遍，等于没用。
 * 画布被删、改名或移动后 id 对不上，这条快捷方式就标红并提示已失效，
 * 不自动删——用户可能只是暂时挪走了。 */

import { confirmDialog, promptDialog } from "../dialog.js";
import { agentRevealBlock, closeReader, current, findItem, flashItem, panelTreeLabel, readerActive, select, selectedIds, showToast, switchTo } from "../canvas.js";
import { listCanvases } from "../canvas-store.js";
import { openMenu } from "../menu.js";

const STORAGE_KEY = "inspace.shortcuts.v1";
const MAX_NAME = 80;

let pop = null;
let listEl = null;
let headCount = null;
let validSet = null;
let openToken = 0;

function loadShortcuts() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((one) => one && typeof one.canvasId === "string" && one.canvasId)
      .map((one) => ({
        id: String(one.id || ""),
        canvasId: one.canvasId,
        /* itemId 指向具体的面板；老数据没有这一项，按画布级处理 */
        itemId: String(one.itemId || ""),
        name: String(one.name || one.canvasId.split("/").pop() || "未命名画布"),
        canvasName: String(one.canvasName || ""),
        treePath: String(one.treePath || one.canvasId.replace(/\//g, "\\")),
        diskPath: String(one.diskPath || ""),
        createdAt: Number(one.createdAt) || 0,
      }));
  } catch {
    return [];
  }
}

function saveShortcuts(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    showToast("快捷入口保存失败：本地存储不可用");
  }
}

function newId() {
  return globalThis.crypto?.randomUUID?.() || `sc-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function canvasName(meta) {
  return String(meta?.name || meta?.id?.split("/").pop() || "未命名画布").slice(0, MAX_NAME);
}

function hasShortcut(canvasId, itemId = "") {
  return loadShortcuts().some((one) => one.canvasId === canvasId && one.itemId === itemId);
}

/* 当前选中的单个面板；多选、没选、只选了连线时返回 null */
function currentPanel() {
  if (!current) return null;
  const ids = [...selectedIds].filter((id) => findItem(id)?.type !== "connector");
  if (ids.length !== 1) return null;
  const item = findItem(ids[0]);
  return item ? { item, label: panelTreeLabel(item) } : null;
}

/** 当前面板是否已经在快捷入口里；没有选中面板时按钮仍然可点，点了给提示。 */
export function refreshShortcutControls() {
  const add = document.getElementById("canvas-shortcut-add");
  if (!add) return;
  const panel = currentPanel();
  const exists = Boolean(current && panel && hasShortcut(current.meta.id, panel.item.id));
  /* 已保存时不藏按钮，只灰掉：位置稳定，也让人知道「这个已经收过了」 */
  add.hidden = !current;
  add.disabled = exists;
  add.title = exists ? "这个面板已在快捷入口中" : panel ? "把当前面板保存到快捷入口" : "先在画布上选中一个面板";
}

/** 把当前面板加入快捷入口；同一个块重复收藏只提示，不写第二份。 */
function addCurrentShortcut() {
  if (!current) return;
  const panel = currentPanel();
  if (!panel) {
    showToast("先在画布上选中一个面板，再收进快捷入口");
    return;
  }
  const canvasId = current.meta.id;
  const itemId = panel.item.id;
  const list = loadShortcuts();
  if (list.some((one) => one.canvasId === canvasId && one.itemId === itemId)) {
    showToast("这个面板已经在快捷入口里了");
    refreshShortcutControls();
    return;
  }
  const item = {
    id: newId(),
    canvasId,
    itemId,
    name: panel.label,
    canvasName: canvasName(current.meta),
    treePath: canvasId.replace(/\//g, "\\"),
    diskPath: String(current.meta.path || ""),
    createdAt: Date.now(),
  };
  list.unshift(item);
  saveShortcuts(list);
  refreshShortcutControls();
  showToast(`已加入快捷入口：${item.name}`);
}

async function renameShortcut(id) {
  const list = loadShortcuts();
  const one = list.find((item) => item.id === id);
  if (!one) return;
  const value = await promptDialog({
    title: "修改快捷方式名称",
    value: one.name,
    okText: "保存",
    /* 改名框只认「取消 / Esc」，点外面不关，避免误触把输入丢了 */
    dismissible: false,
  });
  if (value == null) return;
  const name = String(value).trim().slice(0, MAX_NAME);
  if (!name) return;
  one.name = name;
  saveShortcuts(list);
  renderShortcutList();
}

async function showShortcutPath(id) {
  const one = loadShortcuts().find((item) => item.id === id);
  if (!one) return;
  const lines = [`面板：${one.name}`, `画布路径：${one.treePath}`];
  if (one.diskPath) lines.push(`磁盘路径：${one.diskPath}`);
  await confirmDialog({
    title: "快捷方式原路径",
    message: lines.join("\n"),
    okText: "知道了",
    cancelText: "",
    /* 只读信息框同样只认「知道了 / Esc」，点外面不关 */
    dismissible: false,
  });
}

async function deleteShortcut(id) {
  const one = loadShortcuts().find((item) => item.id === id);
  if (!one) return;
  const ok = await confirmDialog({
    title: "删除快捷方式",
    message: `从快捷入口移除「${one.name}」？画布和面板本身都不会被删除。`,
    okText: "删除",
    danger: true,
  });
  if (!ok) return;
  saveShortcuts(loadShortcuts().filter((item) => item.id !== id));
  renderShortcutList();
  refreshShortcutControls();
}

function renderShortcutList() {
  if (!pop || !listEl) return;
  const list = loadShortcuts();
  if (headCount) headCount.textContent = String(list.length);
  listEl.textContent = "";
  if (!list.length) {
    const empty = document.createElement("p");
    empty.className = "shortcut-empty";
    empty.textContent = "还没有快捷入口";
    listEl.append(empty);
    return;
  }
  for (const one of list) {
    const invalid = validSet ? !validSet.has(one.canvasId) : false;
    const item = document.createElement("button");
    item.type = "button";
    item.className = "shortcut-item";
    item.dataset.id = one.id;
    if (invalid) item.classList.add("is-invalid");

    const name = document.createElement("span");
    name.className = "shortcut-item-name";
    name.textContent = one.name;
    if (invalid) {
      const badge = document.createElement("span");
      badge.className = "shortcut-item-badge";
      badge.textContent = "已失效";
      name.append(badge);
    }
    const path = document.createElement("span");
    path.className = "shortcut-item-path";
    /* 名字已经是面板名了，第二行给画布名，一眼看出这块在哪儿 */
    path.textContent = one.canvasName || one.treePath;
    item.append(name, path);

    item.addEventListener("click", async () => {
      if (validSet && !validSet.has(one.canvasId)) {
        item.classList.add("is-invalid");
        showToast("快捷方式已失效：原画布已不在创建时的路径");
        return;
      }
      closeShortcutPopover();
      /* 阅读态里点快捷方式：先退出阅读层，别带着旧画布的正文切到新画布。
         画布级的快捷方式也要退，所以放在 switchTo 之前统一处理 */
      if (readerActive()) closeReader();
      try {
        await switchTo(one.canvasId);
      } catch {
        item.classList.add("is-invalid");
        showToast("快捷方式已失效：原画布已不在创建时的路径");
        return;
      }
      /* 面板级的还要落到那个块上：选中并推到视野中央，否则进去还得自己找 */
      if (one.itemId) {
        const target = findItem(one.itemId);
        if (!target) {
          item.classList.add("is-invalid");
          showToast("快捷方式已失效：这个面板已经不在了");
          return;
        }
        select(one.itemId);
        try {
          await agentRevealBlock(one.itemId);
        } catch {
          /* 定位失败只是没居中，块本身已经选中了 */
        }
        flashItem(one.itemId);
      }
    });

    item.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openMenu(
        event.clientX,
        event.clientY,
        [
          { label: "修改名称…", onClick: () => void renameShortcut(one.id) },
          { label: "查看原路径", onClick: () => void showShortcutPath(one.id) },
          { label: "删除", danger: true, onClick: () => void deleteShortcut(one.id) },
        ],
        { label: "快捷方式" },
      );
    });

    listEl.append(item);
  }
}

function closeShortcutPopover() {
  openToken += 1;
  if (!pop) return;
  pop.remove();
  pop = null;
  listEl = null;
  headCount = null;
  const entry = document.getElementById("canvas-shortcut-entry");
  entry?.classList.remove("is-active");
}

async function openShortcutPopover() {
  if (pop) {
    closeShortcutPopover();
    return;
  }
  const entry = document.getElementById("canvas-shortcut-entry");
  if (!entry) return;
  const token = ++openToken;

  pop = document.createElement("div");
  pop.className = "shortcut-pop";
  pop.setAttribute("role", "menu");

  const head = document.createElement("div");
  head.className = "shortcut-pop-head";
  const title = document.createElement("span");
  title.className = "shortcut-pop-title";
  title.textContent = "快捷入口";
  headCount = document.createElement("span");
  headCount.textContent = "0";
  head.append(title, headCount);

  listEl = document.createElement("div");
  listEl.className = "shortcut-list";
  pop.append(head, listEl);

  const rect = entry.getBoundingClientRect();
  pop.style.top = `${Math.round(rect.bottom + 6)}px`;
  pop.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`;
  document.body.append(pop);
  entry.classList.add("is-active");

  /* 先渲染本地列表，再补一次有效性；查不到画布时宁可不标红，也不要误伤 */
  validSet = null;
  renderShortcutList();
  try {
    const canvases = await listCanvases();
    if (token !== openToken || !pop) return;
    validSet = new Set(canvases.map((one) => one.id));
    renderShortcutList();
  } catch {
    /* 列表打不开就维持「未校验」，真正点击时 switchTo 还会再兜一次底 */
  }
}

export function initShortcutUi() {
  const add = document.getElementById("canvas-shortcut-add");
  const entry = document.getElementById("canvas-shortcut-entry");
  if (!add || !entry) return;

  if (!add.dataset.bound) {
    add.dataset.bound = "1";
    add.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      addCurrentShortcut();
    });
  }

  if (!entry.dataset.bound) {
    entry.dataset.bound = "1";
    entry.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void openShortcutPopover();
    });
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!pop) return;
        if (pop.contains(event.target) || entry.contains(event.target)) return;
        closeShortcutPopover();
      },
      true,
    );
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && pop) {
        event.preventDefault();
        closeShortcutPopover();
      }
    });
    window.addEventListener("resize", closeShortcutPopover);
  }

  refreshShortcutControls();
}

export { closeShortcutPopover };
