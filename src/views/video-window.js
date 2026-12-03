/* 视频浮动播放窗口：画布上的视频缩略图双击打开。
 *
 * 为什么不做成"块摊开"：摊开的播放器会被画布缩放、被别的块挡住，
 * 看片的时候还得先找块在哪。这里给一个盖在画布上的独立窗口，
 * 能拖、能改大小、能最大化，关掉就回到画布。
 *
 * 窗口里用原生 <video controls>：进度、音量、全屏这些都是浏览器自带的那套，
 * 省得再写一遍，也不会跟窗口自己的拖拽/缩放抢手势。
 */

import { mediaLabel } from "./canvas-items/dom-media.js";

const MIN_W = 320;
const MIN_H = 200;
const EDGE = 16; /* 最大化时离视口边缘留的空 */

let win = null; /* { mask, panel, video, grip, restored, itemId, onClose } */

function svg(paths) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

const CLOSE_SVG = svg('<path d="M6 6l12 12M18 6L6 18"/>');
/* 图钉：钉住 = 一直压在最上面 */
const PIN_SVG = svg(
  '<path d="M9 3h6l-.6 4.2 2.6 2.4v2H13v6.2l-1 1.5-1-1.5V11.6H7v-2l2.6-2.4z"/>',
);

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function panelRect() {
  const rect = win.panel.getBoundingClientRect();
  return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

function applyRect(x, y, w, h) {
  /* 别让窗口整个跑出视口：至少留一截标题栏能抓回来 */
  const maxX = window.innerWidth - 80;
  const maxY = window.innerHeight - 40;
  win.panel.style.left = `${clamp(x, -w + 80, maxX)}px`;
  win.panel.style.top = `${clamp(y, 0, maxY)}px`;
  win.panel.style.width = `${w}px`;
  win.panel.style.height = `${h}px`;
}

/* ---------- 拖标题栏 ---------- */

function bindDrag(head) {
  let drag = null;
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    if (win.maximized) return; /* 最大化时不给拖，先还原 */
    drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, ...panelRect() };
    head.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  head.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    applyRect(
      drag.x + (e.clientX - drag.startX),
      drag.y + (e.clientY - drag.startY),
      drag.w,
      drag.h,
    );
  });
  const stop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    head.releasePointerCapture?.(e.pointerId);
  };
  head.addEventListener("pointerup", stop);
  head.addEventListener("pointercancel", stop);
}

/* ---------- 右下角改大小 ---------- */

function bindResize(grip) {
  let drag = null;
  grip.addEventListener("pointerdown", (e) => {
    drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, ...panelRect() };
    grip.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
  });
  grip.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const w = Math.max(MIN_W, drag.w + (e.clientX - drag.startX));
    const h = Math.max(MIN_H, drag.h + (e.clientY - drag.startY));
    applyRect(drag.x, drag.y, w, h);
  });
  const stop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    grip.releasePointerCapture?.(e.pointerId);
  };
  grip.addEventListener("pointerup", stop);
  grip.addEventListener("pointercancel", stop);
}

/* ---------- 最大化 / 还原 ---------- */

/* 标题栏上不再放最大化按钮：原生 <video controls> 里已经有一个全屏键，
   同一个窗口摆两个"放大"的按钮反而让人犹豫点哪个。
   这里只留双击标题栏这一条路，跟系统窗口的习惯一致。 */
function toggleMaximize() {
  if (!win) return;
  if (win.maximized) {
    const r = win.restored || { x: 80, y: 80, w: 720, h: 405 };
    win.panel.classList.remove("is-max");
    applyRect(r.x, r.y, r.w, r.h);
    win.maximized = false;
    return;
  }
  win.restored = panelRect();
  win.maximized = true;
  win.panel.classList.add("is-max");
  win.panel.style.left = `${EDGE}px`;
  win.panel.style.top = `${EDGE}px`;
  win.panel.style.width = `${window.innerWidth - EDGE * 2}px`;
  win.panel.style.height = `${window.innerHeight - EDGE * 2}px`;
}

/* ---------- 打开 / 关闭 ---------- */

export function closeVideoWindow() {
  if (!win) return;
  const { mask, video, onClose } = win;
  document.removeEventListener("keydown", onKey, true);
  video.pause();
  video.removeAttribute("src");
  video.load?.();
  mask.remove();
  win = null;
  onClose?.();
}

export function isVideoWindowOpen(itemId) {
  return Boolean(win) && (!itemId || win.itemId === itemId);
}

/* item 只用来取名字；loadUrl 负责把块上的相对路径换成能播的地址 */
export async function openVideoWindow(item, loadUrl, options = {}) {
  /* 同一块再双击：已经开着就把它提到前面，不重开一个 */
  if (win && win.itemId === item.id) {
    win.panel.animate(
      [{ transform: "scale(0.985)" }, { transform: "scale(1)" }],
      { duration: 160, easing: "ease-out" },
    );
    return;
  }
  closeVideoWindow();

  const mask = document.createElement("div");
  mask.className = "video-win-mask";

  const panel = document.createElement("div");
  panel.className = "video-win";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", item.name || "视频播放");

  const head = document.createElement("div");
  head.className = "video-win-head";

  const title = document.createElement("span");
  title.className = "video-win-title";
  /* 和缩略图卡同一个显示名：不重复写 .mp4 这类扩展名 */
  const label = mediaLabel(item);
  title.textContent = label;
  title.title = label;

  const actions = document.createElement("div");
  actions.className = "video-win-actions";

  /* 置顶：钉住之后这扇窗排到所有面板前面，右键菜单和阅读层也盖不住它 */
  const pinBtn = document.createElement("button");
  pinBtn.type = "button";
  pinBtn.className = "video-win-btn video-win-pin";
  pinBtn.dataset.act = "pin";
  pinBtn.title = "置顶显示";
  pinBtn.innerHTML = PIN_SVG;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "video-win-btn video-win-close";
  closeBtn.dataset.act = "close";
  closeBtn.title = "关闭";
  closeBtn.innerHTML = CLOSE_SVG;

  actions.append(pinBtn, closeBtn);
  head.append(title, actions);

  const body = document.createElement("div");
  body.className = "video-win-body";

  const video = document.createElement("video");
  video.className = "video-win-video";
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  /* 原生控件右边那个「⋮」里只有下载、画中画、倍速这些，
     在看别人片子的时候全是多余的，把能关的关掉，菜单自己就不出现了 */
  video.controlsList = "nodownload noplaybackrate noremoteplayback";
  video.disablePictureInPicture = true;
  body.append(video);

  const grip = document.createElement("div");
  grip.className = "video-win-grip";
  grip.title = "拖动改变大小";

  panel.append(head, body, grip);
  mask.append(panel);
  document.body.append(mask);

  /* 先把这个窗口登记成"当前窗口"，applyRect / 拖拽都靠它找 DOM */
  win = {
    mask,
    panel,
    video,
    grip,
    itemId: item.id,
    restored: null,
    maximized: false,
    pinned: false,
    onClose: options.onClose,
  };

  /* 位置和尺寸要在登记之后摆：applyRect 是从 win.panel 上读的 */
  const w = Math.min(720, window.innerWidth - 80);
  const h = Math.min(405, window.innerHeight - 120);
  applyRect(
    Math.round((window.innerWidth - w) / 2),
    Math.round((window.innerHeight - h) / 2),
    w,
    h,
  );

  bindDrag(head);
  bindResize(grip);

  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    closeVideoWindow();
  });
  /* 置顶是把 mask 那一层的 z-index 抬起来：窗口本身在 mask 的层叠上下文里，
     只改 panel 的 z-index 顶不出 120 这个上下文 */
  pinBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    win.pinned = !win.pinned;
    win.mask.style.zIndex = win.pinned ? "9999" : "";
    pinBtn.classList.toggle("is-on", win.pinned);
    pinBtn.title = win.pinned ? "取消置顶" : "置顶显示";
  });
  /* 双击标题栏最大化/还原，跟系统窗口一个习惯；
     按钮就不放了——原生播放器控件里那个全屏键已经够用 */
  head.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    toggleMaximize();
  });
  /* 不再监听遮罩上的点击：这层现在不拦事件（见 CSS 的 pointer-events），
     画布该能照常操作。关窗口走 × 和 Esc 两条路。 */
  document.addEventListener("keydown", onKey, true);

  /* 地址解析可能要等一下：先把窗口立起来，地址到了再挂上 */
  let url = null;
  try {
    url = await loadUrl();
  } catch (error) {
    title.textContent = `打不开这个视频：${error?.message || error}`;
  }
  if (!win || win.panel !== panel) return; /* 等地址的工夫已经关了 */
  if (url) {
    video.src = url;
    video.play().catch(() => {
      /* 自动播放被拦是常事，用户点一下就播了，不用报错 */
    });
  }
}

function onKey(e) {
  if (e.key === "Escape" && win) {
    e.stopPropagation();
    closeVideoWindow();
  }
}
