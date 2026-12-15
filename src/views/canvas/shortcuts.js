/* 收藏夹：顶栏「收藏」按钮弹出的树形收藏面板。
 *
 * 数据独立存 localStorage，旧的「快捷入口」列表不再迁移，初始化时直接清掉。
 * 分组支持嵌套：root 是虚拟根，每个分组各有 groups / items；selectedGroupId
 * 决定「立即收藏」写进哪一层，空串表示根目录。 */

import { confirmDialog, promptDialog } from "../dialog.js";
import {
  agentRevealBlock,
  closeReader,
  current,
  findItem,
  flashItem,
  panelTreeLabel,
  readerActive,
  select,
  selectedIds,
  showToast,
  switchTo,
} from "../canvas.js";
import { listCanvases } from "../canvas-store.js";
import { openMenu } from "../menu.js";

const STORAGE_KEY = "inspace.favorites.v1";
const OLD_KEY = "inspace.shortcuts.v1";
const MAX_NAME = 80;

const ICON = {
  /* 顶栏图标：星号 / 文件夹右下角带圆形加号徽标 */
  starAdd:
    '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="m8.6 2.6 1.9 3.9 4.3.6-3.1 3.1.8 4.3-3.9-2-3.9 2 .8-4.3-3.1-3.1 4.3-.6z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><circle class="favorite-badge-bg" cx="15" cy="14.8" r="3.6" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M15 13.3v3m-1.5-1.5h3" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>',
  folderAdd:
    '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M2.5 5.2h5l1.6 1.8h7.6v8.2H2.5z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><circle class="favorite-badge-bg" cx="15" cy="14.8" r="3.6" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M15 13.3v3m-1.5-1.5h3" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>',
  star: '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="m10 3 2.1 4.3 4.7.7-3.4 3.3.8 4.7-4.2-2.2-4.2 2.2.8-4.7-3.4-3.3 4.7-.7z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  folder:
    '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M3 5.4h5l1.6 1.8h7.4v8.3H3z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
};

let pop = null;
let listEl = null;
let addBtn = null;
let validSet = null;
let openToken = 0;
let editingGroupId = "";
/* 分组展开状态只管当前这次弹层的观感，不写 localStorage */
let expanded = new Set();

/* ---------- 数据 ---------- */

function emptyGroup(name = "") {
  return { id: "", name, groups: [], items: [] };
}
function emptyData() {
  return { version: 1, root: emptyGroup(), selectedGroupId: "" };
}
function normalizeGroup(raw) {
  const node = raw && typeof raw === "object" ? raw : {};
  return {
    id: String(node.id || ""),
    name: String(node.name || "未命名分组").slice(0, MAX_NAME),
    groups: Array.isArray(node.groups) ? node.groups.map(normalizeGroup) : [],
    items: Array.isArray(node.items) ? node.items.map(normalizeItem).filter(Boolean) : [],
  };
}
function normalizeItem(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.canvasId !== "string" || !raw.canvasId) return null;
  return {
    id: String(raw.id || ""),
    kind: raw.kind === "panel" ? "panel" : "space",
    canvasId: raw.canvasId,
    itemId: String(raw.itemId || ""),
    name: String(raw.name || "未命名收藏").slice(0, MAX_NAME),
    canvasName: String(raw.canvasName || ""),
    treePath: String(raw.treePath || raw.canvasId.replace(/\//g, "\\")),
    diskPath: String(raw.diskPath || ""),
    createdAt: Number(raw.createdAt) || 0,
  };
}
function loadData() {
  /* 旧快捷入口不迁移：发现就清掉，避免同一个 key 继续参与逻辑 */
  try {
    localStorage.removeItem(OLD_KEY);
  } catch {
    /* 本地存储不可用时下面也会走空数据兜底 */
  }
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!raw || !raw.root) return emptyData();
    return {
      version: 1,
      root: normalizeGroup(raw.root),
      selectedGroupId: typeof raw.selectedGroupId === "string" ? raw.selectedGroupId : "",
    };
  } catch {
    return emptyData();
  }
}
function saveData(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    showToast("收藏夹保存失败：本地存储不可用");
  }
}
function newId() {
  return globalThis.crypto?.randomUUID?.() || `fv-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
function findGroup(node, id) {
  if (!id) return node;
  if (node.id === id) return node;
  for (const child of node.groups || []) {
    const hit = findGroup(child, id);
    if (hit) return hit;
  }
  return null;
}
function pathToGroup(node, id) {
  if (!id) return [node];
  if (node.id === id) return [node];
  for (const child of node.groups || []) {
    const rest = pathToGroup(child, id);
    if (rest) return [node, ...rest];
  }
  return null;
}
function selectedGroup(data) {
  return findGroup(data.root, data.selectedGroupId) || data.root;
}
function countItems(node) {
  return (node.items?.length || 0) + (node.groups || []).reduce((sum, child) => sum + countItems(child), 0);
}
function canvasName(meta) {
  return String(meta?.name || meta?.id?.split("/").pop() || "未命名画布").slice(0, MAX_NAME);
}

/* ---------- 收藏条件 ---------- */

function selectionInfo() {
  if (!current) return { multi: false, panel: null };
  if (selectedIds.size > 1) return { multi: true, panel: null };
  if (selectedIds.size === 1) {
    const id = [...selectedIds][0];
    const item = findItem(id);
    if (item && item.type !== "connector") return { multi: false, panel: { item, label: panelTreeLabel(item) } };
  }
  /* 没选面板、或只选了连线：收藏当前画布 */
  return { multi: false, panel: null };
}
function canFavorite() {
  return Boolean(current) && !selectionInfo().multi;
}

/** 选中状态变化时刷新「立即收藏」按钮；按钮只在确实有对象可收时可用 */
export function refreshShortcutControls() {
  if (!addBtn) return;
  const info = selectionInfo();
  const ok = canFavorite();
  addBtn.disabled = !ok;
  addBtn.title = info.multi
    ? "多选面板时不能收藏，请先只选一个面板"
    : !current
      ? "当前没有打开的画布"
      : info.panel
        ? `收藏选中的面板：${info.panel.label}`
        : `收藏当前画布：${canvasName(current.meta)}`;
}

/* ---------- 收藏动作 ---------- */

function favoriteCurrent() {
  if (!canFavorite()) return;
  const { panel } = selectionInfo();
  const data = loadData();
  const group = selectedGroup(data);
  const canvasId = current.meta.id;
  const entry = normalizeItem({
    id: newId(),
    kind: panel ? "panel" : "space",
    canvasId,
    itemId: panel ? panel.item.id : "",
    name: panel ? panel.label : canvasName(current.meta),
    canvasName: canvasName(current.meta),
    treePath: canvasId.replace(/\//g, "\\"),
    diskPath: String(current.meta.path || ""),
    createdAt: Date.now(),
  });
  if (group.items.some((one) => one.canvasId === entry.canvasId && one.itemId === entry.itemId)) {
    showToast("这个对象已经在当前分组里了");
    return;
  }
  group.items.unshift(entry);
  saveData(data);
  renderFavorites();
  showToast(`已收藏${group === data.root ? "到收藏夹根目录" : `到「${group.name}」`}：${entry.name}`);
}

function removeGroupById(node, id) {
  node.groups = (node.groups || []).filter((child) => {
    if (child.id === id) return false;
    removeGroupById(child, id);
    return true;
  });
}

/* 点「新建分组」不再弹框：直接插一个默认名分组，并让它在列表里进入编辑态 */
function newGroupFlow() {
  const data = loadData();
  const parent = selectedGroup(data);
  const group = { id: newId(), name: "新建分组", groups: [], items: [] };
  parent.groups.push(group);
  data.selectedGroupId = group.id;
  saveData(data);
  editingGroupId = group.id;
  renderFavorites();
}

async function renameGroupFlow(id) {
  const data = loadData();
  const group = findGroup(data.root, id);
  if (!group) return;
  const value = await promptDialog({
    title: "重命名分组",
    value: group.name,
    okText: "保存",
    dismissible: false,
    validate: (text) => (String(text || "").trim() ? "" : "请输入分组名称"),
  });
  if (value == null) return;
  const name = String(value).trim().slice(0, MAX_NAME);
  if (!name) return;
  group.name = name;
  saveData(data);
  renderFavorites();
}

async function deleteGroupFlow(id) {
  const data = loadData();
  const group = findGroup(data.root, id);
  if (!group) return;
  const ok = await confirmDialog({
    title: "删除分组",
    message: `删除「${group.name}」以及其中的子分组和收藏？画布和面板本身不会受影响。`,
    okText: "删除",
    danger: true,
  });
  if (!ok) return;
  const remove = (node) => {
    node.groups = (node.groups || []).filter((child) => {
      if (child.id === id) return false;
      remove(child);
      return true;
    });
  };
  remove(data.root);
  if (!findGroup(data.root, data.selectedGroupId)) data.selectedGroupId = "";
  saveData(data);
  renderFavorites();
}

async function renameItemFlow(id) {
  const data = loadData();
  const group = selectedGroup(data);
  const one = group.items.find((item) => item.id === id);
  if (!one) return;
  const value = await promptDialog({
    title: "修改收藏名称",
    value: one.name,
    okText: "保存",
    dismissible: false,
    validate: (text) => (String(text || "").trim() ? "" : "请输入名称"),
  });
  if (value == null) return;
  const name = String(value).trim().slice(0, MAX_NAME);
  if (!name) return;
  one.name = name;
  saveData(data);
  renderFavorites();
}

async function showItemPath(id) {
  const one = selectedGroup(loadData()).items.find((item) => item.id === id);
  if (!one) return;
  const lines = [`${one.kind === "panel" ? "面板" : "画布"}：${one.name}`, `画布路径：${one.treePath}`];
  if (one.diskPath) lines.push(`磁盘路径：${one.diskPath}`);
  await confirmDialog({
    title: "收藏的原路径",
    message: lines.join("\n"),
    okText: "知道了",
    cancelText: "",
    dismissible: false,
  });
}

async function deleteItemFlow(id) {
  const data = loadData();
  const group = selectedGroup(data);
  const one = group.items.find((item) => item.id === id);
  if (!one) return;
  const ok = await confirmDialog({
    title: "取消收藏",
    message: `从收藏夹移除「${one.name}」？画布和面板本身都不会被删除。`,
    okText: "删除",
    danger: true,
  });
  if (!ok) return;
  group.items = group.items.filter((item) => item.id !== id);
  saveData(data);
  renderFavorites();
}

/* ---------- 渲染（树形结构，样式与配色完全交给主题 CSS 变量） ---------- */

function treeShell(level, selected, iconHtml, name) {
  const row = document.createElement("div");
  row.className = "favorite-tree-row";
  if (selected) row.classList.add("is-selected");
  row.style.setProperty("--depth", String(level));

  const main = document.createElement("button");
  main.type = "button";
  main.className = "favorite-tree-main";
  main.innerHTML = `${iconHtml}<span class="favorite-tree-name"></span>`;
  main.querySelector(".favorite-tree-name").textContent = name;
  row.append(main);
  return row;
}

function groupToggle(key, open, onToggle) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "favorite-tree-toggle";
  btn.textContent = open ? "⌄" : "›";
  btn.title = open ? "收起" : "展开";
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    onToggle();
  });
  return btn;
}

function renderGroupNode(node, level, data, isRoot = false) {
  const key = node.id || "__root__";
  const open = expanded.has(key);
  const selected = isRoot ? !data.selectedGroupId : data.selectedGroupId === node.id;
  const row = treeShell(level, selected, isRoot ? ICON.star : ICON.folder, isRoot ? "收藏夹栏" : node.name);
  const toggle = groupToggle(key, open, () => {
    if (open) expanded.delete(key);
    else expanded.add(key);
    renderFavorites();
  });
  row.prepend(toggle);
  row.addEventListener("contextmenu", (event) => {
    if (isRoot) return;
    event.preventDefault();
    event.stopPropagation();
    openMenu(
      event.clientX,
      event.clientY,
      [
        { label: "重命名分组…", onClick: () => void renameGroupFlow(node.id) },
        { label: "删除分组", danger: true, onClick: () => void deleteGroupFlow(node.id) },
      ],
      { label: "分组" },
    );
  });
  const main = row.querySelector(".favorite-tree-main");
  if (!isRoot && editingGroupId === node.id) {
    const nameEl = main.querySelector(".favorite-tree-name");
    const input = document.createElement("input");
    input.type = "text";
    input.className = "favorite-name-input";
    input.value = node.name;
    nameEl.replaceWith(input);
    input.addEventListener("click", (event) => event.stopPropagation());
    input.focus();
    input.select();
    let done = false;
    const finish = (cancel) => {
      if (done) return;
      done = true;
      const current = loadData();
      if (cancel || !input.value.trim()) {
        removeGroupById(current.root, node.id);
        if (!findGroup(current.root, current.selectedGroupId)) current.selectedGroupId = "";
      } else {
        const group = findGroup(current.root, node.id);
        if (group) group.name = input.value.trim().slice(0, MAX_NAME);
      }
      editingGroupId = "";
      saveData(current);
      renderFavorites();
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        finish(false);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(true);
      }
    });
    input.addEventListener("blur", () => finish(false));
  }
  main.addEventListener("click", (event) => {
    event.stopPropagation();
    if (editingGroupId === node.id) return;
    data.selectedGroupId = isRoot ? "" : node.id;
    saveData(data);
    renderFavorites();
  });
  listEl.append(row);
  if (!open) return;
  for (const child of node.groups || []) renderGroupNode(child, level + 1, data);
  for (const one of node.items || []) renderItemNode(one, level + 1);
}

function renderItemNode(one, level) {
  const invalid = validSet ? !validSet.has(one.canvasId) : false;
  const row = treeShell(level, false, ICON.star, one.name);
  row.classList.add("favorite-tree-item");
  if (invalid) row.classList.add("is-invalid");
  const main = row.querySelector(".favorite-tree-main");
  if (invalid) {
    const badge = document.createElement("span");
    badge.className = "shortcut-item-badge";
    badge.textContent = "已失效";
    main.querySelector(".favorite-tree-name").append(badge);
  }
  main.title = one.canvasName || one.treePath;
  main.addEventListener("click", async () => {
    if (validSet && !validSet.has(one.canvasId)) {
      row.classList.add("is-invalid");
      showToast("收藏已失效：原画布已不在创建时的路径");
      return;
    }
    closeShortcutPopover();
    if (readerActive()) closeReader();
    try {
      await switchTo(one.canvasId);
    } catch {
      showToast("收藏已失效：原画布已不在创建时的路径");
      return;
    }
    /* 面板级的还要落到那个块上：选中并推到视野中央 */
    if (one.kind === "panel" && one.itemId) {
      const target = findItem(one.itemId);
      if (!target) {
        showToast("收藏已失效：这个面板已经不在了");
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
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openMenu(
      event.clientX,
      event.clientY,
      [
        { label: "修改名称…", onClick: () => void renameItemFlow(one.id) },
        { label: "查看原路径", onClick: () => void showItemPath(one.id) },
        { label: "取消收藏", danger: true, onClick: () => void deleteItemFlow(one.id) },
      ],
      { label: "收藏" },
    );
  });
  listEl.append(row);
}

function renderFavorites() {
  if (!pop || !listEl) return;
  const data = loadData();
  if (data.selectedGroupId && !findGroup(data.root, data.selectedGroupId)) data.selectedGroupId = "";
  refreshShortcutControls();

  /* 默认展开根节点和当前选中分组的整条路径，避免打开后看不到自己在哪 */
  expanded.add("__root__");
  for (const node of pathToGroup(data.root, data.selectedGroupId) || [data.root]) {
    if (node.id) expanded.add(node.id);
  }
  listEl.textContent = "";
  /* 根容器只是数据存储，不再画成「收藏夹栏」那一行；直接铺它的子项 */
  for (const child of data.root.groups) renderGroupNode(child, 0, data);
  for (const one of data.root.items) renderItemNode(one, 0);
  if (!countItems(data.root)) {
    const empty = document.createElement("p");
    empty.className = "shortcut-empty";
    empty.textContent = "还没有收藏，点右上角星号开始";
    listEl.append(empty);
  }
}

function closeShortcutPopover() {
  openToken += 1;
  if (!pop) return;
  pop.remove();
  pop = null;
  listEl = null;
  addBtn = null;
  document.getElementById("canvas-shortcut-entry")?.classList.remove("is-active");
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
  pop.className = "shortcut-pop favorite-pop";
  pop.setAttribute("role", "menu");

  /* 标题栏：左边标题，右边两个图标按钮，仿参考图 */
  const head = document.createElement("div");
  head.className = "shortcut-pop-head favorite-head";
  const title = document.createElement("span");
  title.className = "shortcut-pop-title";
  title.textContent = "收藏夹";
  title.title = "回到收藏夹根目录";
  title.addEventListener("click", (event) => {
    event.stopPropagation();
    const data = loadData();
    data.selectedGroupId = "";
    saveData(data);
    renderFavorites();
  });
  const actions = document.createElement("div");
  actions.className = "favorite-head-actions favorite-segmented";
  addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "favorite-icon-btn";
  addBtn.innerHTML = ICON.starAdd;
  addBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    favoriteCurrent();
  });
  const groupBtn = document.createElement("button");
  groupBtn.type = "button";
  groupBtn.className = "favorite-icon-btn";
  groupBtn.innerHTML = ICON.folderAdd;
  groupBtn.title = "新建分组";
  groupBtn.setAttribute("aria-label", "新建分组");
  groupBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    void newGroupFlow();
  });
  actions.append(addBtn, groupBtn);
  head.append(title, actions);

  listEl = document.createElement("div");
  listEl.className = "shortcut-list favorite-list";
  pop.append(head, listEl);

  const rect = entry.getBoundingClientRect();
  pop.style.top = `${Math.round(rect.bottom + 6)}px`;
  pop.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`;
  document.body.append(pop);
  entry.classList.add("is-active");

  validSet = null;
  renderFavorites();
  try {
    const canvases = await listCanvases();
    if (token !== openToken || !pop) return;
    validSet = new Set(canvases.map((one) => one.id));
    renderFavorites();
  } catch {
    /* 列表打不开就维持「未校验」，真正点击时 switchTo 还会再兜一次底 */
  }
}

export function initShortcutUi() {
  const entry = document.getElementById("canvas-shortcut-entry");
  if (!entry) return;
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
