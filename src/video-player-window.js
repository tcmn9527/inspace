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

/* 原生控件右边那个「⋮」里只有下载、画中画、倍速，
   看片时全用不上。把能关的都关掉，菜单空了按钮也就不画了。
   （video.html 里没法写这些，controlsList 只能从 JS 设） */
video.controlsList = "nodownload noplaybackrate noremoteplayback";
video.disablePictureInPicture = true;

let pinned = false;
let currentKey = "";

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
  if (event.key === "Escape") void shut();
});

/* 任务栏关闭、系统关闭也走同一条路 */
appWindow.onCloseRequested((event) => {
  event.preventDefault();
  void shut();
});
