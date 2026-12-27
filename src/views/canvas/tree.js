/* 从 canvas.js 拆出：tree */

import { LOCK_BADGE_SVG, PRESETS, active, agentDeleteSpace, agentRevealBlock, applyCanvasBackground, closeReader, flashItem, readerActive, commitEditing, confirmDialog, current, edgeLabelEditor, editingId, exportTreeSpace, findItem, flushBlockContents, flushCamera, flushItems, genInputItems, genModeFor, importIntoGroup, insideBox, isContainer, isGridSnapEnabled, isGridVisible, itemBounds, itemEls, itemMenuEntries, loadList, openMenu, ownedByContainer, promptDialog, remapFavoriteCanvasIds, scheduleCulling, scheduleItemsSave, select, selectedIds, setCurrent, setGridSnapEnabled, setGridVisible, setLockedMany, showError, showToast, startTreeRename, store, switchTo, syncEmptyGuide, treeRenaming, wxArticleActive, closeWxArticle, ttArticleActive, closeTtArticle } from "../canvas.js";
import { centerPageInView, pageWidthMenuEntries } from "./page-width.js";
import { coverLabels } from "./cover.js";
import { canvasColorLabel } from "../canvas-color-presets.js";

/* ---------- 左侧画布树 ---------- */

/* 右键谁，谁就保持悬停底色，直到菜单收起；换右键对象时旧的撤掉 */
export function markTreeContext(row) {
  for (const el of document.querySelectorAll(".space-tree-row.is-context")) {
    el.classList.remove("is-context");
  }
  row.classList.add("is-context");
}

document.addEventListener("inspace:menu-closed", () => {
  for (const el of document.querySelectorAll(".space-tree-row.is-context")) {
    el.classList.remove("is-context");
  }
});

export const TREE_KEY = "workbench.spaceTree";
export let treeUi = null;
export let treeData = [];
export let treeCollapsed = new Set();
export function setTreeCollapsed(value) { treeCollapsed = value; }
export let treePanelCollapsed = new Set();
export let treeSections = { canvas: true, panels: true };
/* 面板树的编号顺序：asc = 小的在上（默认），desc = 大的在上 */
export let treePanelSort = "asc";
/* 拖右侧边框调宽度时，浏览器可能在 pointerup 后补一个 click。
   这下 click 不能落到分区标题/折叠箭头上，否则拉宽度会把面板展开。 */
let treeResizing = false;
/* 面板多到几千行时，先画一页，剩下的点「显示更多」再补。
   否则切一次画布要把整棵树重建两遍（renderAll 一遍、updateChrome 一遍）。 */
const PANEL_TREE_PAGE = 300;
let panelTreeLimit = PANEL_TREE_PAGE;
let panelTreeCanvasId = "";
/* 当前面板树已经画出来的行 id（按渲染顺序）。选中同步靠它判断目标行是否
   被分页挡在了「显示更多」后面——是的话先把分页放开再滚动定位。 */
let panelRowIds = [];
export let treeOrder = {};
export let treeWidth = 272;
/* 画布区固定高度（px）；null = 按内容自适应、最多占一半。拖分隔条后才有值 */
export let treeSplit = null;
export function setTreeSplit(value) { treeSplit = value; }
/* 两个滚动区（画布区/面板区）停在哪：跟其它偏好一起存，重开软件还在原处 */
let treeScrollPref = { canvas: 0, panels: 0 };

export function treeSavePrefs() {
  localStorage.setItem(TREE_KEY, JSON.stringify({
    width: treeWidth,
    hidden: treeUi ? treeUi.aside.hidden : false,
    collapsed: [...treeCollapsed],
    panelCollapsed: [...treePanelCollapsed],
    sections: treeSections,
    panelSort: treePanelSort,
    order: treeOrder,
    split: treeSplit,
    /* 两个滚动区停在哪：重开软件还在原处，不用再翻半天找刚才那块 */
    scroll: treeScrollPref,
  }));
}

export function initSpaceTree() {
  treeUi = {
    aside: document.querySelector("#space-tree"),
    body: document.querySelector("#space-tree-body"),
    hide: document.querySelector("#space-tree-hide"),
    resize: document.querySelector("#space-tree-resize"),
  };
  let prefs = {};
  try {
    prefs = JSON.parse(localStorage.getItem(TREE_KEY) || "{}");
  } catch { /* 坏掉的偏好按默认来 */ }
  /* 旧默认 220 自动升到 01 风格的 272；用户自己拖过的宽度照旧保留 */
  const savedWidth = Number(prefs.width) || 272;
  const width = Math.min(420, Math.max(160, savedWidth === 220 ? 272 : savedWidth));
  treeWidth = width;
  treeUi.aside.style.width = `${width}px`;
  treeCollapsed = new Set(Array.isArray(prefs.collapsed) ? prefs.collapsed : []);
  treePanelCollapsed = new Set(Array.isArray(prefs.panelCollapsed) ? prefs.panelCollapsed : []);
  if (prefs.order && typeof prefs.order === "object") treeOrder = prefs.order;
  if (prefs.panelSort === "desc") treePanelSort = "desc";
  if (prefs.sections && typeof prefs.sections === "object") {
    treeSections = {
      canvas: prefs.sections.canvas !== false,
      panels: prefs.sections.panels !== false,
    };
  }
  if (Number.isFinite(Number(prefs.split)) && Number(prefs.split) > 0) {
    treeSplit = Math.round(Number(prefs.split));
  }
  /* 上次停在哪：重开软件直接接着往下看 */
  if (prefs.scroll && typeof prefs.scroll === "object") {
    treeScrollPref = {
      canvas: Math.max(0, Number(prefs.scroll.canvas) || 0),
      panels: Math.max(0, Number(prefs.scroll.panels) || 0),
    };
  }
  treeSetHidden(Boolean(prefs.hidden));

  /* 滚到哪儿就记哪儿：停了再存，别在滚动的每一帧都写 localStorage */
  let scrollTimer = 0;
  treeUi.body.addEventListener(
    "scroll",
    () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        scrollTimer = 0;
        const at = treeScrollOf(treeUi.body);
        treeScrollPref = { canvas: at.canvas || 0, panels: at.panels || 0 };
        treeSavePrefs();
      }, 240);
    },
    { passive: true, capture: true },
  );

  treeUi.hide.addEventListener("click", () => treeSetHidden(!treeUi.aside.hidden));
  treeUi.body.addEventListener("contextmenu", (event) => {
    /* 树上的行都有自己的右键菜单；行与行之间的空白处不响应——
       既不弹应用菜单，也吞掉浏览器默认菜单，免得误以为这里能新建画布。 */
    if (event.target.closest(".space-tree-row")) return;
    event.preventDefault();
  });

  treeUi.resize.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    const handle = treeUi.resize;
    treeResizing = true;
    handle.classList.add("is-active");
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = treeUi.aside.offsetWidth;
    const move = (e) => {
      const w = Math.min(420, Math.max(160, startWidth + e.clientX - startX));
      treeWidth = w;
      treeUi.aside.style.width = `${w}px`;
      scheduleCulling();
    };
    const up = () => {
      handle.classList.remove("is-active");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      treeSavePrefs();
      /* pointerup 之后浏览器还会补一个 click；等它过了再放开守卫 */
      setTimeout(() => { treeResizing = false; }, 0);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  /* 拖拽柄自己不响应 click；更不让它冒泡到分区标题 */
  treeUi.resize.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
}

export function treeSetHidden(hidden) {
  if (!treeUi) return;
  treeUi.aside.hidden = hidden;
  /* 收起后整列树都消失，标题栏那颗箭头翻成向右，原地点一下再展开 */
  treeUi.hide.classList.toggle("is-collapsed", hidden);
  treeUi.hide.title = hidden ? "展开画布栏" : "收起画布栏";
  treeUi.hide.setAttribute("aria-label", treeUi.hide.title);
  treeSavePrefs();
  scheduleCulling();
}

export function treeRootEntries() {
  return [
    { label: "新建画布", onClick: () => createFlowIn(null) },
    { label: "新建分组", onClick: () => createGroupFlow(null) },
    "-",
    { label: "导入画布", onClick: () => void importIntoGroup("") },
    /* 根级导出 = 整个 spaces 一次打包成一个 .inspace */
    { label: "导出画布", onClick: () => void exportTreeSpace({ id: "", name: "全部画布" }, true) },
  ];
}

/* 重新读一遍目录结构再画。展开分组/展开画布区时都会先走这里：
   文件夹可能刚被资源管理器改过（新建、改名、删掉），只按缓存画，
   树里就永远是上次启动时看到的样子。 */
let treeRefreshing = false;

export async function refreshTree() {
  if (treeRefreshing) return;
  treeRefreshing = true;
  try {
    treeData = await store.canvasTree();
  } catch {
    /* 读盘失败就保留上一次的结构，总比把树清空强 */
    if (!Array.isArray(treeData)) treeData = [];
  } finally {
    treeRefreshing = false;
  }
  renderTree();
}

/* 扁平的分组清单：复制画布时当目标列表，标签带上父路径才分得清同名分组 */
export function treeGroupList() {
  const out = [];
  const walk = (nodes, prefix) => {
    for (const node of nodes) {
      if (node.type !== "group") continue;
      const label = prefix ? `${prefix} / ${node.name}` : node.name;
      out.push({ id: node.id, label });
      walk(node.children || [], label);
    }
  };
  walk(treeData, "");
  return out;
}

/* 「复制到分组」的目标菜单：按树的层级展开，每个分组带 children 就在下一级列它的子分组，
   不再把所有分组的完整路径拍平到二级菜单里（分组一多列表会很长）。
   分组行本身可点——点了就把当前画布复制进去；有子分组的行悬停再展开下一级。
   menu.js 最多支持到四级，太深的子分组到此为止，不影响复制到上层分组。 */
export function copyCanvasTargets(canvasId) {
  const build = (nodes) => {
    const out = [];
    for (const node of nodes) {
      if (node.type !== "group") continue;
      const kids = build(node.children || []);
      out.push({
        label: node.name,
        onClick: () => copyCanvasFlow(canvasId, node.id),
        ...(kids.length ? { children: kids } : {}),
      });
    }
    return out;
  };
  return [{ label: "（根目录）", onClick: () => copyCanvasFlow(canvasId, "") }, ...build(treeData)];
}

export const TREE_CHEVRON = '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/* 01 紧凑树风格：行首统一 14px 图标，画布/分组各一枚，面板按类型取 */
const TREE_CANVAS_ICON = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3.2" y="3.2" width="13.6" height="13.6" rx="1.6" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="7" cy="7" r="1.05" fill="currentColor"/><circle cx="13" cy="7" r="1.05" fill="currentColor"/><circle cx="7" cy="13" r="1.05" fill="currentColor"/><circle cx="13" cy="13" r="1.05" fill="currentColor"/></svg>';
const TREE_GROUP_ICON = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3 5.5h5l1.6 2H17v8H3z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>';
/* 文件与电子书在画布上都只有封面态，面板树共用一张封面卡：
   浅底 + 实心书脊 + 两条实心标题线，14px 下也不会退化成复选框 */
const TREE_COVER_ICON = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3.2" y="2.6" width="13.6" height="14.8" rx="1.5" fill="currentColor" opacity=".14"/><rect x="3.2" y="2.6" width="13.6" height="14.8" rx="1.5" stroke="currentColor" stroke-width="1.4" fill="none"/><rect x="6" y="2.6" width="1.8" height="14.8" fill="currentColor"/><rect x="9" y="6" width="5.6" height="1.8" rx=".9" fill="currentColor"/><rect x="9" y="9.6" width="4.2" height="1.8" rx=".9" fill="currentColor"/></svg>';

/* 文件块按扩展名换图标：共用页形轮廓，内部语义标记不同；颜色只用于面板树，
   画布上的卡片仍走主题色，不让图标抢内容。 */
const TREE_FILE_PAGE = 'M5 2.8h6.2l3.8 3.8v10.6H5z';
const TREE_FILE_FOLD = 'M11.2 2.8v3.8H15';
const treeFileIcon = (inner) =>
  `<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="${TREE_FILE_PAGE}" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="${TREE_FILE_FOLD}" stroke="currentColor" stroke-width="1.2" fill="none"/>${inner}</svg>`;

const TREE_FILE_ICONS = {
  pdf: treeFileIcon('<path d="M7.6 12.6V9h1.7c1.1 0 1.8.6 1.8 1.5s-.7 1.5-1.8 1.5H9.3" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/>'),
  txt: treeFileIcon('<path d="M7.5 9.2h5M7.5 11.5h5M7.5 13.8h3.4" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/>'),
  doc: treeFileIcon('<path d="m7 9 1.2 5 1.8-3.4L11.8 14 13 9" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  docx: treeFileIcon('<path d="m7 9 1.2 5 1.8-3.4L11.8 14 13 9" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  xls: treeFileIcon('<path d="M7.4 9h5.2v5H7.4zM7.4 11.5h5.2M10 9v5" stroke="currentColor" stroke-width="1.1" fill="none"/>'),
  xlsx: treeFileIcon('<path d="M7.4 9h5.2v5H7.4zM7.4 11.5h5.2M10 9v5" stroke="currentColor" stroke-width="1.1" fill="none"/>'),
  ppt: treeFileIcon('<rect x="7.4" y="9" width="5.2" height="4.2" rx=".6" stroke="currentColor" stroke-width="1.1" fill="none"/><path d="m9.3 10 2.2 1.6-2.2 1.6z" fill="currentColor"/>'),
  pptx: treeFileIcon('<rect x="7.4" y="9" width="5.2" height="4.2" rx=".6" stroke="currentColor" stroke-width="1.1" fill="none"/><path d="m9.3 10 2.2 1.6-2.2 1.6z" fill="currentColor"/>'),
  md: treeFileIcon('<path d="M8.2 9v5.2M11.8 9v5.2M7.3 11.6h5.4" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/>'),
  zip: treeFileIcon('<path d="M8.4 10.8V9h3.2v1.8l-1.6 2.4-1.6-2.4z" stroke="currentColor" stroke-width="1.1" fill="none" stroke-linejoin="round"/>'),
  epub: TREE_COVER_ICON,
  mobi: TREE_COVER_ICON,
  azw3: TREE_COVER_ICON,
  prc: TREE_COVER_ICON,
};
const TREE_FILE_COLORS = {
  pdf: "#e0655b",
  txt: "#7286a8",
  doc: "#4f86e0", docx: "#4f86e0",
  xls: "#3aa675", xlsx: "#3aa675",
  ppt: "#e59a45", pptx: "#e59a45",
  md: "#7b76d8",
  zip: "#a3a9b5",
  epub: "#c4874a", mobi: "#c4874a", azw3: "#c4874a", prc: "#c4874a",
};

const TREE_PANEL_ICONS = {
  text: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3.5" y="3.5" width="13" height="13" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M6.5 7h7M10 7v7" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>',
  rect: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3.5" y="4.5" width="13" height="11" rx="1" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  ellipse: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="6.4" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  line: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4 16 16 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  arrow: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4 16 16 4M9.5 4H16v6.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  picture: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M5.2 13.4c1.6-3.4 3-1.2 4.3-3.1 1.2-1.8 2.5.9 4.2-1.6" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>',
  image: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="7.5" cy="8.2" r="1.4" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="m4 14 4.2-4 3 2.6 2.2-2 2.6 3.4" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/></svg>',
  file: TREE_COVER_ICON,
  ebook: TREE_COVER_ICON,
  chart: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3.4 16.4V3.8M3.4 16.4h13" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/><rect x="6" y="10.4" width="2.6" height="4.2" rx=".6" fill="currentColor"/><rect x="10.2" y="7.4" width="2.6" height="7.2" rx=".6" fill="currentColor"/><rect x="14.4" y="4.6" width="2.6" height="10" rx=".6" fill="currentColor"/></svg>',
  link: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3.2" y="3.6" width="13.6" height="12.8" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M7.6 12.4 12.4 7.6M9 7.6h3.4V11" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/* 面板树图标：文件按扩展名换几何标记 + 类型色，电子书统一书封色；
   其他块仍走原来的单色图标。 */
function treePanelIcon(item) {
  if (item.type === "ebook") return { svg: TREE_COVER_ICON, color: TREE_FILE_COLORS.epub };
  if (item.type === "file") {
    const ext = String(item.ext || "").toLowerCase().replace(/^\./, "");
    return {
      svg: TREE_FILE_ICONS[ext] || TREE_COVER_ICON,
      color: TREE_FILE_COLORS[ext] || "#8b94a1",
    };
  }
  return { svg: TREE_PANEL_ICONS[item.type] || TREE_PANEL_ICONS.rect, color: "" };
}

/* 01 风格标题栏图标：单枚 chevron + 细排序箭头，和右键菜单图标同一套笔画 */
const TREE_EXPAND_ALL_ICON = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4.5 7.5 10 13l5.5-5.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TREE_COLLAPSE_ALL_ICON = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4.5 12.5 10 7l5.5 5.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TREE_SORT_ICON = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M10 16V4M6.8 7.2 10 4l3.2 3.2" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/* 手动排序：同一父级下的兄弟顺序存偏好，覆盖后端按名字排的默认序 */
export function treeParentKey(id) {
  const i = id.lastIndexOf("/");
  return i < 0 ? "" : id.slice(0, i);
}

export function treeFindGroup(id) {
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.type !== "group") continue;
      if (n.id === id) return n;
      const hit = walk(n.children || []);
      if (hit) return hit;
    }
    return null;
  };
  return walk(treeData);
}

export function orderedChildren(kids, parentKey) {
  const ord = treeOrder[parentKey];
  if (!Array.isArray(ord) || !ord.length) return kids;
  const pos = new Map(ord.map((id, i) => [id, i]));
  return [...kids].sort((a, b) => {
    const pa = pos.has(a.id) ? pos.get(a.id) : 1e9;
    const pb = pos.has(b.id) ? pos.get(b.id) : 1e9;
    if (pa !== pb) return pa - pb;
    return a.name.localeCompare(b.name);
  });
}

export function treeSiblings(node) {
  const pk = treeParentKey(node.id);
  const kids = pk ? (treeFindGroup(pk)?.children || []) : treeData;
  return orderedChildren(kids, pk);
}

export function moveTreeNode(node, dir) {
  const sibs = treeSiblings(node);
  const i = sibs.findIndex((x) => x.id === node.id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= sibs.length) return;
  const ids = sibs.map((x) => x.id);
  [ids[i], ids[j]] = [ids[j], ids[i]];
  treeOrder[treeParentKey(node.id)] = ids;
  treeSavePrefs();
  renderTree();
}

export function treeMoveEntries(node) {
  const sibs = treeSiblings(node);
  const i = sibs.findIndex((x) => x.id === node.id);
  return [
    { label: "向上", disabled: i <= 0, onClick: () => moveTreeNode(node, -1) },
    { label: "向下", disabled: i < 0 || i >= sibs.length - 1, onClick: () => moveTreeNode(node, 1) },
  ];
}

/* ---------- 画布树拖动：同级排序 + 拖到别的分组 ---------- */

let treeDragSuppress = false; // 刚拖完松手，压住浏览器随后补发的 click

function treeNodeById(id) {
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (n.id === id) return n;
      if (n.type === "group") {
        const hit = walk(n.children || []);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(treeData);
}

/* id 是相对路径：candidate 是不是 ancestor 本身或它的子孙 */
function treeIsDescendant(candidate, ancestor) {
  return candidate === ancestor || candidate.startsWith(`${ancestor}/`);
}

/* 移动 / 改名后 id 前缀变了：折叠记忆、手动排序、收藏夹里的旧 id 一起换掉 */
export function remapTreePrefs(oldId, newId, newName = "") {
  if (!oldId || !newId || oldId === newId) return;
  const remap = (value) =>
    value === oldId ? newId : value.startsWith(`${oldId}/`) ? newId + value.slice(oldId.length) : value;
  setTreeCollapsed(new Set([...treeCollapsed].map(remap)));
  const nextOrder = {};
  for (const [key, list] of Object.entries(treeOrder)) {
    nextOrder[remap(key)] = Array.isArray(list) ? list.map(remap) : list;
  }
  treeOrder = nextOrder;
  remapFavoriteCanvasIds(oldId, newId, newName);
  treeSavePrefs();
}

function siblingIdsOf(parentKey) {
  const kids = parentKey ? (treeFindGroup(parentKey)?.children || []) : treeData;
  return orderedChildren(kids, parentKey).map((n) => n.id);
}

/* 执行一次移动：同父级只改排序偏好；跨分组先调后端 canvas_move（同盘 rename），
   再同步排序、折叠、收藏，并把当前打开的画布按新 id 重开。
   drop: { parent, zone: "before"|"after"|"into"|"end", targetId } */
export async function moveTreeNodeTo(node, drop) {
  if (!node || !drop) return;
  const oldId = node.id;
  const parent = drop.parent || "";
  const oldParent = treeParentKey(oldId);
  const clampIndex = (list, value) =>
    Number.isFinite(value) ? Math.max(0, Math.min(list.length, value)) : null;
  if (parent === oldParent) {
    const sibs = siblingIdsOf(parent).filter((id) => id !== oldId);
    let index = clampIndex(sibs, drop.index);
    if (index === null) {
      index = sibs.length;
      if (drop.zone === "before" && drop.targetId) {
        const at = sibs.indexOf(drop.targetId);
        if (at >= 0) index = at;
      } else if (drop.zone === "after" && drop.targetId) {
        const at = sibs.indexOf(drop.targetId);
        if (at >= 0) index = at + 1;
      }
    }
    sibs.splice(index, 0, oldId);
    treeOrder[parent] = sibs;
    treeSavePrefs();
    renderTree();
    return;
  }

  /* 先把新旧父级原来的顺序拍下来，移动完按落点拼新序 */
  const oldSibs = siblingIdsOf(oldParent);
  const destSibs = siblingIdsOf(parent).filter((id) => id !== oldId);
  let insertAt = clampIndex(destSibs, drop.index);
  if (insertAt === null) {
    insertAt = destSibs.length;
    if (drop.zone === "before" && drop.targetId) {
      const at = destSibs.indexOf(drop.targetId);
      if (at >= 0) insertAt = at;
    } else if (drop.zone === "after" && drop.targetId) {
      const at = destSibs.indexOf(drop.targetId);
      if (at >= 0) insertAt = at + 1;
    }
  }

  const mine = Boolean(current && treeIsDescendant(current.meta.id, oldId));
  const mineId = mine ? current.meta.id : "";
  if (mine) {
    if (editingId || edgeLabelEditor) commitEditing();
    await flushBlockContents();
    await flushItems();
    await flushCamera();
  }
  let moved;
  try {
    moved = await store.moveNode(oldId, parent);
  } catch (error) {
    showError(error);
    renderTree();
    return;
  }
  const newId = moved?.newId || oldId;
  const oldName = node.name;
  const newName = moved?.name || oldName;
  if (newName !== oldName) {
    showToast(`目标分组已有同名${node.type === "group" ? "分组" : "画布"}，「${oldName}」已改名为「${newName}」`);
  }
  if (newId !== oldId) remapTreePrefs(oldId, newId, newName);

  /* 排序偏好：旧父删掉它，新父按落点插进去 */
  const nextOld = oldSibs.filter((id) => id !== oldId && id !== newId);
  treeOrder[oldParent] = nextOld;
  const nextDest = destSibs.map((id) => (id === oldId ? newId : id));
  nextDest.splice(Math.min(insertAt, nextDest.length), 0, newId);
  treeOrder[parent] = nextDest;
  /* 目标分组和移动后的分组都展开，让用户直接看到落点 */
  if (parent) treeCollapsed.delete(parent);
  treeCollapsed.delete(newId);
  treeSavePrefs();

  if (mine) {
    const nextCurrent = newId + mineId.slice(oldId.length);
    setCurrent(null);
    await loadList();
    await switchTo(nextCurrent);
  } else {
    await loadList();
  }
  renderTree();
}

/* 右键「移动到分组」的子菜单：列出所有分组（不能移进自己/子孙；当前所在分组置灰） */
export function moveNodeTargets(node) {
  const build = (nodes) => {
    const out = [];
    for (const n of nodes || []) {
      if (n.type !== "group") continue;
      if (node.type === "group" && treeIsDescendant(n.id, node.id)) continue;
      const kids = build(n.children || []);
      out.push({
        label: n.name,
        disabled: treeParentKey(node.id) === n.id,
        onClick: () => void moveTreeNodeTo(node, { parent: n.id, zone: "end", targetId: "" }),
        ...(kids.length ? { children: kids } : {}),
      });
    }
    return out;
  };
  return [
    {
      label: "（根目录）",
      disabled: treeParentKey(node.id) === "",
      onClick: () => void moveTreeNodeTo(node, { parent: "", zone: "end", targetId: "" }),
    },
    ...build(treeData),
  ];
}

/* 拖动中：树按当前落点实时预览（被拖的行直接挪到新位置），松手才真正落盘。
   treeDragState = { id, kind, drop: { parent, zone, targetId } | null } */
let treeDragState = null;

/* 拖动中给某个父级算预览后的孩子顺序：把被拖节点从原父级拿掉，
   按落点插进目标父级（放进去的目标分组在预览里临时展开） */
function previewChildren(parentKey, kids) {
  const base = orderedChildren(kids || [], parentKey);
  const drag = treeDragState;
  if (!drag?.drop) return base;
  const draggedId = drag.id;
  const { parent, zone, targetId, index } = drag.drop;
  let list = base;
  if (parentKey === treeParentKey(draggedId)) list = list.filter((n) => n.id !== draggedId);
  if (parentKey === parent) {
    const dragged = treeNodeById(draggedId);
    if (dragged) {
      const rest = list.filter((n) => n.id !== draggedId);
      let idx = rest.length;
      if (Number.isFinite(index)) {
        idx = Math.max(0, Math.min(rest.length, index));
      } else if (zone === "before" && targetId) {
        const at = rest.findIndex((n) => n.id === targetId);
        if (at >= 0) idx = at;
      } else if (zone === "after" && targetId) {
        const at = rest.findIndex((n) => n.id === targetId);
        if (at >= 0) idx = at + 1;
      }
      list = [...rest.slice(0, idx), dragged, ...rest.slice(idx)];
    }
  }
  return list;
}

/* 只重画画布树这一列的行（不重建面板树）；拖动预览和松手还原都走这里 */
function paintCanvasTreeRows(list) {
  if (!list) return;
  const scrollTop = list.scrollTop;
  list.textContent = "";
  const drag = treeDragState;
  const drop = drag?.drop || null;
  const renderRow = (node, depth) => {
    const isGroup = node.type === "group";
    const row = document.createElement("div");
    row.className = `space-tree-row${isGroup ? " is-group" : ""}`;
    row.dataset.kind = node.type;
    row.dataset.id = node.id;
    /* 没有箭头的行补上箭头 12px + gap 9px，图标和文字才能与分组行对齐 */
    row.style.paddingLeft = `${6 + depth * 14 + (isGroup ? 0 : 21)}px`;
    /* 拖动预览里「放进去」的目标分组即使原来收起也先展开 */
    const expanded =
      !treeCollapsed.has(node.id) || (isGroup && drop?.zone === "into" && drop.parent === node.id);
    if (drag?.id === node.id) row.classList.add("is-dragging");
    if (drop && drop.zone !== "end" && drop.targetId === node.id) {
      row.classList.add(
        drop.zone === "into" ? "is-drop-into" : drop.zone === "before" ? "is-drop-before" : "is-drop-after",
      );
    }
    if (isGroup) {
      const chevron = document.createElement("span");
      chevron.className = `space-tree-chevron${expanded ? " is-open" : ""}`;
      chevron.innerHTML = TREE_CHEVRON;
      row.append(chevron);
    } else if (current?.meta.id === node.id) {
      row.classList.add("is-current");
    }
    const icon = document.createElement("span");
    icon.className = "space-tree-icon";
    icon.innerHTML = isGroup ? TREE_GROUP_ICON : TREE_CANVAS_ICON;
    row.append(icon);
    const label = document.createElement("span");
    label.className = "space-tree-label";
    label.textContent = node.name;
    label.title = node.name;
    row.append(label);
    row.addEventListener("click", () => {
      if (treeResizing || treeDragSuppress) return;
      /* 公众号文章盖在画布上时，点画布树先退出文章层 */
      if (wxArticleActive()) closeWxArticle();
      if (ttArticleActive()) closeTtArticle();
      if (isGroup) {
        /* 展开时顺手重读一次目录：分组里可能刚被外部加了文件夹。
           收起不用读，直接按现有结构重画就够 */
        const opening = treeCollapsed.has(node.id);
        if (opening) treeCollapsed.delete(node.id);
        else treeCollapsed.add(node.id);
        treeSavePrefs();
        if (opening) void refreshTree();
        else renderTree();
      } else {
        void switchTo(node.id);
      }
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      markTreeContext(row);
      if (isGroup) openTreeGroupMenu(node, event.clientX, event.clientY);
      else openTreeCanvasMenu(node, event.clientX, event.clientY);
    });
    list.append(row);
    if (isGroup && expanded) {
      for (const kid of previewChildren(node.id, node.children || [])) renderRow(kid, depth + 1);
    }
  };
  if (treeSections.canvas) {
    for (const node of previewChildren("", treeData)) renderRow(node, 0);
  }
  if (drop?.zone === "end") list.classList.add("is-drop-end");
  list.scrollTop = scrollTop;
}

function repaintCanvasTree() {
  paintCanvasTreeRows(treeUi?.body?.querySelector('.space-tree-list[data-part="canvas"]'));
}

/* 指针拖动：按下不立刻拖，移动超过 4px 才算拖动；拖动中树实时预览落点，
   松手才真正移动（同父级改偏好 / 跨分组调后端） */
function onTreeRowPointerDown(event, list) {
  if (event.button !== 0) return;
  if (event.target.closest?.("input, textarea, .space-tree-rename")) return;
  const row = event.target.closest?.(".space-tree-row");
  if (!row || !list.contains(row)) return;
  const kind = row.dataset.kind;
  if (kind !== "canvas" && kind !== "group") return;
  const id = row.dataset.id;
  const node = treeNodeById(id);
  if (!node) return;

  const startX = event.clientX;
  const startY = event.clientY;
  let lastX = startX;
  let lastY = startY;
  let active = false;
  let ghost = null;
  let drop = null;
  let dropSig = "";
  let scrollTimer = 0;

  const curList = () =>
    treeUi?.body?.querySelector('.space-tree-list[data-part="canvas"]') || list;

  const moveGhost = () => {
    if (!ghost) return;
    ghost.style.left = `${lastX + 12}px`;
    ghost.style.top = `${lastY - 15}px`;
  };

  /* 按 y 找落点行：跳过被拖的那一行（它预览时已经挪到新位置，可能正好压在指针下面） */
  const rowAtPoint = (host, x, y) => {
    const listRect = host.getBoundingClientRect();
    if (x < listRect.left - 12 || x > listRect.right + 12) return null;
    let nearest = null;
    let nearestDist = Infinity;
    for (const el of host.querySelectorAll(".space-tree-row")) {
      if (el.dataset.id === id) continue;
      const r = el.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) {
        return { row: el, ratio: (y - r.top) / Math.max(1, r.height) };
      }
      const dist = y < r.top ? r.top - y : y - r.bottom;
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = { row: el, ratio: y < r.top ? 0 : 1 };
      }
    }
    if (nearest && nearestDist <= 28) return nearest;
    if (y >= listRect.top && y <= listRect.bottom) return { row: null, ratio: 0 };
    return null;
  };

  /* 某个父级当前显示的孩子 id 顺序（去掉被拖的那一项）：落点用下标表示，
     同一个插入槽（「B 后面」和「C 前面」）算出来的下标一样，不会来回重画 */
  const childIdsOf = (parentKey) => {
    const kids = parentKey ? (treeFindGroup(parentKey)?.children || []) : treeData;
    return orderedChildren(kids, parentKey)
      .map((n) => n.id)
      .filter((x) => x !== id);
  };

  const refreshDrop = () => {
    if (!active) return;
    const host = curList();
    const hit = rowAtPoint(host, lastX, lastY);
    let next = null;
    if (hit?.row) {
      const overRow = hit.row;
      const tid = overRow.dataset.id;
      const tkind = overRow.dataset.kind;
      if (tid !== id && !(kind === "group" && treeIsDescendant(tid, id))) {
        if (tkind === "group" && hit.ratio > 0.28 && hit.ratio < 0.72) {
          next = { zone: "into", parent: tid, targetId: tid, index: childIdsOf(tid).length };
        } else {
          const parent = treeParentKey(tid);
          const ids = childIdsOf(parent);
          const at = ids.indexOf(tid);
          const zone = hit.ratio < 0.5 ? "before" : "after";
          next = {
            zone,
            parent,
            targetId: tid,
            index: at < 0 ? ids.length : zone === "before" ? at : at + 1,
          };
        }
      }
    } else if (hit) {
      /* 落在列表空白处（最后一行下面）：放到根目录末尾 */
      next = { zone: "end", parent: "", targetId: "", index: childIdsOf("").length };
    }
    const sig = next ? `${next.parent}|${next.index}` : "";
    drop = next;
    if (sig === dropSig) return;
    dropSig = sig;
    treeDragState = { id, kind, drop: next };
    repaintCanvasTree();
  };

  const cleanup = (restore = true) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    if (ghost) ghost.remove();
    ghost = null;
    if (scrollTimer) clearInterval(scrollTimer);
    scrollTimer = 0;
    document.body.classList.remove("is-tree-dragging");
    treeDragState = null;
    /* 取消 / 落到空处：还原成拖动前的树；有有效落点时保留预览画面，
       等 moveTreeNodeTo 真正移动完再按结果重画（失败也会自己 renderTree 还原）。
       注意只有真拖过（active）才重画：普通点击的 pointerup 不能重建行，
       否则 row 在 click 派发前就被换掉，分组点不开、画布点不动 */
    if (restore && active) repaintCanvasTree();
  };

  const startDrag = () => {
    active = true;
    document.body.classList.add("is-tree-dragging");
    ghost = document.createElement("div");
    ghost.className = "space-tree-drag-ghost";
    ghost.innerHTML = `<span class="space-tree-icon">${kind === "group" ? TREE_GROUP_ICON : TREE_CANVAS_ICON}</span><span class="space-tree-drag-name"></span>`;
    ghost.querySelector(".space-tree-drag-name").textContent = node.name;
    document.body.append(ghost);
    moveGhost();
    treeDragState = { id, kind, drop: null };
    repaintCanvasTree();
    scrollTimer = setInterval(() => {
      if (!active) return;
      const host = curList();
      const rect = host.getBoundingClientRect();
      if (lastY < rect.top + 26) host.scrollTop -= 10;
      else if (lastY > rect.bottom - 26) host.scrollTop += 10;
      else return;
      refreshDrop();
    }, 60);
  };

  const onMove = (e) => {
    lastX = e.clientX;
    lastY = e.clientY;
    if (!active) {
      if (Math.hypot(lastX - startX, lastY - startY) < 4) return;
      startDrag();
    }
    moveGhost();
    refreshDrop();
  };

  const onUp = () => {
    if (!active) {
      cleanup();
      return;
    }
    refreshDrop();
    const finalDrop = drop;
    /* 拖完松手浏览器还会补一个 click：压住它，别让它把行点开/折叠 */
    treeDragSuppress = true;
    cleanup(!finalDrop);
    treeDragSuppress = true;
    setTimeout(() => {
      treeDragSuppress = false;
    }, 60);
    if (finalDrop) void moveTreeNodeTo(node, finalDrop);
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

/* 画布树里到底有没有画布（分组里也要翻）：一棵树全是空分组时同样算「没有画布」。
   没画布就把整个面板区（标题 + 分隔条 + 列表）连根收掉，不留一块空壳；
   新建/删除画布都会走到 renderTree，面板区会自己跟着出现或消失。 */
function treeHasCanvas() {
  const walk = (nodes) =>
    (Array.isArray(nodes) ? nodes : []).some(
      (n) => n.type === "canvas" || (n.type === "group" && walk(n.children)),
    );
  return walk(treeData);
}

/* 树里连分组带画布一个都没有：这时右侧舞台显示空画布引导页。
   只要有任一分组（哪怕分组里还是空的）也不算空，引导页只在彻底没有时出现。 */
function treeIsEmpty() {
  const walk = (nodes) =>
    (Array.isArray(nodes) ? nodes : []).some(
      (n) => n.type === "canvas" || n.type === "group" || walk(n.children),
    );
  return !walk(treeData);
}

export function renderTree() {
  if (!treeUi) return;
  /* 正在就地改名就别重排：输入框会被排掉，blur 还会误提交一次 */
  if (treeRenaming) return;
  const body = treeUi.body;
  /* 整棵树是重建的，两个滚动区的位置要自己接住：否则每次保存块
     （scheduleItemsSave 顺手调这里）都把面板列表弹回顶部，
     刚滚到选中行又被甩走，看着就像「树不跟着选中走」 */
  const keepScroll = treeScrollOf(body);
  /* 头一回渲染时树还是空的，接不住位置，这时用上次留下的（重开软件还在原处）。
     之后都用实时位置，不然用户刚滚的地方会被旧的偏好顶回去。
     判据是「重建前有没有滚动区」，不是「位置是不是 0」——
     用户滚回顶部时位置也是 0，那仍然是实时位置，得听他的 */
  const restore = body.querySelector(".space-tree-list") ? keepScroll : treeScrollPref;
  body.textContent = "";
  /* 画布区和面板区各占一块、各自滚动；中间的分隔条可以上下拖，调两边的高度 */
  const hasCanvas = treeHasCanvas();
  treeUi.aside.classList.toggle("is-empty", !hasCanvas);

  const canvasPart = document.createElement("div");
  canvasPart.className = "space-tree-part";
  canvasPart.dataset.part = "canvas";
  /* 没有画布时不套固定高度，画布区独占整列，别在下面留一块空白 */
  if (hasCanvas && treeSplit) {
    canvasPart.style.height = `${treeSplit}px`;
    canvasPart.classList.add("is-fixed");
  }
  const canvasList = document.createElement("div");
  canvasList.className = "space-tree-list";
  canvasList.dataset.part = "canvas";
  canvasPart.append(treeSectionHeader("canvas"), canvasList);

  paintCanvasTreeRows(canvasList);
  /* 拖动排序 / 拖到别的分组：只挂在画布树这一列上（面板树也有 .space-tree-row，
     但 kind=panel，会被 onTreeRowPointerDown 挡掉） */
  canvasList.addEventListener("pointerdown", (event) => onTreeRowPointerDown(event, canvasList));
  body.append(canvasPart);

  /* 一棵画布都没有：分隔条和整个面板区都不渲染，面板树连区域一起消失 */
  if (hasCanvas) {
    const splitter = document.createElement("div");
    splitter.className = "space-tree-splitter";
    splitter.title = "拖动调节上下高度";
    splitter.addEventListener("pointerdown", startTreeSplit);
    body.append(splitter);

    const panelsPart = document.createElement("div");
    panelsPart.className = "space-tree-part";
    panelsPart.dataset.part = "panels";
    const panelsList = document.createElement("div");
    panelsList.className = "space-tree-list";
    panelsList.dataset.part = "panels";
    panelsPart.append(treeSectionHeader("panels"), panelsList);
    if (treeSections.panels) renderPanelTree(panelsList);
    body.append(panelsPart);
  }
  applyTreeScroll(body, restore);
  /* 树彻底为空才显示右侧引导页；有任何画布或分组都收起 */
  syncEmptyGuide(treeIsEmpty());
}

/* 重建前/后接住两个滚动区的位置：画布区与面板区各自滚，按 data-part 记 */
function treeScrollOf(body) {
  const out = {};
  for (const part of body?.querySelectorAll(".space-tree-list") || []) {
    out[part.dataset.part] = part.scrollTop;
  }
  return out;
}

function applyTreeScroll(body, saved) {
  if (!saved) return;
  for (const part of body?.querySelectorAll(".space-tree-list") || []) {
    const top = saved[part.dataset.part];
    if (top) part.scrollTop = top;
  }
}

/* 拖分隔条：画布区变成固定高度，面板区吃掉剩下的空间；松手存偏好 */
function startTreeSplit(event) {
  if (event.button !== 0) return;
  event.preventDefault();
  const body = treeUi?.body;
  const canvasPart = body?.querySelector('.space-tree-part[data-part="canvas"]');
  if (!body || !canvasPart) return;
  const startY = event.clientY;
  const startH = canvasPart.getBoundingClientRect().height;
  const max = Math.max(88, body.getBoundingClientRect().height - 96);
  treeUi.aside.classList.add("is-splitting");
  const move = (e) => {
    const h = Math.round(Math.min(max, Math.max(52, startH + e.clientY - startY)));
    canvasPart.style.height = `${h}px`;
    canvasPart.classList.add("is-fixed");
    treeSplit = h;
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    treeUi?.aside.classList.remove("is-splitting");
    if (treeSplit) treeSavePrefs();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/* 画布树的展开/收起全部：只看分组行，递归收全部层级；清空即全展开 */
function setAllCanvasGroups(collapsed) {
  treeCollapsed.clear();
  if (collapsed) {
    const walk = (nodes) => {
      for (const node of Array.isArray(nodes) ? nodes : []) {
        if (node.type !== "group") continue;
        treeCollapsed.add(node.id);
        walk(node.children || []);
      }
    };
    walk(treeData);
  }
  treeSections.canvas = true;
  treeSavePrefs();
  renderTree();
}

/* 分类标题跟着自己的列表走：吸顶在滚动区里，折叠按钮和新建/计数都在这一行 */
export function treeSectionHeader(kind) {
  const isCanvas = kind === "canvas";
  const open = isCanvas ? treeSections.canvas : treeSections.panels;
  const row = document.createElement("div");
  row.className = `space-tree-section${open ? " is-open" : ""}`;
  row.dataset.section = kind;
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "space-tree-section-toggle";
  toggle.title = isCanvas ? "收起 / 展开画布" : "收起 / 展开面板";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.innerHTML = TREE_CHEVRON;
  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    if (treeResizing) return;
    const opening = isCanvas ? !treeSections.canvas : !treeSections.panels;
    if (isCanvas) treeSections.canvas = !treeSections.canvas;
    else treeSections.panels = !treeSections.panels;
    treeSavePrefs();
    /* 展开面板区 / 画布区都当成一次刷新：外面的文件夹可能刚变过 */
    if (opening) void refreshTree();
    else renderTree();
  });
  row.append(toggle);
  const label = document.createElement("span");
  label.className = "space-tree-section-label";
  label.textContent = isCanvas ? "画布" : "面板";
  row.append(label);
  /* 面板标题右侧保留块数；画布标题不再显示总数 */
  if (!isCanvas) {
    const count = document.createElement("span");
    count.className = "space-tree-count";
    count.textContent = String(current?.items?.length || 0);
    row.append(count);
  }
  /* 和分组行一样：整行点下去就是展开 / 收起。展开时重读盘上目录 */
  row.addEventListener("click", () => {
    if (treeResizing) return;
    const opening = isCanvas ? !treeSections.canvas : !treeSections.panels;
    if (isCanvas) treeSections.canvas = !treeSections.canvas;
    else treeSections.panels = !treeSections.panels;
    treeSavePrefs();
    if (opening) void refreshTree();
    else renderTree();
  });
  /* 展开/收起全部：画布树管分组，面板树管容器，图标与右键菜单同一套 */
  const expand = document.createElement("button");
  expand.type = "button";
  expand.className = "space-tree-btn space-tree-expand-all";
  let allCollapsed;
  if (isCanvas) {
    const groups = [];
    const walk = (nodes) => {
      for (const node of Array.isArray(nodes) ? nodes : []) {
        if (node.type === "group") groups.push(node);
        walk(node.children || []);
      }
    };
    walk(treeData);
    allCollapsed = groups.length > 0 && groups.every((node) => treeCollapsed.has(node.id));
  } else {
    const containers = (current?.items || []).filter(
      (i) => i.type === "rect" && isContainer(i),
    );
    allCollapsed = containers.length > 0 && containers.every((i) => treePanelCollapsed.has(i.id));
  }
  const tip = `${allCollapsed ? "展开" : "收起"}全部${isCanvas ? "分组" : ""}`;
  expand.title = tip;
  expand.setAttribute("aria-label", tip);
  expand.innerHTML = allCollapsed ? TREE_EXPAND_ALL_ICON : TREE_COLLAPSE_ALL_ICON;
  expand.addEventListener("click", (event) => {
    event.stopPropagation();
    if (treeResizing) return;
    if (isCanvas) setAllCanvasGroups(!allCollapsed);
    else setAllPanelContainers(!allCollapsed);
  });
  row.append(expand);
  if (!isCanvas) {
    /* 编号顺序：点一下翻，翻完记住 */
    const sort = document.createElement("button");
    sort.type = "button";
    sort.className = "space-tree-btn space-tree-sort";
    sort.dataset.sort = treePanelSort;
    sort.title = treePanelSort === "desc" ? "编号倒序（点击改成正序）" : "编号正序（点击改成倒序）";
    sort.setAttribute("aria-label", sort.title);
    sort.innerHTML = TREE_SORT_ICON;
    sort.addEventListener("click", (event) => {
      event.stopPropagation();
      treePanelSort = treePanelSort === "desc" ? "asc" : "desc";
      treeSavePrefs();
      renderTree();
    });
    row.append(sort);
  } else {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "space-tree-btn";
    add.title = "新建";
    add.setAttribute("aria-label", "新建");
    add.setAttribute("aria-haspopup", "true");
    add.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M6 2v8M2 6h8" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>';
    add.addEventListener("click", (event) => {
      event.stopPropagation();
      const rect = add.getBoundingClientRect();
      openMenu(rect.left, rect.bottom + 4, treeRootEntries(), { label: "新建" });
    });
    row.append(add);
  }
  return row;
}

/* ---------- 面板树：当前画布里的块，容器矩形可展开 ---------- */

/* 「展开全部 / 收起全部」只改容器行，分区标题始终留着。
   两个动作都顺带展开面板分区，收起后仍能看到容器这一层。 */
function setAllPanelContainers(collapsed) {
  const containers = (current?.items || []).filter(
    (item) => item.type === "rect" && isContainer(item),
  );
  treePanelCollapsed.clear();
  if (collapsed) {
    for (const item of containers) treePanelCollapsed.add(item.id);
  }
  treeSections.panels = true;
  treeSavePrefs();
  renderTree();
}

export const PANEL_TYPE_LABEL = {
  text: "文字",
  rect: "矩形",
  ellipse: "椭圆",
  line: "直线",
  arrow: "箭头",
  picture: "画面",
  gen: "文生图",
  genvideo: "文生视频",
  image: "图片",
  audio: "音乐",
  playlist: "歌单",
  video: "视频",
  file: "文件",
  ebook: "书页",
  page: "提案页",
  link: "跳转",
  connector: "连线",
};

export const GEN_MODE_TREE_LABEL = {
  t2i: "文生图",
  i2i: "图生图",
  edit: "参考图编辑",
  inpaint: "局部重绘",
};

/* 树上一律「编号 + 名字」；重命名过的用自定义名顶替名字那截。
   书封类块的名字取书名（和封面卡上同一套解析），不再显示干巴巴的「文件」 */
export function panelTreeLabel(item) {
  const seq = item.seq ? `#${item.seq} ` : "";
  const custom = (item.treeName || "").trim();
  if (custom) return seq + custom;
  /* 公众号文章和文件/书页一样取名字（封面大字同一套）：新建默认「公众号」，
     右键「设置名称」改了 title 后这里也跟着变，不再露出生硬的 type「wxarticle」。 */
  if (item.type === "file" || item.type === "ebook" || item.type === "wxarticle" || item.type === "ttarticle") {
    const title = coverLabels(item).title;
    if (title) return seq + title;
  }
  if (item.type === "gen") {
    const mode = genModeFor(item, genInputItems(item).length);
    return seq + (GEN_MODE_TREE_LABEL[mode] || "生图");
  }
  if (item.type === "playlist") {
    const title = String(item.title || "").trim();
    if (title) return seq + title;
  }
  if (item.type === "rect" && isContainer(item)) return seq + "容器";
  if (item.type === "link") {
    const label = (item.text || "").trim() || (item.targetLabel || "").trim();
    if (label) return seq + label;
  }
  if (item.type === "connector") return "连线";
  return seq + (PANEL_TYPE_LABEL[item.type] || item.type);
}

/* 面板改名和画布一样就地编辑：行内换成输入框，不弹框。
   提交空值就是退回「编号 + 类型」。 */
export function renamePanelTree(item) {
  if (!item) return;
  const fallback = panelTreeLabel(item).replace(/^#\d+\s*/, "");
  startTreeRename("panel", item.id, (item.treeName || "").trim() || fallback);
}

/* 就地改名提交时由 startTreeRename 调回来：写 treeName（空就是删掉） */
export function renameTreePanel(id, name) {
  const item = findItem(id);
  if (!item) return;
  const trimmed = String(name || "").trim();
  if (trimmed) item.treeName = trimmed.slice(0, 60);
  else delete item.treeName;
  scheduleItemsSave();
  renderTree();
}

/* 容器框里的块：整块落在框内才算；连线按两端中点落框内算 */
export function treeContainerKids(container) {
  const el = itemEls.get(container.id);
  if (!el || !current) return [];
  const box = itemBounds(container, el);
  const out = [];
  for (const item of current.items) {
    if (item.id === container.id) continue;
    if (item.type === "connector") {
      const a = findItem(item.from?.item);
      const b = findItem(item.to?.item);
      const ae = a && itemEls.get(a.id);
      const be = b && itemEls.get(b.id);
      if (!ae || !be) continue;
      const ab = itemBounds(a, ae);
      const bb = itemBounds(b, be);
      const mx = (ab.x + ab.w / 2 + bb.x + bb.w / 2) / 2;
      const my = (ab.y + ab.h / 2 + bb.y + bb.h / 2) / 2;
      if (mx >= box.x && mx <= box.x + box.w && my >= box.y && my <= box.y + box.h) out.push(item);
      continue;
    }
    const childEl = itemEls.get(item.id);
    if (!childEl) continue;
    if (insideBox(item, box) && ownedByContainer(item, container, box)) out.push(item);
  }
  return out;
}

/* 面板的兄弟 = 同一个容器里的块，或都不在任何容器里的顶层块；取最内层容器 */
export function panelSiblingList(item) {
  const items = current?.items || [];
  const kidsOf = new Map();
  const nested = new Set();
  for (const it of items) {
    if (it.type === "rect" && isContainer(it)) {
      const kids = treeContainerKids(it);
      kidsOf.set(it.id, kids);
      for (const kid of kids) nested.add(kid.id);
    }
  }
  let parent = null;
  let parentArea = Infinity;
  for (const [cid, kids] of kidsOf) {
    if (!kids.some((x) => x.id === item.id)) continue;
    const c = findItem(cid);
    const area = (c?.w || 0) * (c?.h || 0);
    if (area < parentArea) {
      parentArea = area;
      parent = cid;
    }
  }
  return parent ? kidsOf.get(parent) : items.filter((x) => !nested.has(x.id));
}

/* 上下移 = 在 current.items 里和相邻兄弟交换位置，随画布一起存 */
export function movePanelItem(item, dir) {
  const list = panelSiblingList(item);
  const i = list.findIndex((x) => x.id === item.id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const other = list[j];
  const ia = current.items.indexOf(item);
  const ib = current.items.indexOf(other);
  if (ia < 0 || ib < 0) return;
  current.items[ia] = other;
  current.items[ib] = item;
  scheduleItemsSave();
  renderTree();
}

export function panelMoveEntries(item) {
  const list = panelSiblingList(item);
  const i = list.findIndex((x) => x.id === item.id);
  return [
    { label: "向上", disabled: i <= 0, onClick: () => movePanelItem(item, -1) },
    { label: "向下", disabled: i < 0 || i >= list.length - 1, onClick: () => movePanelItem(item, 1) },
  ];
}

/* 面板树按编号排：默认小的在上；倒序时大的在上，容器里的孩子一起翻。
   编号（seq）是建块时发的，删掉块也不会重排，所以它比数组下标稳。 */
function panelOrder(list) {
  if (treePanelSort !== "desc") return list;
  return [...list].sort((a, b) => (Number(b.seq) || 0) - (Number(a.seq) || 0));
}

export function renderPanelTree(body) {
  const items = current?.items || [];
  if (!items.length) return;
  /* 换画布重置分页；同一画布里点「显示更多」接着往后画 */
  const canvasId = current?.meta?.id || "";
  if (canvasId !== panelTreeCanvasId) {
    panelTreeCanvasId = canvasId;
    panelTreeLimit = PANEL_TREE_PAGE;
  }
  panelRowIds = [];
  let shown = 0;
  /* 先算每个容器的孩子，顶层只摆没被任何容器装着的块 */
  const kidsOf = new Map();
  const nested = new Set();
  for (const item of items) {
    if (item.type === "rect" && isContainer(item)) {
      const kids = treeContainerKids(item);
      kidsOf.set(item.id, kids);
      for (const kid of kids) nested.add(kid.id);
    }
  }
  const renderPanelRow = (item, depth, seen) => {
    if (shown >= panelTreeLimit) return false;
    shown += 1;
    panelRowIds.push(item.id);
    const isCont = item.type === "rect" && isContainer(item);
    const row = document.createElement("div");
    row.className = "space-tree-row";
    row.dataset.kind = "panel";
    row.dataset.id = item.id;
    /* 同上：没有折叠箭头的面板行补 12+9px，和容器行对齐 */
    row.style.paddingLeft = `${6 + depth * 14 + (isCont ? 0 : 21)}px`;
    if (selectedIds.has(item.id)) row.classList.add("is-selected");
    const expanded = !treePanelCollapsed.has(item.id);
    if (isCont) {
      const chevron = document.createElement("span");
      chevron.className = `space-tree-chevron${expanded ? " is-open" : ""}`;
      chevron.innerHTML = TREE_CHEVRON;
      /* 三角单独管展开/收起：单击它不连带选中这一行 */
      chevron.addEventListener("click", (event) => {
        event.stopPropagation();
        if (treeResizing) return;
        if (treePanelCollapsed.has(item.id)) treePanelCollapsed.delete(item.id);
        else treePanelCollapsed.add(item.id);
        treeSavePrefs();
        renderTree();
      });
      chevron.addEventListener("dblclick", (event) => {
        event.stopPropagation();
      });
      row.append(chevron);
    }
    const icon = document.createElement("span");
    icon.className = "space-tree-icon";
    const ico = treePanelIcon(item);
    icon.innerHTML = ico.svg;
    if (ico.color) icon.style.color = ico.color;
    row.append(icon);
    const label = document.createElement("span");
    label.className = "space-tree-label";
    const text = panelTreeLabel(item);
    label.textContent = text;
    label.title = text;
    row.append(label);
    if (item.locked) {
      const lock = document.createElement("span");
      lock.className = "space-tree-lock";
      lock.title = "已锁定";
      lock.innerHTML = LOCK_BADGE_SVG;
      row.append(lock);
    }
    row.addEventListener("click", () => {
      if (treeResizing) return;
      /* 公众号文章盖在画布上时，点面板树先退出文章层 */
      if (wxArticleActive()) closeWxArticle();
      if (ttArticleActive()) closeTtArticle();
      /* 阅读态盖在画布上：先去阅读层，再把这块选中，用户点树是想回到画布上编辑它 */
      if (readerActive()) closeReader();
      select(item.id);
      agentRevealBlock(item.id);
      /* 连闪两次：面板多的时候一次高亮容易看漏，得让人确认识别出是哪一块 */
      flashItem(item.id);
      renderTree();
    });
    /* 双击：容器展开/收起；Ctrl+双击：锁定/解锁（和 Ctrl+L 同一套语义） */
    row.addEventListener("dblclick", (event) => {
      if (treeResizing) return;
      const now = findItem(item.id);
      if (!now) return;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        setLockedMany([now.id], !now.locked);
        renderTree();
        return;
      }
      if (!isCont) return;
      event.preventDefault();
      event.stopPropagation();
      if (treePanelCollapsed.has(now.id)) treePanelCollapsed.delete(now.id);
      else treePanelCollapsed.add(now.id);
      treeSavePrefs();
      renderTree();
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      markTreeContext(row);
      /* 文件类型面板的显示名由「设置名称/修改书名」管（面板树和标题栏也读这个名），
         不再给树右键这个只改 treeName 的独立「重命名」，免得两个名字打架。
         其它面板（生图等没有命名入口的）仍需要它来改名，照常保留。 */
      const fileLike = item.type === "file" || item.type === "ebook" || item.type === "wxarticle" || item.type === "ttarticle";
      const renameEntries = fileLike
        ? []
        : [{ label: "重命名", onClick: () => renamePanelTree(item) }, "-"];
      openMenu(event.clientX, event.clientY, [
        ...panelMoveEntries(item),
        "-",
        ...renameEntries,
        ...itemMenuEntries(item, event.clientX, event.clientY),
      ], { label: text, kind: "panel" });
    });
    body.append(row);
    if (isCont && expanded && !seen.has(item.id)) {
      seen.add(item.id);
      for (const kid of panelOrder(kidsOf.get(item.id) || [])) {
        if (!renderPanelRow(kid, depth + 1, seen)) return false;
      }
    }
    return true;
  };
  const seen = new Set();
  let more = false;
  for (const item of panelOrder(items)) {
    if (nested.has(item.id)) continue;
    if (!renderPanelRow(item, 0, seen)) { more = true; break; }
  }
  if (more) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "space-tree-more";
    btn.textContent = `还有 ${items.length - shown} 个面板 · 显示更多`;
    btn.addEventListener("click", () => {
      panelTreeLimit += PANEL_TREE_PAGE * 2;
      renderTree();
    });
    body.append(btn);
  }
}

/* 画布上选中了某个块，但它排在面板树分页后面（"显示更多"隐藏了）时，
   把分页放开到刚好能画出这一行，再返回是否已重绘。
   容器里的孩子排在容器后面，所以按 items 顺序估个够用的上限，
   再不足就补一档，避免一口气把几千行全画出来。 */
export function ensurePanelTreeRowVisible(id) {
  if (!id || !current) return;
  if (panelRowIds.includes(id)) return;
  const items = current.items || [];
  if (!items.some((it) => it.id === id)) return;
  /* 目标在 items 里的位置就是它的近似行号；容器孩子会多插几行，留一档余量 */
  const idx = items.findIndex((it) => it.id === id);
  panelTreeLimit = Math.max(panelTreeLimit, idx + PANEL_TREE_PAGE);
  renderTree();
  /* 极端情况（多层容器把行撑到估算值之后）再来一两轮 */
  for (let guard = 0; guard < 4 && !panelRowIds.includes(id); guard += 1) {
    if (panelTreeLimit >= items.length) break;
    panelTreeLimit = Math.min(items.length, panelTreeLimit + PANEL_TREE_PAGE);
    renderTree();
  }
}

export function openTreeGroupMenu(node, x, y) {
  const empty = !(node.children || []).length;
  openMenu(x, y, [
    { label: "新建画布", onClick: () => createFlowIn(node.id) },
    { label: "新建子分组", onClick: () => createGroupFlow(node.id) },
    { label: "导入画布", onClick: () => void importIntoGroup(node.id) },
    { label: "导出画布", onClick: () => void exportTreeSpace(node, true) },
    "-",
    ...treeMoveEntries(node),
    { label: "移动到分组", children: moveNodeTargets(node) },
    "-",
    { label: "重命名", onClick: () => startTreeRename("group", node.id, node.name) },
    { label: "在资源管理器中显示", onClick: () => store.revealGroup(node.id).catch(showError) },
    "-",
    empty
      ? { label: "删除分组", danger: true, onClick: () => deleteGroupFlow(node) }
      : { label: "删除分组（请先清空）", disabled: true },
  ], { label: node.name, kind: "group" });
}

export function openTreeCanvasMenu(node, x, y) {
  const targets = copyCanvasTargets(node.id);
  const width = current?.pageWidth;
  openMenu(x, y, [
    {
      label: "画布尺寸…",
      meta: width ? `${Math.round(width)} px` : "无限",
      children: pageWidthMenuEntries(),
    },
    {
      label: isGridVisible(node.id) ? "隐藏网格点" : "显示网格点",
      meta: isGridVisible(node.id) ? "显示中" : "已隐藏",
      onClick: () => setGridVisible(!isGridVisible(node.id), node.id),
    },
    {
      label: "吸附到网格",
      meta: isGridSnapEnabled(node.id)
        ? isGridVisible(node.id) ? "已开启" : "已开启（网格已隐藏时不生效）"
        : "已关闭",
      onClick: () => setGridSnapEnabled(!isGridSnapEnabled(node.id), node.id),
    },
    (() => {
      /* 画布底色：色板里点预置色 / 自定义纯色或渐变时，实时刷到舞台（当前画布）并同步
         一级菜单的色点和行尾文字（跟随主题 / 预设名 / 渐变 / 手动）；色板收起时把最终色
         写进 space.json。没设就是空、跟随主题。非当前画布没有舞台可刷，但色点/文字照样
         要跟着走，不能让用户以为没生效。 */
      const isCurrent = Boolean(current && node.id === current.meta.id);
      let touched = false;
      let chosen = isCurrent ? current?.background || "" : "";
      return {
        label: "画布颜色…",
        meta: canvasColorLabel(chosen),
        colorPicker: {
          /* 方案 B：色系分组预置色板 + 自定义纯色/渐变（canvas-color-panel.js） */
          palette: true,
          get value() {
            return chosen;
          },
          liveMeta: canvasColorLabel,
          onChange: (color) => {
            touched = true;
            chosen = color || "";
            if (!isCurrent) return;
            current.background = color || null;
            applyCanvasBackground();
          },
          onDone: (color) => {
            if (!touched) return;
            void store.saveCanvasBackground(node.id, color || null).catch(showError);
          },
        },
      };
    })(),
    { label: "导出画布", onClick: () => void exportTreeSpace(node, false) },
    "-",
    ...treeMoveEntries(node),
    "-",
    { label: "重命名", onClick: () => startTreeRename("canvas", node.id, node.name) },
    { label: "移动到分组", children: moveNodeTargets(node) },
    { label: "复制到分组", children: targets },
    { label: "在资源管理器中显示", onClick: () => store.revealCanvas(node.id).catch(showError) },
    "-",
    { label: "删除画布", danger: true, onClick: () => deleteTreeCanvasFlow(node) },
  ], { label: node.name, kind: "canvas-tree" });
}

export async function createFlowIn(parent) {
  const name = await promptDialog({
    title: "新建画布",
    label: "画布名字",
    value: "新画布",
    okText: "创建",
  });
  if (!name) return;
  try {
    const data = await store.createCanvas(name, parent);
    await loadList();
    await switchTo(data.meta.id);
    /* 新画布默认 1280 宽，打开后把页面摆到视野中间 */
    centerPageInView();
  } catch (error) {
    showError(error);
  }
}

export async function createGroupFlow(parent) {
  const name = await promptDialog({
    title: "新建分组",
    label: "分组名字",
    value: "新分组",
    okText: "创建",
  });
  if (!name) return;
  try {
    const id = await store.createGroup(parent, name);
    /* 新分组要当场看得见：它和它的长辈都展开 */
    treeCollapsed.delete(id);
    let prefix = id;
    while (prefix.includes("/")) {
      prefix = prefix.slice(0, prefix.lastIndexOf("/"));
      treeCollapsed.delete(prefix);
    }
    await loadList();
  } catch (error) {
    showError(error);
  }
}

export async function deleteGroupFlow(node) {
  const ok = await confirmDialog({
    title: "删除分组",
    message: `「${node.name}」会被移到系统回收站。`,
    okText: "删除",
    danger: true,
  });
  if (!ok) return;
  try {
    await store.deleteGroup(node.id);
    treeCollapsed.delete(node.id);
    await loadList();
  } catch (error) {
    showError(error);
  }
}

export async function deleteTreeCanvasFlow(node) {
  const ok = await confirmDialog({
    title: "删除画布",
    message: `「${node.name}」的整个文件夹会被移到系统回收站，之后仍可找回。`,
    okText: "删除",
    danger: true,
  });
  if (!ok) return;
  try {
    await agentDeleteSpace(node.id);
  } catch (error) {
    showError(error);
  }
}

export async function copyCanvasFlow(id, parent) {
  try {
    if (current?.meta.id === id) {
      if (editingId || edgeLabelEditor) commitEditing();
      await flushBlockContents();
      await flushItems();
      await flushCamera();
    }
    const meta = await store.copyCanvas(id, parent);
    await loadList();
    await switchTo(meta.id);
  } catch (error) {
    showError(error);
  }
}
