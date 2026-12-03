/* 视频播放窗口（label = video-player）。
 *
 * 窗口本身由 Rust 侧 open_video_player 创建，这里是窗口里的内容：
 * 一个 <video> + 自绘标题栏。首次打开从 URL query 拿片子，
 * 窗口已经开着时由主窗口推 inspace:video-open 事件换片。
 *
 * 窗口拖动靠 data-tauri-drag-region，缩放交给系统（resizable 窗口的边缘）。
 */

const { invoke, convertFileSrc } = window.__TAURI__.core;
const { getCurrentWindow } = window.__TAURI__.window;
const { emitTo, listen } = window.__TAURI__.event;

const appWindow = getCurrentWindow();
const video = document.getElementById("video");
const titleEl = document.querySelector(".video-window-title");
const pinBtn = document.getElementById("video-pin");
const closeBtn = document.getElementById("video-close");
const menuEl = document.getElementById("video-menu");
const toastEl = document.getElementById("video-toast");

/* 原生控件右边那个「⋮」里只有下载、画中画、倍速，
   看片时全用不上。把能关的都关掉，菜单空了按钮也就不画了。
   （video.html 里没法写这些，controlsList 只能从 JS 设） */
video.controlsList = "nodownload noplaybackrate noremoteplayback";
video.disablePictureInPicture = true;

let pinned = false;
let currentKey = "";
/* 这一帧是不是已经发给主窗口在生成了，防止连点堆一串 ffmpeg */
let coverBusy = false;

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

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  /* 菜单开着时 Esc 只收菜单，别顺手把窗口也关了 */
  if (!menuEl.hidden) {
    hideMenu();
    return;
  }
  void shut();
});

/* 任务栏关闭、系统关闭也走同一条路 */
appWindow.onCloseRequested((event) => {
  event.preventDefault();
  void shut();
});
