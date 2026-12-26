/* 缩放尺寸角标：拖动面板四边/四角手柄改宽高时，在正在拖的手柄外侧浮一枚
   「宽 320px × 高 180px」胶囊，实时跟着手柄走；靠近画布边缘自动翻到另一侧，
   松手后停留片刻淡出。
   拖动面板挪位置时，同一套样式再显示左上角坐标「X 624px · Y 120px」，贴在面板左上角外侧。
   视觉样式全部走主题变量（--surface / --fg / --muted / --line，见 media-blocks.css），
   深浅、渐变主题切换时自动跟着变；元素挂在舞台层，不受画布缩放影响。 */
import { ui, worldToStage } from "../canvas.js";

let badge = null;
let numW = null;
let numH = null;
let hideTimer = 0;

let posBadge = null;
let posX = null;
let posY = null;
let posHideTimer = 0;

const GAP = 14; // 角标离手柄/角的屏幕距离
const EDGE = 8; // 距画布边缘至少留这么多

function ensureBadge() {
  if (badge && badge.isConnected) return badge;
  if (!ui?.stage) return null;
  badge = document.createElement("div");
  badge.className = "canvas-resize-size";
  badge.setAttribute("aria-hidden", "true");
  badge.innerHTML =
    '<span class="rs-axis">宽</span><b data-rs="w">0</b><span class="rs-unit">px</span>' +
    '<span class="rs-times">×</span>' +
    '<span class="rs-axis">高</span><b data-rs="h">0</b><span class="rs-unit">px</span>';
  numW = badge.querySelector('[data-rs="w"]');
  numH = badge.querySelector('[data-rs="h"]');
  ui.stage.append(badge);
  return badge;
}

function ensurePosBadge() {
  if (posBadge && posBadge.isConnected) return posBadge;
  if (!ui?.stage) return null;
  posBadge = document.createElement("div");
  posBadge.className = "canvas-resize-size canvas-move-pos";
  posBadge.setAttribute("aria-hidden", "true");
  posBadge.innerHTML =
    '<span class="rs-axis">X</span><b data-rs="x">0</b><span class="rs-unit">px</span>' +
    '<span class="rs-sep"></span>' +
    '<span class="rs-axis">Y</span><b data-rs="y">0</b><span class="rs-unit">px</span>';
  posX = posBadge.querySelector('[data-rs="x"]');
  posY = posBadge.querySelector('[data-rs="y"]');
  ui.stage.append(posBadge);
  return posBadge;
}

/* 这块面板当前显示出来的宽高：文字块的显示高度记在 minH 上 */
export function resizeSizeOf(item) {
  if (!item) return { w: 0, h: 0 };
  const w = Math.max(0, Math.round(Number(item.w) || 0));
  const rawH = item.type === "text" && item.minH > 0 ? item.minH : item.h;
  const h = Math.max(0, Math.round(Number(rawH) || 0));
  return { w, h };
}

export function showResizeSize(item, dir) {
  const el = ensureBadge();
  if (!el || !item || !dir) return;
  clearTimeout(hideTimer);
  hideMovePos();

  const { w, h } = resizeSizeOf(item);
  numW.textContent = String(w);
  numH.textContent = String(h);

  /* 正在拖的那个手柄在舞台上的位置（世界坐标 → 屏幕坐标） */
  const wx = dir.includes("w") ? item.x : dir.includes("e") ? item.x + item.w : item.x + item.w / 2;
  const wy = dir.includes("n") ? item.y : dir.includes("s") ? item.y + item.h : item.y + item.h / 2;
  const anchor = worldToStage(wx, wy);

  const bw = el.offsetWidth;
  const bh = el.offsetHeight;
  const stageW = ui.stage.clientWidth;
  const stageH = ui.stage.clientHeight;

  /* 优先贴着手柄外侧（东→右、西→左、南→下、北→上），放不下就翻到对侧 */
  let left;
  if (dir.includes("e")) {
    left = anchor.x + GAP;
    if (left + bw > stageW - EDGE) left = anchor.x - GAP - bw;
  } else if (dir.includes("w")) {
    left = anchor.x - GAP - bw;
    if (left < EDGE) left = anchor.x + GAP;
  } else {
    left = anchor.x - bw / 2;
  }

  let top;
  if (dir.includes("s")) {
    top = anchor.y + GAP;
    if (top + bh > stageH - EDGE) top = anchor.y - GAP - bh;
  } else if (dir.includes("n")) {
    top = anchor.y - GAP - bh;
    if (top < EDGE) top = anchor.y + GAP;
  } else {
    top = anchor.y - bh / 2;
  }

  left = Math.max(EDGE, Math.min(stageW - bw - EDGE, left));
  top = Math.max(EDGE, Math.min(stageH - bh - EDGE, top));

  el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  el.classList.add("is-on");
}

/* 松手后让角标多留一会儿，能看清最后落定的尺寸，再淡出 */
export function fadeResizeSize(delay = 800) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    badge?.classList.remove("is-on");
  }, delay);
}

export function hideResizeSize() {
  clearTimeout(hideTimer);
  badge?.classList.remove("is-on");
}

/* 拖动面板挪位：贴在面板左上角外侧显示左上角坐标（世界坐标，跟 grid 吸附后的落点一致）。
   默认在角的上方左对齐；顶上放不下就放到角下方，右边放不下就改成右对齐到角。 */
export function showMovePos(bounds) {
  const el = ensurePosBadge();
  if (!el || !bounds) return;
  clearTimeout(posHideTimer);
  hideResizeSize();

  posX.textContent = String(Math.round(bounds.x));
  posY.textContent = String(Math.round(bounds.y));

  const corner = worldToStage(bounds.x, bounds.y);
  const bw = el.offsetWidth;
  const bh = el.offsetHeight;
  const stageW = ui.stage.clientWidth;
  const stageH = ui.stage.clientHeight;

  let left = corner.x;
  if (left + bw > stageW - EDGE) left = corner.x - bw;
  let top = corner.y - GAP - bh;
  if (top < EDGE) top = corner.y + GAP;

  left = Math.max(EDGE, Math.min(stageW - bw - EDGE, left));
  top = Math.max(EDGE, Math.min(stageH - bh - EDGE, top));

  el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  el.classList.add("is-on");
}

export function fadeMovePos(delay = 800) {
  clearTimeout(posHideTimer);
  posHideTimer = setTimeout(() => {
    posBadge?.classList.remove("is-on");
  }, delay);
}

export function hideMovePos() {
  clearTimeout(posHideTimer);
  posBadge?.classList.remove("is-on");
}