/* 从 canvas.js 拆出：selection
 *
 * 选中态的公共部分：标题栏路径、面板树高亮、选中框与四角把手、锁点标记。
 * 这里只管「画出来」，选中集合由 canvas.js 维护。 */

import { copyItems } from "./copy-paste.js";
import { deleteItems, setLockedMany } from "./context-menu.js";
import { alignSelected, canRedoLayout, canUndoLayout, distributeSelected, editableSelection, redoLayout, tidySelected, undoLayout } from "./layout.js";
import { refreshShortcutControls } from "./shortcuts.js";
import { boundsOfItem, connectorGeometry, current, ensurePanelTreeRowVisible, findItem, itemBounds, itemEls, panelTreeLabel, refreshConnectors, refreshMinimap, revealSelectionInTree, scheduleMeasurements, selectedIds, treeUi, ui, updatePorts, worldToStage } from "../canvas.js";

/* ---------- 底部多选工具条 ---------- */

const SELECTION_ICONS = {
  alignLeft: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 2.5v13"/><rect x="5.5" y="4" width="9" height="2.6" rx=".8"/><rect x="5.5" y="11.4" width="5.5" height="2.6" rx=".8"/></svg>',
  alignRight: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M15 2.5v13"/><rect x="3.5" y="4" width="9" height="2.6" rx=".8"/><rect x="7" y="11.4" width="5.5" height="2.6" rx=".8"/></svg>',
  alignTop: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M2.5 3h13"/><rect x="4" y="5.5" width="2.6" height="9" rx=".8"/><rect x="11.4" y="5.5" width="2.6" height="5.5" rx=".8"/></svg>',
  alignBottom: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M2.5 15h13"/><rect x="4" y="3.5" width="2.6" height="9" rx=".8"/><rect x="11.4" y="7" width="2.6" height="5.5" rx=".8"/></svg>',
  distributeH: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M2.5 3v12M15.5 3v12"/><rect x="5" y="6.8" width="2.6" height="4.4" rx=".8"/><rect x="11.4" y="6.8" width="2.6" height="4.4" rx=".8"/></svg>',
  distributeV: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 2.5h12M3 15.5h12"/><rect x="6.8" y="5" width="4.4" height="2.6" rx=".8"/><rect x="6.8" y="11.4" width="4.4" height="2.6" rx=".8"/></svg>',
  grid: '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/></svg>',
  copy: '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="6.2" y="6.2" width="8.3" height="8.3" rx="1.4"/><path d="M11.8 4.2V3.6A1.6 1.6 0 0 0 10.2 2H3.6A1.6 1.6 0 0 0 2 3.6v6.6a1.6 1.6 0 0 0 1.6 1.6h.6"/></svg>',
  lock: '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="4" y="8" width="10" height="7" rx="1.5"/><path d="M6.5 8V5.8a2.5 2.5 0 0 1 5 0V8"/></svg>',
  unlock: '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="4" y="8" width="10" height="7" rx="1.5"/><path d="M6.5 8V5.8a2.5 2.5 0 0 1 4.9-.7"/></svg>',
  trash: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3.5 5h11M7 5V3.6h4V5M5 5l.6 9.2a1 1 0 0 0 1 .9h4.8a1 1 0 0 0 1-.9L13 5M7.5 8v4.4M10.5 8v4.4"/></svg>',
  undo: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M6.5 6 3.5 9l3 3"/><path d="M3.5 9h7a4 4 0 1 1 0 8"/></svg>',
  redo: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M11.5 6l3 3-3 3"/><path d="M14.5 9h-7a4 4 0 1 0 0 8"/></svg>',
};

let selectionBar = null;

function selectionButton(action, icon, label, extra = "") {
  return `<button type="button" class="canvas-selection-btn" data-selection-action="${action}" title="${label}" aria-label="${label}" ${extra}>${SELECTION_ICONS[icon]}</button>`;
}

export function initSelectionToolbar() {
  selectionBar = document.getElementById("canvas-selection-bar");
  if (!selectionBar || selectionBar.dataset.ready) return;
  selectionBar.dataset.ready = "1";
  selectionBar.innerHTML = `
    <span class="canvas-selection-count" id="canvas-selection-count">已选 2 项</span>
    <span class="canvas-selection-sep"></span>
    ${selectionButton("undo", "undo", "上一步（撤销排版）")}
    ${selectionButton("redo", "redo", "下一步（重做排版）")}
    <span class="canvas-selection-sep"></span>
    ${selectionButton("align-left", "alignLeft", "左对齐", 'data-needs-editable="2"')}
    ${selectionButton("align-right", "alignRight", "右对齐", 'data-needs-editable="2"')}
    ${selectionButton("align-top", "alignTop", "上对齐", 'data-needs-editable="2"')}
    ${selectionButton("align-bottom", "alignBottom", "下对齐", 'data-needs-editable="2"')}
    <span class="canvas-selection-sep"></span>
    ${selectionButton("distribute-h", "distributeH", "水平等距", 'data-needs-editable="3"')}
    ${selectionButton("distribute-v", "distributeV", "垂直等距", 'data-needs-editable="3"')}
    ${selectionButton("grid", "grid", "整理成网格", 'data-needs-editable="2"')}
    <span class="canvas-selection-sep"></span>
    ${selectionButton("copy", "copy", "复制这些面板")}
    ${selectionButton("lock", "lock", "锁定")}
    <span class="canvas-selection-sep"></span>
    ${selectionButton("delete", "trash", "删除这些面板", 'data-danger="1"')}
  `;
  /* 这条浮条住在 stage 里：按下它不能漏给画布，否则会被当成点空白清掉多选 */
  selectionBar.addEventListener("pointerdown", (event) => event.stopPropagation());
  selectionBar.addEventListener("contextmenu", (event) => event.preventDefault());
  selectionBar.addEventListener("click", onSelectionToolbarClick);
}

/* 工具条跟着选中集合走，不做单独状态：任何走 updateSelection 的路径都会同步显隐和计数 */
export function refreshSelectionToolbar() {
  if (!selectionBar) return;
  const ids = [...selectedIds].filter((id) => findItem(id));
  const shown = ids.length > 1;
  selectionBar.hidden = !shown;
  ui?.stage?.classList.toggle("has-selection-bar", shown);
  if (!shown) return;

  const count = selectionBar.querySelector("#canvas-selection-count");
  if (count) count.textContent = `已选 ${ids.length} 项`;
  /* 全部布局按钮（对齐/等距/网格）：只要选中集合里有一个块是锁定的就全禁用——
     锁定的块不该被排版挪动，沾一个锁就整体不可用。全解锁时才按各自门槛放行。
     data-needs-editable 恰好只标在这 7 个布局按钮上。 */
  const anyLocked = ids.some((id) => findItem(id)?.locked);
  const editable = editableSelection().length;
  for (const button of selectionBar.querySelectorAll("[data-needs-editable]")) {
    button.disabled = anyLocked || editable < Number(button.dataset.needsEditable);
  }
  /* 撤销/重做的是排版步骤，和当前选中几块无关，只看栈里有没有 */
  const undoBtn = selectionBar.querySelector('[data-selection-action="undo"]');
  if (undoBtn) undoBtn.disabled = !canUndoLayout();
  const redoBtn = selectionBar.querySelector('[data-selection-action="redo"]');
  if (redoBtn) redoBtn.disabled = !canRedoLayout();
  const lockBtn = selectionBar.querySelector('[data-selection-action="lock"]');
  if (lockBtn) {
    /* 状态导向：图标反映「当前选中里有没有锁」——只要有一个锁着，就显示合上的锁、
       提示「解锁」，点一下把全部解锁；只有全解锁才显示打开的锁、提示「锁定」。
       混合态（有锁有未锁）按「有锁」算，和点击行为、对齐按钮的禁用口径一致。 */
    const anyLocked = ids.some((id) => findItem(id)?.locked);
    lockBtn.innerHTML = anyLocked ? SELECTION_ICONS.lock : SELECTION_ICONS.unlock;
    lockBtn.title = anyLocked ? "解锁" : "锁定";
    lockBtn.setAttribute("aria-label", lockBtn.title);
  }
}

function onSelectionToolbarClick(event) {
  const button = event.target.closest?.('button[data-selection-action]');
  if (!button || button.disabled || !selectionBar?.contains(button)) return;
  event.stopPropagation();
  /* 撤销/重做不依赖选中集合，先处理（applyPositions 内部会刷新整条工具条的可用态） */
  if (button.dataset.selectionAction === "undo") { undoLayout(); return; }
  if (button.dataset.selectionAction === "redo") { redoLayout(); return; }
  const ids = [...selectedIds];
  if (ids.length < 2) return;
  switch (button.dataset.selectionAction) {
    case "align-left": alignSelected("left"); break;
    case "align-right": alignSelected("right"); break;
    case "align-top": alignSelected("top"); break;
    case "align-bottom": alignSelected("bottom"); break;
    case "distribute-h": distributeSelected("x"); break;
    case "distribute-v": distributeSelected("y"); break;
    case "grid": tidySelected(); break;
    case "copy": copyItems(ids); break;
    /* 和图标/提示同一口径：有锁就全部解锁，全解锁才全部锁定 */
    case "lock": setLockedMany(ids, !ids.some((id) => findItem(id)?.locked)); break;
    case "delete": void deleteItems(ids); break;
    default: break;
  }
}


/* 标题栏：当前画布路径；单选面板时跟上 #N 名称（没自定义名就是类型） */
export function refreshTitlebarPath() {
  const el = document.getElementById("titlebar-path");
  if (!el) return;
  if (!current) {
    el.textContent = "";
    el.title = "";
    return;
  }
  const parts = [String(current.meta.id || "").replace(/\//g, "\\")];
  const ids = [...selectedIds].filter((id) => findItem(id)?.type !== "connector");
  if (ids.length === 1) {
    const item = findItem(ids[0]);
    if (item && Number.isFinite(item.seq) && item.seq > 0) parts.push(panelTreeLabel(item));
  } else if (ids.length > 1) {
    parts.push(`已选 ${ids.length} 项`);
  }
  const text = parts.filter(Boolean).join("\\");
  el.textContent = text;
  el.title = text;
}

/* 画布上选中的块，面板树里对应的行跟着亮底；容器折叠时子块行不在 DOM，自然没有可亮的 */
export function syncTreeSelection() {
  const body = treeUi?.body;
  if (!body) return;
  revealSelectionInTree();
  /* 选中的块可能排在面板树分页后面（"显示更多"没画它）：先把分页放开到能画出
     这一行，否则下面的高亮和 scrollIntoView 都找不到对应行，看着像"树不跟选中走"。 */
  for (const id of selectedIds) ensurePanelTreeRowVisible(id);
  let first = null;
  for (const row of body.querySelectorAll(".space-tree-row[data-id]")) {
    const on = selectedIds.has(row.dataset.id);
    row.classList.toggle("is-selected", on);
    if (on && !first) first = row;
  }
  /* 选中的行滚出树可视区时把树带过去，不然亮在滚动条下面看不见 */
  if (first) first.scrollIntoView({ block: "nearest" });
}

/* 只选了一个时才有的「那一个」；多选时返回 null，缩放和端口这些单块操作照旧不出现 */
export function loneSelected() {
  return selectedIds.size === 1 ? [...selectedIds][0] : null;
}

/* 锁定的块在左下角信息条的 #N 前面挂一枚小锁；非锁定不挂 */
export const LOCK_BADGE_SVG = `<svg class="canvas-metrics-lock" viewBox="0 0 12 12" aria-hidden="true"><rect x="2.3" y="5.3" width="7.4" height="5.4" rx="1.1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M4.1 5.3V4a1.9 1.9 0 0 1 3.8 0v1.3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;

export function updateSelection() {
  if (!ui) return;
  syncTreeSelection();
  refreshTitlebarPath();
  refreshSelectionToolbar();
  /* 选中换了，顶栏那颗书签的可用状态也要跟着换（它记的是「当前面板」） */
  refreshShortcutControls();
  refreshConnectors();
  for (const stale of ui.world.querySelectorAll(".canvas-sel-box")) stale.remove();
  ui.endpointLayer.textContent = "";
  if (ui.handleVisualLayer) ui.handleVisualLayer.textContent = "";
  updatePorts();
  refreshMinimap();
  if (!selectedIds.size) return;
  /* 四角缩放把手和线的端点拖拽只给「就选了一个」：一堆块同时缩放没意义，把手糊成一片也没法点 */
  const lone = selectedIds.size === 1;
  for (const id of selectedIds) {
    const item = findItem(id);
    const el = itemEls.get(id);
    if (item && el) drawSelectionFor(item, el, lone);
  }
  scheduleMeasurements();
}

/* 选中的记号只剩「四边那几个圈」：描边、柔光全都不要了，单选多选一样。
   所以这里只画两类东西：所有块共用的四角隐形把手（单选时），以及线/箭头两头的端点圈。
   面板四边的端口圈由 updatePorts 统一画，不在这里管。 */
export function drawSelectionFor(item, el, lone) {
  el.classList.add("is-selected");

  if (item.type === "connector") {
    if (!lone) return;
    const geometry = connectorGeometry(item, boundsOfItem);
    if (!geometry) return;
    /* 折点圈先放、两端圈后放：折点被拖到端口上时，端点圈仍然压在上面能拖 */
    if (item.bend) {
      for (const [index, point] of (geometry.points || []).entries()) {
        const screen = worldToStage(point.x, point.y);
        const handle = document.createElement("span");
        handle.className = "canvas-handle canvas-handle-point canvas-handle-bend";
        handle.dataset.handle = "bend";
        handle.dataset.index = String(index);
        handle.title = "拖动调整走线，双击删除折点";
        handle.style.left = `${screen.x}px`;
        handle.style.top = `${screen.y}px`;
        ui.endpointLayer.append(handle);
      }
    }
    for (const [end, point] of [
      ["from", geometry.a],
      ["to", geometry.b],
    ]) {
      const screen = worldToStage(point.x, point.y);
      const handle = document.createElement("span");
      handle.className = "canvas-handle canvas-handle-point";
      handle.dataset.handle = "connect-end";
      handle.dataset.end = end;
      handle.style.left = `${screen.x}px`;
      handle.style.top = `${screen.y}px`;
      ui.endpointLayer.append(handle);
    }
    return;
  }

  /* 锁住的块不给能改它的把手：不能缩放，线的端点也不能拖 */
  if (item.locked) return;
  /* 线没有四边端口圈，选中就靠两头那颗圈说话，多选也一样画 */
  if (item.type === "line" || item.type === "arrow") {
    const box = addOverlayBox(el, "canvas-sel-box");
    const bounds = itemBounds(item, el);
    for (const end of ["a", "b"]) {
      const point = end === "a" ? { x: item.x, y: item.y } : { x: item.x2, y: item.y2 };
      const handle = document.createElement("span");
      handle.className = "canvas-handle canvas-handle-point canvas-handle-hit";
      handle.dataset.handle = "endpoint";
      handle.dataset.end = end;
      /* 端点相对包围盒是固定百分比，块怎么缩放挪动都跟得住（水平/竖直线的某条边是 0，落在 0% 正好） */
      handle.style.left = `${((point.x - bounds.x) / Math.max(1, bounds.w)) * 100}%`;
      handle.style.top = `${((point.y - bounds.y) / Math.max(1, bounds.h)) * 100}%`;
      /* 一堆块同时拽两根端点没意义：只有单选那根线的圈能拖 */
      if (!lone) handle.dataset.inert = "1";
      box.append(handle);
      /* 看得见的端点圈画在屏幕层，和锁点/端口一样不受缩放栅格化影响 */
      const screen = worldToStage(point.x, point.y);
      const dot = document.createElement("span");
      dot.className = "canvas-handle-visual";
      /* 打上身份：整块拖动时不重建选中层，靠这两个标记把可见端点圈挪到新位置 */
      dot.dataset.lineId = item.id;
      dot.dataset.end = end;
      if (!lone) dot.dataset.inert = "1";
      dot.style.left = `${screen.x}px`;
      dot.style.top = `${screen.y}px`;
      ui.handleVisualLayer.append(dot);
    }
    return;
  }

  /* 一堆块同时缩放没意义，缩放把手只给单选那一块 */
  if (!lone) return;
  const box = addOverlayBox(el, "canvas-sel-box");
  /* 四边先放、四角后放：角上那一小块归角缩放，边上其余位置归边缩放 */
  for (const dir of ["n", "e", "s", "w"]) {
    const handle = document.createElement("span");
    handle.className = `canvas-handle canvas-handle-${dir}`;
    handle.dataset.handle = "edge";
    handle.dataset.dir = dir;
    box.append(handle);
  }
  for (const dir of ["nw", "ne", "sw", "se"]) {
    const handle = document.createElement("span");
    handle.className = `canvas-handle canvas-handle-${dir}`;
    handle.dataset.handle = "corner";
    handle.dataset.dir = dir;
    box.append(handle);
  }
}

/* 整块拖动时的轻量同步：可见的端点圈画在 stage 层（不是块的子节点），不会跟着
   transform 自动走；这里按新坐标把它们挪过去，避免每帧 updateSelection 重建整个选中层。 */
export function syncLineEndpointVisuals(items) {
  const layer = ui?.handleVisualLayer;
  if (!layer || !items?.length) return;
  const moving = new Set(
    items.filter((item) => item && (item.type === "line" || item.type === "arrow") && !item.locked),
  );
  if (!moving.size) return;
  for (const dot of layer.querySelectorAll(".canvas-handle-visual[data-line-id]")) {
    const item = findItem(dot.dataset.lineId);
    if (!moving.has(item)) continue;
    const point = dot.dataset.end === "b"
      ? { x: item.x2, y: item.y2 }
      : { x: item.x, y: item.y };
    const screen = worldToStage(point.x, point.y);
    dot.style.left = `${screen.x}px`;
    dot.style.top = `${screen.y}px`;
  }
}

/* 选中框、端口框都塞进块自己，跟着块的层级走：块被压在下面，这些记号也一起被压住，
   不再永远浮在所有块之上。绝对定位按块的 padding box 算，默认把边框宽度补回去贴外沿；
   端口传 0.5，让圆圈落在边框带的正中，不然高倍缩放下会贴着外沿、看起来偏心。 */
export function addOverlayBox(el, className, borderFactor = 1) {
  const box = document.createElement("div");
  box.className = className;
  const style = getComputedStyle(el);
  box.style.inset = [
    parseFloat(style.borderTopWidth),
    parseFloat(style.borderRightWidth),
    parseFloat(style.borderBottomWidth),
    parseFloat(style.borderLeftWidth),
  ]
    .map((px) => `${-px * borderFactor}px`)
    .join(" ");
  el.append(box);
  return box;
}
