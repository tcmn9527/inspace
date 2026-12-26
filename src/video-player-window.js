/* 视频播放窗口（label = video-player）。
 *
 * 窗口本身由 Rust 侧 open_video_player 创建，这里是窗口里的内容：
 * 一个 <video> + 自绘标题栏。首次打开从 URL query 拿片子，
 * 窗口已经开着时由主窗口推 inspace:video-open 事件换片。
 *
 * 窗口拖动靠 data-tauri-drag-region，缩放交给系统（resizable 窗口的边缘）。
 */

import { initJellyTooltip } from "./jelly-tooltip.js";

initJellyTooltip();

const { invoke, convertFileSrc } = window.__TAURI__.core;
const { getCurrentWindow } = window.__TAURI__.window;
const { emitTo, listen } = window.__TAURI__.event;

const appWindow = getCurrentWindow();
const video = document.getElementById("video");
const titleEl = document.querySelector(".video-window-title");
const pinBtn = document.getElementById("video-pin");
const minBtn = document.getElementById("video-min");
const closeBtn = document.getElementById("video-close");
const menuEl = document.getElementById("video-menu");
const toastEl = document.getElementById("video-toast");
const frameEl = document.getElementById("video-frame");

/* 原生控件右边那个「⋮」里只有下载、画中画、倍速，
   看片时全用不上。把能关的都关掉，菜单空了按钮也就不画了。
   （video.html 里没法写这些，controlsList 只能从 JS 设） */
video.controlsList = "nodownload noplaybackrate noremoteplayback";
video.disablePictureInPicture = true;

let pinned = false;
let currentKey = "";
/* 这一帧是不是已经发给主窗口在生成了，防止连点堆一串 ffmpeg */
let coverBusy = false;

/* 窗口贴合画面用：标题栏高度（和 CSS 对齐）和 Chromium 桌面版原生控制条的高度。
   控制条是浮在画面底部的，而且画面要垂直居中——上下各留一条控制条的高度，
   这样居中之后底部那条正好被控件占着，字幕不会被压。 */
const HEAD_H = 36;
const CONTROLS_H = 48;
const CHROME_H = HEAD_H + CONTROLS_H * 2;

/* 逐帧用：当前帧的精确时间（requestVideoFrameCallback 给的 mediaTime）
   和真实帧时长。默认按电影常用的 24fps 起步，真播起来以后用相邻两帧的间隔校准。 */
let frameTime = 0;
let lastSample = 0;
let frameDur = 1 / 24;

/* 长按时系统会按「系统重复率」连发 keydown（每秒二三十次），比一次 seek 快得多。
   所以按键先攒成待走的帧数，同一时刻只放一次 seek，走完再接着走下一帧：
   画面匀速前进，不会堆出一串并发的 seek 把解码器拖死。
   攒太多说明 seek 跟不上手速，丢掉多余的——松手就停，不会继续往前溜。 */
let pendingSteps = 0;
let stepping = false;
let seekToken = 0;
const MAX_BACKLOG = 6;

async function load({ canvas, src, linked, name }) {
  if (!src) return;
  /* 同一部片子重复双击只聚焦窗口，别把播放进度重置了 */
  const key = `${canvas}|${src}|${linked ? 1 : 0}`;
  if (key === currentKey) return;
  currentKey = key;

  const label = String(name || "").trim() || "视频";
  titleEl.textContent = label;
  titleEl.title = label;
  document.title = label;

  /* 换片了，逐帧的基准跟着清掉，别拿上一部的帧时间算这一部 */
  frameTime = 0;
  lastSample = 0;
  frameDur = 1 / 24;
  pendingSteps = 0;
  stepping = false;
  seekToken += 1;
  if (frameEl) frameEl.hidden = true;

  try {
    const path = await invoke("canvas_video_url", { id: canvas, src, linked: Boolean(linked) });
    video.src = convertFileSrc(path);
    video.play().catch(() => {
      /* 自动播放被拦是常事，点一下播放键就行，不用弹错误 */
    });
  } catch (error) {
    titleEl.textContent = `打不开这个视频：${error}`;
  }
}

/* 打开片子时按它自己的比例定窗口高度：宽度保持现在的，
   高度 = 画面高 + 标题栏 + 控制条（控制条浮在画面底部，不占位就把字幕压了）。
   竖屏片会把高度顶到屏幕外，这时反过来按屏幕高度收宽度。
   调不动就保持原样——CSS 是 contain + 顶部对齐，画面本身不会被裁。 */
async function fitWindowToVideo() {
  if (!video.videoWidth || !video.videoHeight) return;
  try {
    const scale = await appWindow.scaleFactor();
    const inner = await appWindow.innerSize();
    let width = Math.round(inner.width / scale);
    const ratio = video.videoWidth / video.videoHeight;
    let height = Math.round(width / ratio) + CHROME_H;
    const maxHeight = Math.round((window.screen?.availHeight || 1080) * 0.94);
    if (height > maxHeight) {
      height = maxHeight;
      width = Math.round((height - CHROME_H) * ratio);
    }
    const LogicalSize = window.__TAURI__?.dpi?.LogicalSize;
    const size = LogicalSize
      ? new LogicalSize(width, height)
      : { type: "Logical", width, height };
    await appWindow.setSize(size);
  } catch {
    /* 拿不到窗口信息就保持原尺寸 */
  }
}

video.addEventListener("loadedmetadata", () => void fitWindowToVideo());

/* ---------- 首次打开：URL 带参数 ---------- */

const params = new URLSearchParams(location.search);
if (params.get("src")) {
  load({
    canvas: params.get("canvas") || "",
    src: params.get("src") || "",
    linked: params.get("linked") === "1",
    name: params.get("name") || "",
  });
}

/* ---------- 窗口已经开着：主窗口推过来换片 ---------- */

listen("inspace:video-open", (event) => {
  void load(event.payload || {});
});

/* ---------- 播放中右键：暂停 / 当前帧设为封面 ---------- */

function hideMenu() {
  menuEl.hidden = true;
}

function placeMenu(x, y) {
  menuEl.hidden = false;
  /* 先亮出来量尺寸，再决定往左/往上翻，免得贴边被裁掉 */
  const rect = menuEl.getBoundingClientRect();
  const left = x + rect.width > window.innerWidth - 8 ? x - rect.width : x;
  const top = y + rect.height > window.innerHeight - 8 ? y - rect.height : y;
  menuEl.style.left = `${Math.max(8, left)}px`;
  menuEl.style.top = `${Math.max(8, top)}px`;
}

function showToast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toastEl.hidden = true;
  }, 1800);
}

/* ---------- 逐帧 ---------- */

function fmtTime(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const ms = Math.round((total - Math.floor(total)) * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${h ? `${h}:` : ""}${pad(m)}:${pad(s)}.${pad(ms, 3)}`;
}

function paintFrame() {
  if (!frameEl) return;
  if (!video.videoWidth) {
    frameEl.hidden = true;
    return;
  }
  const fps = frameDur > 0 ? 1 / frameDur : 0;
  frameEl.hidden = false;
  frameEl.textContent = `${fmtTime(frameTime || video.currentTime)} · ${
    fps ? fps.toFixed(fps >= 50 ? 0 : 2) : "--"
  }fps`;
}

/* 每呈现一帧就回来一次：记下它的精确时间，顺便把帧率校准成真实值。
   浏览器不给「这一帧多长」，只能靠相邻两帧的间隔倒推；跳着播时差值很大，不参与校准。 */
function trackFrame() {
  if (typeof video.requestVideoFrameCallback !== "function") return;
  const tick = (_now, meta) => {
    if (!video.paused && lastSample > 0 && meta.mediaTime > lastSample) {
      const delta = meta.mediaTime - lastSample;
      if (delta > 1 / 120 && delta < 1 / 10) {
        frameDur = frameDur * 0.7 + delta * 0.3;
      }
    }
    if (meta.mediaTime > 0) lastSample = meta.mediaTime;
    frameTime = meta.mediaTime;
    paintFrame();
    video.requestVideoFrameCallback(tick);
  };
  video.requestVideoFrameCallback(tick);
}

/* 走一帧。负向就退一帧。
   基准用「当前帧的 mediaTime」而不是 currentTime：后者是浮点，落在同一帧里时
   浏览器认成没动，按半天不动地方。多走一点点（1.02）保证真跨过帧边界。 */
function pumpSteps() {
  if (stepping || !pendingSteps) return;
  if (!video.videoWidth) {
    pendingSteps = 0;
    return;
  }
  if (!video.paused) video.pause();
  stepping = true;
  const dir = pendingSteps > 0 ? 1 : -1;
  const base = frameTime || video.currentTime;
  const step = frameDur * (dir > 0 ? 1.02 : 0.98);
  const target = Math.max(0, Math.min((video.duration || 0) - 0.001, base + dir * step));
  if (Math.abs(target - base) < 0.0005) {
    pendingSteps = 0;
    stepping = false;
    return;
  }
  /* 一次只放一个 seek。旧 seek 的 seeked 晚到时，不能拿它释放新一次步进的锁，
     否则两次 seek 会叠在一起，解码器越跑越慢——这就是长按一会儿就卡的原因。 */
  const token = ++seekToken;
  video.addEventListener(
    "seeked",
    () => {
      if (token !== seekToken) return;
      stepping = false;
      lastSample = 0;
      /* rVFC 要等到这一帧真画出来才回调，中间这段用 currentTime 顶着，
         不然连续按会用旧的 frameTime 算出同一个目标，原地踏步 */
      frameTime = video.currentTime;
      pendingSteps -= dir;
      pumpSteps();
    },
    { once: true },
  );
  video.currentTime = target;
  /* 4K 大文件 seek 要现解码，久久不回就当这一下丢了，别再堵着后面的按键 */
  setTimeout(() => {
    if (token !== seekToken) return;
    stepping = false;
    pendingSteps = 0;
  }, 1500);
}

function stepFrame(dir) {
  if (!video.videoWidth) return;
  pendingSteps = Math.max(-MAX_BACKLOG, Math.min(MAX_BACKLOG, pendingSteps + dir));
  pumpSteps();
}

/* Shift + 方向键：一次一秒，粗调时不用去够原生进度条 */
function nudgeBy(seconds) {
  if (!video.videoWidth) return;
  if (!video.paused) video.pause();
  /* 手调位置了，攒着的逐帧请求就不作数了；在途的那次 seek 也让它作废 */
  pendingSteps = 0;
  stepping = false;
  seekToken += 1;
  video.currentTime = Math.max(
    0,
    Math.min((video.duration || 0) - 0.001, video.currentTime + seconds),
  );
  lastSample = 0;
}

document.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  const toggle = menuEl.querySelector('[data-act="toggle"]');
  toggle.textContent = video.paused ? "播放" : "暂停";
  placeMenu(event.clientX, event.clientY);
});

document.addEventListener("pointerdown", (event) => {
  if (!menuEl.hidden && !event.target.closest("#video-menu")) hideMenu();
});

menuEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-act]");
  if (!button) return;
  const act = button.dataset.act;
  hideMenu();
  if (act === "toggle") {
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
    return;
  }
  if (act === "cover") {
    if (coverBusy) return;
    /* 暂停着才取得到"这一帧"：先停住，再把它交给主窗口去截 */
    video.pause();
    coverBusy = true;
    showToast("正在生成封面…");
    emitTo("main", "inspace:video-set-cover", { time: video.currentTime }).catch(() => {
      coverBusy = false;
      showToast("没能通知主窗口");
    });
  }
});

/* 主窗口办完了回一句，这里给个结果提示 */
listen("inspace:video-cover-result", (event) => {
  coverBusy = false;
  const ok = Boolean(event.payload?.ok);
  showToast(ok ? "封面已更新" : String(event.payload?.message || "取封面失败"));
});

/* ---------- 置顶 ---------- */

pinBtn.addEventListener("click", () => {
  pinned = !pinned;
  void appWindow.setAlwaysOnTop(pinned);
  pinBtn.classList.toggle("is-on", pinned);
  pinBtn.title = pinned ? "取消置顶" : "置顶显示";
  pinBtn.setAttribute("aria-label", pinBtn.title);
});
minBtn.addEventListener("click", () => {
  void appWindow.minimize();
});

/* ---------- 关闭 ----------
 *
 * 不用 close()：它只是"请求关闭"，会被下面的 onCloseRequested 接住，
 * 而我们又要在这个回调里发通知，来回一轮窗口就关不掉了。
 * 干脆显式接管：阻止默认关闭 → 通知主窗口 → 自己 destroy。 */

async function shut() {
  try {
    await emitTo("main", "inspace:video-closed", {});
  } catch {
    /* 主窗口已经没了就不用通知了 */
  }
  await appWindow.destroy();
}

closeBtn.addEventListener("click", () => void shut());

/* 原生控件一旦拿到焦点，Chrome 会在内部直接吃掉左右键（±5 秒），
   在 keydown 里 preventDefault 也拦不住。所以焦点一落到 <video> 上就立刻挪走，
   让方向键只走我们这套逐帧逻辑。点进度条、拖滑块都不依赖焦点，照常能用。 */
const focusSink = document.createElement("div");
focusSink.tabIndex = -1;
focusSink.setAttribute("aria-hidden", "true");
focusSink.style.cssText =
  "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;";
document.body.append(focusSink);

document.addEventListener(
  "focusin",
  (event) => {
    if (event.target === video) focusSink.focus({ preventScroll: true });
  },
  true,
);

document.addEventListener(
  "keydown",
  (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    /* 方向键和 , . 一帧一帧走；Shift 加上就是一次一秒。
       捕获阶段拦下来，别让原生控件先把它当成 ±5 秒的跳转 */
    if (event.key === "ArrowLeft" || event.key === ",") {
      event.preventDefault();
      if (event.shiftKey) nudgeBy(-1);
      else stepFrame(-1);
      return;
    }
    if (event.key === "ArrowRight" || event.key === ".") {
      event.preventDefault();
      if (event.shiftKey) nudgeBy(1);
      else stepFrame(1);
      return;
    }
    /* 焦点被挪走以后，原生控件的快捷键也没了，这三条补回来 */
    if (event.key === " " || event.key === "k" || event.key === "K") {
      event.preventDefault();
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      video.muted = false;
      video.volume = Math.max(
        0,
        Math.min(1, video.volume + (event.key === "ArrowUp" ? 0.05 : -0.05)),
      );
      return;
    }
    if (event.key === "m" || event.key === "M") {
      video.muted = !video.muted;
      return;
    }
    if (event.key !== "Escape") return;
    /* 菜单开着时 Esc 只收菜单，别顺手把窗口也关了 */
    if (!menuEl.hidden) {
      hideMenu();
      return;
    }
    void shut();
  },
  true,
);

trackFrame();

/* 任务栏关闭、系统关闭也走同一条路 */
appWindow.onCloseRequested((event) => {
  event.preventDefault();
  void shut();
});
