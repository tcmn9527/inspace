/* 从 canvas.js 拆出：keys-save */

import { active, activeBodySelectionText, AUDIO_EXTS, blurMinimapFocus, cameraTimer, clientToWorld, copyBodySelectionText, copyItems, current, deleteItems, errorTimer, findItem, insertPaths, isMinimapFocused, itemsTimer, modalOpen, nudgeSelected, paintingTarget, pasteCopiedBlocks, pictureStepMove, pushSelected, refreshMinimap, renderTree, resetZoom, select, selectAll, selectedIds, setCameraTimer, setErrorTimer, setItemsTimer, setLockedMany, setMeasureHeld, setPictureEditing, setTool, store, toPersisted, tool, ui } from "../canvas.js";
import { redoLayout, undoLayout } from "./layout.js";
import { refreshSelectionToolbar } from "./selection.js";
import { addPlaylistAudioPaths, playlistDropTargetAt, syncPlaylistDropHover } from "./playlist-panel.js";

/* ---------- 从资源管理器拖入 ---------- */

export function setupFileDrop() {
  const webview = window.__TAURI__?.webview?.getCurrentWebview?.();
  if (!webview || typeof webview.onDragDropEvent !== "function") return;
  try {
    Promise.resolve(
      webview.onDragDropEvent((event) => {
        const payload = event?.payload || {};
        if (payload.type === "enter" || payload.type === "over") {
          const point = active && current ? pointFromDrop(payload.position) : null;
          const client = active && current ? clientPointFromDrop(payload.position) : null;
          const target = point && client ? playlistDropTargetAt(client.x, client.y) : null;
          ui.stage.classList.toggle("is-file-over", Boolean(point) && !target);
          syncPlaylistDropHover(
            { clientX: client?.x ?? 0, clientY: client?.y ?? 0 },
            Boolean(target),
          );
          return;
        }
        ui.stage.classList.remove("is-file-over");
        syncPlaylistDropHover({ clientX: 0, clientY: 0 }, false);
        if (payload.type === "drop" && active && current) {
          onFilesDropped(payload.paths || [], payload.position);
        }
      }),
    ).catch(() => {});
  } catch {
    /* 浏览器预览里没有原生拖放事件，忽略 */
  }
}

export function clientPointFromDrop(position) {
  if (!position || !ui) return null;
  const dpr = window.devicePixelRatio || 1;
  const x = position.x / dpr;
  const y = position.y / dpr;
  const rect = ui.stage.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
  return { x, y };
}

export function pointFromDrop(position) {
  const client = clientPointFromDrop(position);
  return client ? clientToWorld(client.x, client.y) : null;
}

const isAudioPath = (path) => {
  const match = /\.([^./\\]+)$/.exec(String(path || ""));
  return Boolean(match && AUDIO_EXTS.has(match[1].toLowerCase()));
};

export async function onFilesDropped(paths, position) {
  const client = clientPointFromDrop(position);
  const point = client ? clientToWorld(client.x, client.y) : null;
  if (!point || !paths.length) return;
  /* 拖到歌单面板里的音频直接收进歌单自己的目录，不往画布上另外摆单曲面板 */
  if (client) {
    const target = playlistDropTargetAt(client.x, client.y);
    if (target) {
      const audioPaths = paths.filter(isAudioPath);
      if (audioPaths.length) {
        await addPlaylistAudioPaths(target.item, audioPaths);
        const rest = paths.filter((path) => !isAudioPath(path));
        if (!rest.length) return;
        await insertPaths(rest, point);
        return;
      }
    }
  }
  await insertPaths(paths, point);
}

/* ---------- 键盘 ---------- */

/* 方向键挪选中项：一格 1px，Shift 走 10 倍。用世界坐标，缩放看不太清时按几下 Shift 就够了。
   Ctrl/⌘ + 方向键走另一套：同一列的块跟着一起推（见 containers.js 的 pushSelected） */
export const NUDGE_KEYS = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};
export const NUDGE_STEP = 1;
/* Ctrl+方向键连带整排让位，步子给大一点，不然改高一块要按几十下 */
export const PUSH_STEP = 10;

export function onKeyDown(e) {
  if (!active || !current || modalOpen) return;
  /* 全屏播放时按键是给影片的：Esc 归浏览器退全屏，Delete 不能顺手把这块删了 */
  if (document.fullscreenElement) return;
  const focused = document.activeElement;
  if (
    focused &&
    (focused.tagName === "INPUT" ||
      focused.tagName === "TEXTAREA" ||
      focused.isContentEditable)
  ) {
    return;
  }
  /* 按住 Alt 给选中的块量四周距离；松开在 keyup 里收 */
  if (e.key === "Alt") {
    if (!e.repeat) setMeasureHeld(true);
    e.preventDefault();
    return;
  }
  /* Ctrl+Z / Ctrl+Shift+Z（Ctrl+Y 也行）：
     焦点在画面块里就退笔画（画笔自己那层栈）；否则退排版步骤（对齐/等距/整理）。
     焦点在输入框/正文里时上面已经 return 了，那里归浏览器自己的撤销管。 */
  if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) {
    const id = paintingTarget();
    if (id) {
      e.preventDefault();
      pictureStepMove(id, e.shiftKey ? "redo" : "undo");
      return;
    }
    const moved = e.shiftKey ? redoLayout() : undoLayout();
    if (moved) { e.preventDefault(); refreshSelectionToolbar(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === "y" || e.key === "Y")) {
    const id = paintingTarget();
    if (id) {
      e.preventDefault();
      pictureStepMove(id, "redo");
      return;
    }
    if (redoLayout()) { e.preventDefault(); refreshSelectionToolbar(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "0") {
    e.preventDefault();
    resetZoom();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
    e.preventDefault();
    selectAll();
    return;
  }
  /* Ctrl+C 存这批块的快照；Ctrl+V 走系统粘贴事件（外来内容照旧能粘），Ctrl+D 复制+粘贴一步到位 */
  if ((e.ctrlKey || e.metaKey) && (e.key === "c" || e.key === "C")) {
    /* 正文区有文字选区 → 复制纯文字；没有 → 复制选中的整块（面板） */
    if (!selectedIds.size && !activeBodySelectionText()) return;
    e.preventDefault();
    const text = activeBodySelectionText();
    if (text) copyBodySelectionText(text);
    else copyItems([...selectedIds]);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === "d" || e.key === "D")) {
    if (!selectedIds.size) return;
    e.preventDefault();
    copyItems([...selectedIds]);
    pasteCopiedBlocks();
    return;
  }
  /* Ctrl+L：锁/解锁选中的面板；都锁着就一起解开，否则一起锁上 */
  if ((e.ctrlKey || e.metaKey) && (e.key === "l" || e.key === "L")) {
    const ids = [...selectedIds].filter((id) => findItem(id)?.type !== "connector");
    if (!ids.length) return;
    e.preventDefault();
    const allLocked = ids.every((id) => findItem(id)?.locked);
    setLockedMany(ids, !allLocked);
    return;
  }
  /* Ctrl+方向键：带着挡在道上的一整排块一起挪。
     改高/改宽一块以后，后面的面板不用再一个个手动腾位置 */
  if (NUDGE_KEYS[e.key] && (e.ctrlKey || e.metaKey) && selectedIds.size && !isMinimapFocused()) {
    e.preventDefault();
    const [dx, dy] = NUDGE_KEYS[e.key];
    const step = e.shiftKey ? PUSH_STEP * 5 : PUSH_STEP;
    pushSelected(dx * step, dy * step);
    return;
  }
  if (NUDGE_KEYS[e.key] && selectedIds.size && !isMinimapFocused()) {
    e.preventDefault();
    const [dx, dy] = NUDGE_KEYS[e.key];
    const step = e.shiftKey ? NUDGE_STEP * 10 : NUDGE_STEP;
    nudgeSelected(dx * step, dy * step);
    return;
  }
  if (e.key === "Escape") {
    /* 手里捏着笔时 Esc 先退出编辑，回到挪块缩放 */
    const painting = paintingTarget();
    if (painting) {
      e.preventDefault();
      setPictureEditing(painting, false);
      return;
    }
    /* 鸟瞰窗的选中态最轻，Esc 先退它，再退工具/块选中 */
    if (blurMinimapFocus()) return;
    if (tool !== "select") setTool("select");
    else if (selectedIds.size) select(null);
    return;
  }
  if ((e.key === "Delete" || e.key === "Backspace") && selectedIds.size) {
    e.preventDefault();
    deleteItems([...selectedIds]);
  }
}

/* ---------- 保存与提示 ---------- */

export function scheduleItemsSave() {
  if (!current) return;
  clearTimeout(itemsTimer);
  setItemsTimer(setTimeout(flushItems, 500));
  /* 块的位置/尺寸/增减都会改鸟瞰窗里的方框，跟着重画一次 */
  refreshMinimap();
  /* 面板树跟着块增删/挪动/编容器刷新 */
  renderTree();
}

export async function flushItems() {
  clearTimeout(itemsTimer);
  setItemsTimer(null);
  if (!current) return;
  const id = current.meta.id;
  const payload = JSON.parse(JSON.stringify(current.items.map(toPersisted)));
  try {
    await store.saveCanvasItems(id, payload);
  } catch (error) {
    showError(error);
  }
}

export function scheduleCameraSave() {
  if (!current) return;
  clearTimeout(cameraTimer);
  setCameraTimer(setTimeout(flushCamera, 400));
}

export async function flushCamera() {
  clearTimeout(cameraTimer);
  setCameraTimer(null);
  if (!current) return;
  try {
    await store.saveCanvasCamera(current.meta.id, { ...current.camera });
  } catch (error) {
    showError(error);
  }
}

export function showError(error) {
  if (!ui) return;
  const message = typeof error === "string" ? error : error?.message || String(error);
  ui.error.textContent = message;
  ui.error.hidden = false;
  clearTimeout(errorTimer);
  setErrorTimer(setTimeout(() => {
    ui.error.hidden = true;
  }, 4200));
}
