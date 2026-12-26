/* 从 canvas.js 拆出：selection
 *
 * 选中态的公共部分：标题栏路径、面板树高亮、选中框与四角把手、锁点标记。
 * 这里只管「画出来」，选中集合由 canvas.js 维护。 */

import { copyItems } from "./copy-paste.js";
import { closeSingleToolbarPopup, deleteItems, openCompareFor, setLockedMany, singleToolbarGroups } from "./context-menu.js";
import { closeMultiProps, isMultiPropsOpen, multiPropsAvailable, syncMultiPropsWithSelection, toggleMultiProps } from "./multi-props.js";
import { alignSelected, canRedoLayout, canUndoLayout, distributeSelected, editableSelection, redoLayout, tidySelected, undoLayout } from "./layout.js";
import { refreshShortcutControls } from "./shortcuts.js";
import { boundsOfItem, connectorGeometry, current, editingId, ensurePanelTreeRowVisible, findItem, insertGenFromImages, itemBounds, itemEls, panelTreeLabel, refreshConnectors, refreshMinimap, revealSelectionInTree, scheduleMeasurements, selectedIds, treeUi, ui, updatePorts, worldToStage } from "../canvas.js";
import { syncSelectionVars } from "../canvas-items/dom-sync.js";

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
  style: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2.6a6.4 6.4 0 1 0 0 12.8c.9 0 1.5-.6 1.5-1.4 0-.4-.1-.7-.3-1-.2-.2-.3-.5-.3-.8 0-.8.6-1.3 1.4-1.3h1.6A2.5 2.5 0 0 0 15.4 8.4C15.4 5.2 12.6 2.6 9 2.6Z"/><circle cx="5.8" cy="7.2" r=".8" fill="currentColor" stroke="none"/><circle cx="7.6" cy="5.2" r=".8" fill="currentColor" stroke="none"/><circle cx="10.6" cy="5" r=".8" fill="currentColor" stroke="none"/></svg>',
  sparkles: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9.4 3.2c.5 2.9 1.6 4 4.5 4.5-2.9.5-4 1.6-4.5 4.5-.5-2.9-1.6-4-4.5-4.5 2.9-.5 4-1.6 4.5-4.5Z"/><path d="M15.1 11.6c.2 1.1.65 1.55 1.75 1.75-1.1.2-1.55.65-1.75 1.75-.2-1.1-.65-1.55-1.75-1.75 1.1-.2 1.55-.65 1.75-1.75Z" fill="currentColor" stroke="none"/></svg>',
  compare: '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="2.5" y="3.5" width="13" height="11" rx="2.2"/><path d="M9 3.5v11"/><path d="M4.5 7h2.2M11.3 7h2.2M4.5 9.2h2.2M11.3 9.2h2.2"/></svg>',
};

/* 单选浮动工具条的图标：和 demo 方案 A 同一套（20px 画布、1.5 描边、圆头圆角） */
const SINGLE_ICONS = {
  palette:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.6a7.4 7.4 0 1 0 0 14.8c1 0 1.8-.7 1.8-1.6 0-.4-.2-.8-.4-1.1-.2-.3-.4-.6-.4-1 0-.9.7-1.5 1.6-1.5h1.9A2.9 2.9 0 0 0 17.4 9.3C17.4 5.5 14.1 2.6 10 2.6Z"/><circle cx="6.3" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="8.4" cy="5.7" r=".9" fill="currentColor" stroke="none"/><circle cx="11.8" cy="5.5" r=".9" fill="currentColor" stroke="none"/></svg>',
  fontSize:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.6 15 6.4 4.4h1l3.8 10.6M4.2 11.6h6.4"/><path d="M15.4 4.2v11.6M13.5 6.2l1.9-2 1.9 2M13.5 13.8l1.9 2 1.9-2"/></svg>',
  bold:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.2 3.8h4.2a3.1 3.1 0 0 1 0 6.2H6.2V3.8ZM6.2 10h4.9a3.1 3.1 0 0 1 0 6.2H6.2V10Z" stroke-width="1.9"/></svg>',
  italic:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.4 3.8h5.2M6.4 16.2h5.2M12.1 3.8 7.9 16.2"/></svg>',
  underline:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.4 3.8v5.8a4.6 4.6 0 0 0 9.2 0V3.8M4.2 16.2h11.6"/></svg>',
  strike:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.8 10h12.4"/><path d="M13.9 6.6c-.4-1.5-1.9-2.4-3.9-2.4-2.2 0-3.8 1.1-3.8 2.8 0 .9.5 1.6 1.5 2.1M6.1 13.4c.4 1.5 1.9 2.4 3.9 2.4 2.3 0 3.8-1.1 3.8-2.9 0-.9-.5-1.6-1.4-2.1"/></svg>',
  lineHeight:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4h12M4 16h12"/><path d="M10 6.4v7.2M8.1 8.3 10 6.4l1.9 1.9M8.1 11.7 10 13.6l1.9-1.9"/></svg>',
  align:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 5h13.2M3.4 10h8.6M3.4 15h13.2"/></svg>',
  copy:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.3" height="9.3" rx="1.7"/><path d="M13 4.7v-.5A1.8 1.8 0 0 0 11.2 2.4H4.5a1.8 1.8 0 0 0-1.8 1.8v6.7A1.8 1.8 0 0 0 4.5 12.7h.4"/></svg>',
  copyImage:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.6" y="6.4" width="11" height="9.8" rx="1.8"/><circle cx="6.4" cy="9.4" r="1.1"/><path d="m4.6 14.8 3-2.8 2.1 2 1.4-1.3 2.2 2.1"/><path d="M6.6 3.2h9A1.8 1.8 0 0 1 17.4 5v9"/></svg>',
  download:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v9.2M6.4 8.8 10 12.4l3.6-3.6M4 16.2h12"/></svg>',
  layers:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 3 7 3.8L10 10.6 3 6.8 10 3Z"/><path d="m3.6 10.2 6.4 3.4 6.4-3.4"/><path d="m3.6 13.4 6.4 3.4 6.4-3.4"/></svg>',
  lock:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.4" y="9" width="11.2" height="8" rx="1.9"/><path d="M7.1 9V6.6a2.9 2.9 0 0 1 5.8 0V9"/></svg>',
  unlock:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.4" y="9" width="11.2" height="8" rx="1.9"/><path d="M7.1 9V6.6a2.9 2.9 0 0 1 5.6-.8"/></svg>',
  trash:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.8 5.6h12.4M7.6 5.6V4.2c0-.5.4-.9.9-.9h3c.5 0 .9.4.9.9v1.4M5.6 5.6l.7 10.2c.1.7.7 1.2 1.4 1.2h4.6c.7 0 1.3-.5 1.4-1.2l.7-10.2M8.2 9v4.8M11.8 9v4.8"/></svg>',
  eye:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.3 10S5.1 5.1 10 5.1 17.7 10 17.7 10 14.9 14.9 10 14.9 2.3 10 2.3 10Z"/><circle cx="10" cy="10" r="2.5"/></svg>',
  play:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.2"/><path d="M8.4 6.7 13.6 10l-5.2 3.3V6.7Z" fill="currentColor" stroke="none"/></svg>',
  pencil:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.8 3.7 3.5 3.5L7.6 15.9l-4.3.8.8-4.3 8.7-8.7Z"/><path d="m11.3 5.2 3.5 3.5"/></svg>',
  radius:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 4H9.4A5.4 5.4 0 0 0 4 9.4V16h12V4Z"/></svg>',
  background:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 9.4 9 3.8l5.6 5.6-5.6 5.6-5.6-5.6Z"/><path d="M14.6 10.2c.8 1.1 1.2 1.9 1.2 2.6a1.6 1.6 0 0 1-3.2 0c0-.7.4-1.5 1.2-2.6Z"/></svg>',
  presets:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="3.2" width="6" height="6" rx="1.6"/><rect x="10.8" y="3.2" width="6" height="6" rx="1.6" fill="currentColor" stroke="none"/><rect x="3.2" y="10.8" width="6" height="6" rx="1.6" fill="currentColor" stroke="none"/><rect x="10.8" y="10.8" width="6" height="6" rx="1.6"/></svg>',
  borderColor:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="3.6" width="11.4" height="11.4" rx="2.2"/><circle cx="14.7" cy="14.6" r="2.6" fill="currentColor" stroke="none"/></svg>',
  borderWidth:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.3" y="4.3" width="11.4" height="11.4" rx="2.2" stroke-width="2.6"/></svg>',
  lineWidth:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5.2h14" stroke-width="1.2"/><path d="M3 10h14" stroke-width="2.2"/><path d="M3 14.8h14" stroke-width="3.4"/></svg>',
  arrowSize:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.8 10h8.8M8.2 6.2 12 10l-3.8 3.8"/><path d="M15.4 4.8v10.4M13.8 6.4l1.6-1.6 1.6 1.6M13.8 13.6l1.6 1.6 1.6-1.6"/></svg>',
  type:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2.4"/><rect x="6.4" y="7.2" width="7.2" height="5.6" rx="1.2" stroke-dasharray="2 1.7"/></svg>',
  dropImage:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="2.8" width="13.6" height="10.4" rx="2.2"/><circle cx="6.8" cy="6.2" r="1.1"/><path d="m5.1 11.2 2.9-2.6 1.9 1.8 1.4-1.3 2.3 2.1"/><path d="M10 14.2v3.2M8.3 15.8 10 17.6l1.7-1.8"/></svg>',
  info:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.1"/><path d="M10 9.2v4.2"/><circle cx="10" cy="6.6" r=".85" fill="currentColor" stroke="none"/></svg>',
  folder:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.8 6.2A1.8 1.8 0 0 1 4.6 4.4h3.1l1.7 1.8h6.1a1.8 1.8 0 0 1 1.8 1.8v6.2a1.8 1.8 0 0 1-1.8 1.8H4.6a1.8 1.8 0 0 1-1.8-1.8V6.2Z"/></svg>',
  openApp:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10.8 3.8h5.4v5.4M16.2 3.8 9.8 10.2"/><path d="M8.8 5.4H5.2A1.8 1.8 0 0 0 3.4 7.2v7.6a1.8 1.8 0 0 0 1.8 1.8h7.6a1.8 1.8 0 0 0 1.8-1.8v-3.6"/></svg>',
  cover:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2"/><circle cx="7" cy="8" r="1.15"/><path d="m4.6 14 3.3-3.1 2.4 2.2 1.8-1.6 3.3 3"/></svg>',
  jump:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15 15 5M9.2 5H15v5.8"/></svg>',
  target:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="5.4"/><circle cx="10" cy="10" r="1.5" fill="currentColor" stroke="none"/><path d="M10 2.4v2.2M10 15.4v2.2M2.4 10h2.2M15.4 10h2.2"/></svg>',
  brush:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.3 3.7c-2.5.9-4.8 2.6-6.9 4.9l1.9 1.9c2.3-2.1 4-4.4 5-6.8Z"/><path d="M9.7 8.9c-1.2-.3-2.4.2-3.2 1.2-.8 1.1-1.3 2.5-2.8 2.9 1.1 1.8 3.6 2.3 5.3 1.1 1.2-.8 1.7-2.2 1.4-3.7"/></svg>',
  eraser:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 15.8-3.9-3.9a1.4 1.4 0 0 1 0-2l6.3-6.3a1.4 1.4 0 0 1 2 0l3.5 3.5a1.4 1.4 0 0 1 0 2l-6.7 6.7H7.5Z"/><path d="m6.4 8.1 5.1 5.1M7.5 15.8H17"/></svg>',
  brushWidth:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.2 5.2h13.6M3.2 10h9.2M3.2 14.8h4.8"/></svg>',
  undoStroke:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.2 4.6 3.4 8.4l3.8 3.8"/><path d="M3.4 8.4h7.2a5.2 5.2 0 0 1 5.2 5.2v1.8"/></svg>',
  redoStroke:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.8 4.6 3.8 3.8-3.8 3.8"/><path d="M16.6 8.4h-7.2a5.2 5.2 0 0 0-5.2 5.2v1.8"/></svg>',
  lineShape:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 15.2c2.8 0 2.2-10.4 5.4-10.4 2.6 0 2.8 6.4 5.4 6.4 1.4 0 2.2-1.2 3-2.4"/></svg>',
  arrowHead:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h13.4M12.4 5.8 16.6 10l-4.2 4.2"/></svg>',
  bend:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 15.2h5.4V5.6H16"/><circle cx="9.4" cy="15.2" r="1.25" fill="currentColor" stroke="none"/><circle cx="9.4" cy="5.6" r="1.25" fill="currentColor" stroke="none"/></svg>',
  ratio:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.4" y="4" width="13.2" height="12" rx="2"/><path d="M7.2 13.2 12.8 7.6M9.4 7.6h3.4V11"/></svg>',
  order:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.2 4 6.8 16M13.2 4 11.8 16M4.4 8.2h12M3.6 12h12"/></svg>',
  chart:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 16.2h13.2M5.4 16.2v-5.6M10 16.2V4.8M14.6 16.2V9.4"/></svg>',
  sparkles:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9.4 3.2c.5 2.9 1.6 4 4.5 4.5-2.9.5-4 1.6-4.5 4.5-.5-2.9-1.6-4-4.5-4.5 2.9-.5 4-1.6 4.5-4.5Z"/><path d="M15.1 11.6c.2 1.1.65 1.55 1.75 1.75-1.1.2-1.55.65-1.75 1.75-.2-1.1-.65-1.55-1.75-1.75 1.1-.2 1.55-.65 1.75-1.75Z" fill="currentColor" stroke="none"/></svg>',
};

let selectionBar = null;
let singleBar = null;
let singleBarKey = "";
let singleBarGroups = [];
let activeSingleButton = null;
/* 面板被拖动/改尺寸后先收起浮条：记住这块的 id，直到下次按下面板或换选才重新露出 */
let suppressedSingleId = "";
/* 本次 pointerdown 落在当前单选面板上、而它上方某个按钮弹层正开着：
   这一下只负责把弹层点掉，不能顺手把浮条也切换收起 */
let popupDismissOnPointer = false;
/* 本次 pointerdown 按在「当前正开着弹层的那个工具条按钮」上：
   弹层已被外部点击收掉，随后的 click 不能再执行动作把它打开 */
let toggleClosePopupOnClick = false;

function selectionButton(action, icon, label, extra = "") {
  return `<button type="button" class="canvas-selection-btn" data-selection-action="${action}" title="${label}" aria-label="${label}" ${extra}>${SELECTION_ICONS[icon]}</button>`;
}

export function initSelectionToolbar() {
  selectionBar = document.getElementById("canvas-selection-bar");
  if (selectionBar && !selectionBar.dataset.ready) {
    selectionBar.dataset.ready = "1";
    selectionBar.innerHTML = `
    <span class="canvas-selection-count" id="canvas-selection-count">已选 2 项</span>
    ${selectionButton("gen-reference", "sparkles", "参考图编辑", "hidden")}
    ${selectionButton("compare", "compare", "对比这两张图片", "hidden")}
    ${selectionButton("style", "style", "批量编辑样式", 'aria-expanded="false"')}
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
  /* 单选浮条：和多选浮条同一条底部居中的浮层；按钮由 context-menu 里挑出来的动作渲染 */
  singleBar = document.getElementById("canvas-single-bar");
  if (singleBar && !singleBar.dataset.ready) {
    singleBar.dataset.ready = "1";
    singleBar.addEventListener("pointerdown", (event) => event.stopPropagation());
    singleBar.addEventListener("contextmenu", (event) => event.preventDefault());
    singleBar.addEventListener("click", onSingleToolbarClick);
    /* 弹出的菜单/取色板/滑条关掉后，收回对应按钮的「已打开」悬浮态 */
    document.addEventListener("inspace:menu-closed", clearSingleActionOpen);
    document.addEventListener("inspace:single-toolbar-popup-closed", clearSingleActionOpen);
    document.addEventListener("inspace:multi-props-closed", clearSingleActionOpen);
    /* 弹层开着时再按同一个面板：这次只收弹层、浮条保持不动。
       必须在 window 捕获阶段判，menu.js / color-picker 在 document 捕获阶段
       就会把弹层收掉并清空 activeSingleButton，晚一步就分不清了。 */
    window.addEventListener(
      "pointerdown",
      (event) => {
        const button = activeSingleButton;
        const onActiveButton = Boolean(button && button.contains(event.target));
        toggleClosePopupOnClick = onActiveButton;
        popupDismissOnPointer = Boolean(
          button &&
            !onActiveButton &&
            selectedIds.size === 1 &&
            event.target?.closest?.(".canvas-item.is-selected"),
        );
      },
      true,
    );
  }
}

/* 工具条跟着选中集合走，不做单独状态：任何走 updateSelection 的路径都会同步显隐和计数 / 单选浮条定位 */
export function refreshSelectionToolbar() {
  const ids = [...selectedIds].filter((id) => findItem(id));
  const shown = ids.length > 1;
  /* 多选时让画布的选中环外扩一圈，别盖住面板自己的边框：
     批量改边框颜色/宽度/圆角时，画布上要能直接看到实时变化 */
  ui?.stage?.classList.toggle("is-multi-selection", shown);
  if (selectionBar) {
    selectionBar.hidden = !shown;
    ui?.stage?.classList.toggle("has-selection-bar", shown);
    if (shown) {
      const count = selectionBar.querySelector("#canvas-selection-count");
      if (count) count.textContent = `已选 ${ids.length} 项`;
      /* 对比只给「选中里恰好有两张能看的图」（图片面板或有图生图面板），和右键菜单同一口径 */
      const compareBtn = selectionBar.querySelector('[data-selection-action="compare"]');
      if (compareBtn) {
        const comparable = ids
          .map((id) => findItem(id))
          .filter((block) => block && (block.type === "image" || block.type === "gen") && block.src);
        const canCompare = comparable.length === 2;
        compareBtn.hidden = !canCompare;
        compareBtn.title = canCompare ? "对比这两张图片" : "对比（选中两张有图的图片时可用）";
        compareBtn.setAttribute("aria-label", compareBtn.title);
      }
      /* 参考图编辑只给「选了 2 张及以上图片」的多选集合：其它组合不显示按钮 */
      const genRefBtn = selectionBar.querySelector('[data-selection-action="gen-reference"]');
      if (genRefBtn) {
        const allImages = ids.every((id) => findItem(id)?.type === "image");
        genRefBtn.hidden = !allImages;
        genRefBtn.title = allImages
          ? `把选中的 ${ids.length} 张图片交给参考图编辑`
          : "参考图编辑（选中 2 张及以上图片时可用）";
        genRefBtn.setAttribute("aria-label", genRefBtn.title);
      }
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
        lockBtn.innerHTML = anyLocked ? SELECTION_ICONS.lock : SELECTION_ICONS.unlock;
        lockBtn.title = anyLocked ? "解锁" : "锁定";
        lockBtn.setAttribute("aria-label", lockBtn.title);
      }
    }
  }
  refreshSingleToolbar(ids);
  /* 多选集合变了（或掉到只剩 1 块/0 块）就收起多选属性弹层；同一组选中改样式时保持打开 */
  syncMultiPropsWithSelection(ids);
  if (selectionBar && shown) {
    const styleBtn = selectionBar.querySelector('[data-selection-action="style"]');
    if (styleBtn) {
      const canStyle = multiPropsAvailable(ids);
      styleBtn.disabled = !canStyle;
      styleBtn.title = canStyle ? "批量编辑样式" : "所选面板没有共同可编辑的外观属性";
      styleBtn.setAttribute("aria-label", styleBtn.title);
      const open = canStyle && isMultiPropsOpen();
      styleBtn.classList.toggle("is-open", open);
      styleBtn.setAttribute("aria-expanded", open ? "true" : "false");
    }
  }
}

/* 切画布/离开画布时一并收掉多选属性弹层 */
export function closeSelectionPopups() {
  closeMultiProps();
}

/* ---------- 单选浮动工具条 ---------- */

function escapeSingleAttr(text) {
  return String(text).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
}

/* 点了会弹出浮层的按钮保持「悬浮」外观，直到对应浮层收起：
   菜单走 inspace:menu-closed，取色板/滑条走 inspace:single-toolbar-popup-closed，
   异步弹框（属性卡/改名/删除确认）等 Promise 结束再收回。 */
function clearSingleActionOpen() {
  const button = activeSingleButton;
  activeSingleButton = null;
  if (!button) return;
  button.classList.remove("is-open");
  button.removeAttribute("aria-expanded");
}

function setSingleActionOpen(button) {
  if (activeSingleButton === button) return;
  clearSingleActionOpen();
  activeSingleButton = button;
  button.classList.add("is-open");
  button.setAttribute("aria-expanded", "true");
}

function renderSingleToolbar(item) {
  const groups = singleToolbarGroups(item).filter((group) => group.length);
  const key = [
    item.id,
    item.type,
    item.locked ? "1" : "0",
    groups
      .map((group) =>
        group
          .map(
            (action) =>
              `${action.id}:${action.label}:${action.disabled ? "0" : "1"}:${action.active === true ? "1" : "0"}`,
          )
          .join(","),
      )
      .join(";"),
  ].join("|");
  if (key === singleBarKey) return;
  singleBarKey = key;
  singleBarGroups = groups;
  const html = [];
  groups.forEach((group, index) => {
    if (index) html.push('<span class="canvas-single-sep" aria-hidden="true"></span>');
    for (const action of group) {
      const label = escapeSingleAttr(action.label);
      const disabled = action.disabled ? ' disabled aria-disabled="true"' : "";
      const pressed = typeof action.active === "boolean" ? ` aria-pressed="${action.active ? "true" : "false"}"` : "";
      html.push(
        `<button type="button" class="canvas-single-btn${action.danger ? " is-danger" : ""}${action.active === true ? " is-on" : ""}${action.accent ? " is-accent" : ""}" data-single-action="${escapeSingleAttr(action.id)}" title="${label}" aria-label="${label}"${pressed}${disabled}>${SINGLE_ICONS[action.icon] || ""}</button>`,
      );
    }
  });
  singleBar.innerHTML = html.join("");
  clearSingleActionOpen();
}

/* 面板开始被拖动/缩放：收起单选浮条并记住这块，拖动过程中不再跟着跑。
   下次在画布上按下面板、或换选/清空选中时再露出。 */
export function hideSingleToolbarForMove() {
  if (!singleBar) return;
  const ids = [...selectedIds].filter((id) => findItem(id));
  if (ids.length !== 1) return;
  suppressedSingleId = ids[0];
  clearSingleActionOpen();
  singleBar.hidden = true;
  singleBar.style.visibility = "";
}

/* 跳转面板按下文字准备单击直达时，先选中但不让浮条闪一下；
   真正拖起来仍由 hideSingleToolbarForMove 接管，单击失败时再走 revealSingleToolbar 露出来。 */
export function suppressSingleToolbarFor(id) {
  if (!singleBar || !id) return;
  suppressedSingleId = id;
  clearSingleActionOpen();
  singleBar.hidden = true;
  singleBar.style.visibility = "";
}

/* 明确要求露出某一块的单选浮条：悬停编辑柄、跳转失败等路径用它，
   不受“按下链接文字时先压住浮条”的影响。 */
export function revealSingleToolbar(id) {
  if (!singleBar || !id) return;
  if (selectedIds.size !== 1 || !selectedIds.has(id)) return;
  if (suppressedSingleId === id) suppressedSingleId = "";
  refreshSingleToolbar([id]);
}

/* 单选的面板再按一次：浮条露着就收起，收着就重新露出。
   拖动真要开始时走出死区照样由 hideSingleToolbarForMove 收起。 */
export function toggleSingleToolbarFor(id) {
  if (!singleBar || !id) return;
  if (selectedIds.size !== 1 || !selectedIds.has(id) || editingId) return;
  /* 这一次按下只是把开着的弹层点掉，浮条保持显示（按钮高亮由弹层关闭事件收回） */
  if (popupDismissOnPointer) {
    popupDismissOnPointer = false;
    return;
  }
  if (!singleBar.hidden && suppressedSingleId !== id) {
    suppressedSingleId = id;
    clearSingleActionOpen();
    singleBar.hidden = true;
    singleBar.style.visibility = "";
    return;
  }
  suppressedSingleId = "";
  refreshSingleToolbar([id]);
}

function refreshSingleToolbar(ids) {
  if (!singleBar) return;
  if (suppressedSingleId && (ids.length !== 1 || ids[0] !== suppressedSingleId)) {
    suppressedSingleId = "";
  }
  let item = null;
  /* 编辑态中隐藏浮条，不挡着正文；被移动后收起的块在下次按下/换选前也不露出 */
  if (ids.length === 1 && !editingId && ids[0] !== suppressedSingleId) {
    const candidate = findItem(ids[0]);
    if (candidate) item = candidate;
  }
  if (!item) {
    clearSingleActionOpen();
    singleBar.hidden = true;
    singleBar.style.visibility = "";
    return;
  }
  renderSingleToolbar(item);
  singleBar.hidden = false;
  singleBar.style.visibility = "";
  positionSingleToolbar();
}

/* 单选和多选共用同一条底部浮层位置：由 CSS 固定在 stage 底部居中，不再跟着面板跑。
   这里只清掉旧的内联坐标，并确保显示；画布平移/缩放、面板移动都不影响它的位置。 */
export function positionSingleToolbar() {
  if (!singleBar || singleBar.hidden) return;
  singleBar.style.left = "";
  singleBar.style.top = "";
  singleBar.style.visibility = "";
}

function onSingleToolbarClick(event) {
  const button = event.target.closest?.("button[data-single-action]");
  if (!button || !singleBar?.contains(button)) return;
  event.stopPropagation();
  const actionId = button.dataset.singleAction;
  let action = null;
  for (const group of singleBarGroups) {
    action = group.find((entry) => entry.id === actionId);
    if (action) break;
  }
  if (!action || action.disabled || typeof action.run !== "function") return;
  /* 再点一次正开着功能框的按钮：只把功能框收掉，不重新执行 */
  if (toggleClosePopupOnClick || (action.popup && activeSingleButton === button)) {
    toggleClosePopupOnClick = false;
    if (action.id === "style") closeMultiProps();
    closeSingleToolbarPopup();
    return;
  }
  clearSingleActionOpen();
  const result = action.run(button.getBoundingClientRect());
  if (!action.popup) return;
  if (action.id === "style" && !isMultiPropsOpen()) return;
  setSingleActionOpen(button);
  if (result && typeof result.then === "function") {
    const opened = button;
    const done = () => {
      if (activeSingleButton === opened) clearSingleActionOpen();
    };
    result.then(done, done);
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
    case "gen-reference": insertGenFromImages(ids); break;
    case "compare": {
      const pair = ids
        .map((id) => findItem(id))
        .filter((block) => block && (block.type === "image" || block.type === "gen") && block.src);
      if (pair.length === 2) void openCompareFor(pair);
      break;
    }
    case "style": toggleMultiProps(ids, button); break;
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
  /* 选中时现量一次边框/圆角：块刚创建时还没挂进 DOM，computed 读不到真实值；
     这里补量后 --sel-* 变量才跟面板外沿、圆角完全一致 */
  if (item.type !== "connector" && item.type !== "line" && item.type !== "arrow") {
    syncSelectionVars(el, item);
  }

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
