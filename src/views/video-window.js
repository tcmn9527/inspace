/* 视频浮动播放窗口：画布上的视频缩略图双击打开。
 *
 * 为什么不做成"块摊开"：摊开的播放器会被画布缩放、被别的块挡住，
 * 看片的时候还得先找块在哪。这里给一个盖在画布上的独立窗口，
 * 能拖、能改大小、能最大化，关掉就回到画布。
 *
 * 窗口里用原生 <video controls>：进度、音量、全屏这些都是浏览器自带的那套，
 * 省得再写一遍，也不会跟窗口自己的拖拽/缩放抢手势。
 */

const MIN_W = 320;
const MIN_H = 200;
const EDGE = 16; /* 最大化时离视口边缘留的空 */

let win = null; /* { mask, panel, video, grip, restored, itemId, onClose } */

function svg(paths) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

const MAX_SVG = svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>');
const MIN_SVG = svg('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>');
const CLOSE_SVG = svg('<path d="M6 6l12 12M18 6L6 18"/>');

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

function toggleMaximize() {
  if (!win) return;
  const button = win.panel.querySelector('[data-act="max"]');
  if (win.maximized) {
    const r = win.restored || { x: 80, y: 80, w: 720, h: 405 };
    win.panel.classList.remove("is-max");
    applyRect(r.x, r.y, r.w, r.h);
    win.maximized = false;
    win.panel.style.borderRadius = "";
    if (button) {
      button.innerHTML = MAX_SVG;
      button.title = "最大化";
    }
    return;
  }
  win.restored = panelRect();
  win.maximized = true;
  win.panel.classList.add("is-max");
  win.panel.style.left = `${EDGE}px`;
  win.panel.style.top = `${EDGE}px`;
  win.panel.style.width = `${window.innerWidth - EDGE * 2}px`;
  win.panel.style.height = `${window.innerHeight - EDGE * 2}px`;
  if (button) {
    button.innerHTML = MIN_SVG;
    button.title = "还原";
  }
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
  title.textContent = item.name || "未命名视频";
  title.title = item.name || "";

  const actions = document.createElement("div");
  actions.className = "video-win-actions";

  const maxBtn = document.createElement("button");
  maxBtn.type = "button";
  maxBtn.className = "video-win-btn";
  maxBtn.dataset.act = "max";
  maxBtn.title = "最大化";
  maxBtn.innerHTML = MAX_SVG;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "video-win-btn video-win-close";
  closeBtn.dataset.act = "close";
  closeBtn.title = "关闭";
  closeBtn.innerHTML = CLOSE_SVG;

  actions.append(maxBtn, closeBtn);
  head.append(title, actions);

  const body = document.createElement("div");
  body.className = "video-win-body";

  const video = document.createElement("video");
  video.className = "video-win-video";
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  body.append(video);

  const grip = document.createElement("div");
  grip.className = "video-win-grip";
  grip.title = "拖动改变大小";

  panel.append(head, body, grip);
  mask.append(panel);
  document.body.append(mask);

  /* 先把这个窗口登记成"当前窗口"，applyRect / 拖拽都靠它找 DOM */
  win = { mask, panel, video, grip, itemId: item.id, restored: null, maximized: false, onClose: options.onClose };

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

  maxBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleMaximize();
  });
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    closeVideoWindow();
  });
  /* 双击标题栏也是最大化/还原，跟系统窗口一个习惯 */
  head.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    toggleMaximize();
  });
  mask.addEventListener("pointerdown", (e) => {
    if (e.target === mask) closeVideoWindow();
  });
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
