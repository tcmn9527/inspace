/* 收藏夹：顶栏「收藏」按钮弹出的树形收藏面板。
 *
 * 数据独立存 localStorage，旧的「快捷入口」列表不再迁移，初始化时直接清掉。
 * 分组支持嵌套：root 是虚拟根，每个分组各有 groups / items；selectedGroupId
 * 决定「立即收藏」写进哪一层，空串表示根目录。 */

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

/* 分组展开箭头：与左侧画布树 TREE_CHEVRON 同一枚线性 SVG（viewBox 12×12）。
   收起指向右、展开旋转 90° 指向下，两处视觉统一。内联以免引入树模块的副作用。 */
const GROUP_CHEVRON = '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

let pop = null;
let listEl = null;
let addBtn = null;
let validSet = null;
let openToken = 0;
let editingGroupId = "";
/* 内联编辑的是「刚新建」还是「已有分组重命名」：新建放弃时才删掉该分组 */
let editingGroupIsNew = false;
let editingItemId = "";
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
/** 按 id 找到收藏项及其所属分组（收藏项可能在根或任意层级分组里） */
function findItemOwner(node, id) {
  for (const one of node.items || []) if (one.id === id) return { group: node, item: one };
  for (const child of node.groups || []) {
    const hit = findItemOwner(child, id);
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

/* 点「新建分组」不再弹框：直接插一个默认名分组，并让它在列表里进入编辑态。
   新建后不自动选中它——没选中分组时「立即收藏」会进根目录。 */
function newGroupFlow() {
  const data = loadData();
  const parent = selectedGroup(data);
  const group = { id: newId(), name: "新建分组", groups: [], items: [] };
  parent.groups.push(group);
  saveData(data);
  editingGroupId = group.id;
  editingGroupIsNew = true;
  renderFavorites();
}

/* 点面板/列表空白处 = 取消分组选中，回到根目录 */
function deselectGroupFlow() {
  const data = loadData();
  if (!data.selectedGroupId) return;
  data.selectedGroupId = "";
  saveData(data);
  renderFavorites();
}

/* 右键「重命名分组」不再弹框：分组名就地变输入框，用户自己编辑 */
function renameGroupFlow(id) {
  const data = loadData();
  if (!findGroup(data.root, id)) return;
  editingGroupId = id;
  editingGroupIsNew = false;
  renderFavorites();
}

/* 右键「删除分组」不再弹确认框：直接删除（连同子分组和其中的收藏） */
function deleteGroupFlow(id) {
  const data = loadData();
  if (!findGroup(data.root, id)) return;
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

/* 右键「修改名称」不再弹框：让对应的树节点直接进编辑态，用户自己改 */
function renameItemFlow(id) {
  if (!findItemOwner(loadData().root, id)) return;
  editingItemId = id;
  renderFavorites();
}

/* 右键「取消收藏」不再弹确认框：直接从所属分组里移除 */
function deleteItemFlow(id) {
  const data = loadData();
  const hit = findItemOwner(data.root, id);
  if (!hit) return;
  hit.group.items = hit.group.items.filter((item) => item.id !== id);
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
  btn.className = `favorite-tree-toggle${open ? " is-open" : ""}`;
  btn.innerHTML = GROUP_CHEVRON;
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
    const isNew = editingGroupIsNew;
    let done = false;
    const finish = (cancel) => {
      if (done) return;
      done = true;
      const current = loadData();
      const name = input.value.trim();
      if (cancel || !name) {
        /* 放弃编辑：新建的分组直接删掉；重命名则保留原名，不能误删 */
        if (isNew) {
          removeGroupById(current.root, node.id);
          if (!findGroup(current.root, current.selectedGroupId)) current.selectedGroupId = "";
        }
      } else {
        const group = findGroup(current.root, node.id);
        if (group) group.name = name.slice(0, MAX_NAME);
      }
      editingGroupId = "";
      editingGroupIsNew = false;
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
  /* 单击整条 = 选中分组；双击整条 = 展开/合起分组（箭头按钮仍单独 toggle）。
     用 event.detail 判断双击而非 dblclick 事件：单击会 renderFavorites 重建 DOM，
     dblclick 的目标节点此时已被移除、冒泡不到 row。 */
  row.addEventListener("click", (event) => {
    if (editingGroupId === node.id) return;
    if (event.detail >= 2) {
      if (open) expanded.delete(key);
      else expanded.add(key);
    } else {
      data.selectedGroupId = isRoot ? "" : node.id;
      saveData(data);
    }
    renderFavorites();
  });
  listEl.append(row);
  if (!open) return;
  for (const child of node.groups || []) renderGroupNode(child, level + 1, data);
  for (const one of node.items || []) renderItemNode(one, level + 1);
}

function renderItemNode(one, level) {
  const invalid = validSet ? !validSet.has(one.canvasId) : false;
  /* 收藏项没有展开箭头，但有 18px 占位。它的 level 比父分组大 1，
     这里把缩进减一级，图标/文字才和父分组行左对齐（否则会右移 14px）。 */
  const row = treeShell(Math.max(0, level - 1), false, ICON.star, one.name);
  row.classList.add("favorite-tree-item");
  const spacer = document.createElement("span");
  spacer.className = "favorite-tree-toggle-spacer";
  row.prepend(spacer);
  if (invalid) row.classList.add("is-invalid");
  const main = row.querySelector(".favorite-tree-main");
  const nameEl = main.querySelector(".favorite-tree-name");
  if (invalid) {
    const badge = document.createElement("span");
    badge.className = "shortcut-item-badge";
    badge.textContent = "已失效";
    nameEl.append(badge);
  }
  if (editingItemId === one.id) {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "favorite-name-input";
    input.value = one.name;
    nameEl.replaceWith(input);
    input.addEventListener("click", (event) => event.stopPropagation());
    input.focus();
    input.select();
    let done = false;
    const finish = (cancel) => {
      if (done) return;
      done = true;
      if (!cancel) {
        const data = loadData();
        const hit = findItemOwner(data.root, one.id);
        const name = input.value.trim().slice(0, MAX_NAME);
        if (hit && name) hit.item.name = name;
        saveData(data);
      }
      editingItemId = "";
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
  main.addEventListener("click", async () => {
    if (editingItemId === one.id) return;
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
        { label: "取消收藏", danger: true, onClick: () => void deleteItemFlow(one.id) },
      ],
      { label: one.name },
    );
  });
  listEl.append(row);
}

/* 只在首次打开弹层时展开根节点和选中分组的路径，让用户看到自己在哪。
   不能再放进 renderFavorites()：每次收起箭头都会重绘，会把刚收起的分组又撑开。 */
function revealSelectedPath(data) {
  expanded.add("__root__");
  for (const node of pathToGroup(data.root, data.selectedGroupId) || [data.root]) {
    if (node.id) expanded.add(node.id);
  }
}

function renderFavorites() {
  if (!pop || !listEl) return;
  const data = loadData();
  if (data.selectedGroupId && !findGroup(data.root, data.selectedGroupId)) data.selectedGroupId = "";
  refreshShortcutControls();

  listEl.textContent = "";
  /* 根容器只是数据存储，不再画成「收藏夹栏」那一行；直接铺它的子项 */
  for (const child of data.root.groups) renderGroupNode(child, 0, data);
  for (const one of data.root.items) renderItemNode(one, 0);
  /* 分组也算收藏内容：有分组或有收藏项都不显示空态 */
  if (!countItems(data.root) && !(data.root.groups || []).length) {
    const empty = document.createElement("p");
    empty.className = "shortcut-empty";
    empty.textContent = "还没有收藏";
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
    deselectGroupFlow();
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
  /* 点列表空白（没落在任何行上）就取消分组选中 */
  listEl.addEventListener("click", (event) => {
    if (event.target !== listEl) return;
    deselectGroupFlow();
  });
  /* 头部空白（标题和按钮之外）同样取消选中 */
  head.addEventListener("click", (event) => {
    if (event.target !== head) return;
    deselectGroupFlow();
  });
  pop.append(head, listEl);

  const rect = entry.getBoundingClientRect();
  pop.style.top = `${Math.round(rect.bottom + 6)}px`;
  pop.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`;
  document.body.append(pop);
  entry.classList.add("is-active");

  validSet = null;
  revealSelectedPath(loadData());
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

/* 画布/分组移动（或分组改名）后路径 id 会变：把收藏项里旧的 canvasId 前缀
   一并换掉，避免收藏夹里明明画布还在却显示「已失效」 */
export function remapFavoriteCanvasIds(oldId, newId, newName = "") {
  if (!oldId || !newId || oldId === newId) return;
  const data = loadData();
  let changed = false;
  const remap = (cid) => {
    if (cid === oldId) return newId;
    if (cid.startsWith(`${oldId}/`)) return newId + cid.slice(oldId.length);
    return cid;
  };
  const walk = (group) => {
    for (const one of group.items || []) {
      const next = remap(one.canvasId);
      if (next === one.canvasId) continue;
      const exact = one.canvasId === oldId;
      one.canvasId = next;
      one.treePath = next.replace(/\//g, "\\");
      if (exact && newName) one.canvasName = newName;
      changed = true;
    }
    for (const g of group.groups || []) walk(g);
  };
  walk(data.root);
  if (changed) saveData(data);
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
        /* 右键菜单在面板之外，点菜单项时别先把面板关了，
           否则「就地改名 / 取消收藏」的 onClick 里 renderFavorites() 会因 pop 为空而失效 */
        if (event.target.closest?.(".ctx-menu")) return;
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
