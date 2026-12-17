import { enterCanvas, initCanvas, leaveCanvas } from "./views/canvas.js";
import { currentTheme, currentBackgroundColor, setTheme } from "./views/theme.js";
import { currentAppFont, setAppFont, loadCustomFonts } from "./views/app-font.js";
import { initAgent } from "./views/agent.js";

const { getCurrentWindow } = window.__TAURI__.window;
const { invoke } = window.__TAURI__.core;
const { emit, emitTo, listen } = window.__TAURI__.event;

const appWindow = getCurrentWindow();

/* 启动时检查一次更新，结果同时给主窗口齿轮和设置窗口「关于」用 */
const UPDATE_STATE_KEY = "inspace.updateState";
const UPDATE_EVENT = "inspace:update-state";

function readUpdateState() {
  try {
    return JSON.parse(localStorage.getItem(UPDATE_STATE_KEY) || "null");
  } catch {
    return null;
  }
}

function writeUpdateState(info) {
  try {
    if (info) localStorage.setItem(UPDATE_STATE_KEY, JSON.stringify(info));
    else localStorage.removeItem(UPDATE_STATE_KEY);
  } catch {
    /* 写不进去不影响本次运行 */
  }
}

function paintSettingsUpdate(info) {
  const button = document.querySelector("#settings-btn");
  if (!button) return;
  const has = Boolean(info?.version);
  button.classList.toggle("has-update", has);
  const label = has ? `设置有新版本 v${info.version}` : "设置";
  button.title = label;
  button.setAttribute("aria-label", label);
}

async function checkUpdateOnBoot() {
  /* 先清掉上次的红点，别在检查期间显示过期提示 */
  writeUpdateState(null);
  paintSettingsUpdate(null);
  emit(UPDATE_EVENT, null).catch(() => {});
  let info = null;
  try {
    const update = await invoke("plugin:updater|check", { timeout: 15000 });
    if (update?.version) info = { version: String(update.version) };
  } catch {
    /* 离线或服务器失败都当作没有更新，不打扰用户 */
  }
  writeUpdateState(info);
  paintSettingsUpdate(info);
  emit(UPDATE_EVENT, info).catch(() => {});
}

/* 主窗口只有画布：设置和主题都搬进了独立的设置窗口（label = settings）。 */
let routeReady = Promise.resolve();

function openSettings(page) {
  /* 把当前主题底色交给 Rust：窗口本身也要用这个色打底，
     否则 WebView 首帧之前会先露出原生窗口的白底。 */
  invoke("open_settings_window", { page: page || null, bg: currentBackgroundColor() }).catch((error) => {
    console.error(`打开设置窗口失败：${error}`);
  });
}

async function syncMaximizeIcon() {
  const button = document.querySelector("#win-max");
  const maximized = await appWindow.isMaximized();
  button.classList.toggle("is-maximized", maximized);
  button.setAttribute("aria-label", maximized ? "还原" : "最大化");
}

window.addEventListener("DOMContentLoaded", () => {
  document.querySelector("#win-min").addEventListener("click", () => appWindow.minimize());
  document.querySelector("#win-max").addEventListener("click", () => appWindow.toggleMaximize());
  document.querySelector("#win-close").addEventListener("click", () => appWindow.close());

  /* 齿轮开设置窗口，主题也在那里设置。窗口已经开着的话，Rust 那边只把它提到前面。 */
  document.querySelector("#settings-btn")?.addEventListener("click", () => openSettings());

  /* 主题的真源在这一侧：设置窗口点色卡发过来，这里套上并写回 localStorage；
     主窗口自己因任何原因变主题（启动、MCP）时再推回设置窗口，让色卡高亮跟上。 */
  listen("inspace:theme-set", (event) => {
    const id = event.payload?.id;
    if (id) setTheme(id);
  }).catch(() => {});
  listen("inspace:theme-query", () => {
    emitTo("settings", "inspace:theme-sync", { id: currentTheme() }).catch(() => {});
  }).catch(() => {});
  document.addEventListener("themechange", () => {
    emitTo("settings", "inspace:theme-sync", { id: currentTheme() }).catch(() => {});
  });

  /* 全局软件字体的真源同样在这一侧：设置窗口点卡片发过来，这里套上并写回；
     主窗口自己因启动/MCP 换字体时再推回设置窗口，让卡片高亮跟上。 */
  listen("inspace:app-font-set", (event) => {
    const id = event.payload?.id;
    if (id) setAppFont(id);
  }).catch(() => {});
  listen("inspace:app-font-query", () => {
    emitTo("settings", "inspace:app-font-sync", { id: currentAppFont() }).catch(() => {});
  }).catch(() => {});
  document.addEventListener("fontchange", () => {
    emitTo("settings", "inspace:app-font-sync", { id: currentAppFont() }).catch(() => {});
  });

  /* 设置窗口导入/删除了字体：本窗口重新注册 @font-face（字体是 per-document 的），
     若选中的自定义字体被删，app-font.js 会回退并派发 fontchange 推回去。 */
  listen("inspace:app-fonts-changed", () => {
    void loadCustomFonts();
  }).catch(() => {});

  /* 设置窗口手动检查到新版本时，主窗口齿轮也点亮 */
  listen(UPDATE_EVENT, (event) => paintSettingsUpdate(event.payload)).catch(() => {});

  /* 设置窗口换过数据目录：重新进一次画布，别把旧目录的内容留在屏幕上 */
  listen("inspace:data-root-changed", () => {
    window.dispatchEvent(new Event("data-root-changed"));
  }).catch(() => {});

  /* 画布内部的「确保在画布页」事件保留下来；settings 路由现在等于开设置窗口 */
  window.addEventListener("inspace:route", (event) => {
    if (event.detail === "settings") {
      openSettings();
      return;
    }
    if (event.detail === "canvas") {
      routeReady = Promise.resolve(enterCanvas()).catch((error) =>
        console.error(`进画布失败：${error}`),
      );
      window.__inspace = { route: "canvas", ready: routeReady };
    }
  });

  /* 换过数据目录，画布得整组重读一遍。只换个指针的话，页面上还挂着
     旧目录那些内容，看着就像「新文件夹里也有数据」。 */
  window.addEventListener("data-root-changed", () => {
    leaveCanvas();
    routeReady = Promise.resolve(enterCanvas()).catch((error) =>
      console.error(`换目录后重进画布失败：${error}`),
    );
    window.__inspace = { route: "canvas", ready: routeReady };
  });

  /* 屏蔽 WebView2 原生右键菜单（含文本选择/输入框的剪切粘贴菜单），
     应用内只保留自己的右键菜单（见 menu.js） */
  document.addEventListener("contextmenu", (e) => e.preventDefault());

  /* 鼠标点完按钮就把焦点摘掉：之后按 Esc 收浮层时，按钮上不会留一圈焦点框。
     用捕获阶段——画布上不少按钮为了不让菜单误收会 stopPropagation。
     键盘激活的 click（detail 为 0）不清，键盘用户仍看得到焦点位置 */
  document.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest?.("button");
      if (button && event.detail > 0) button.blur();
    },
    true,
  );

  appWindow.onResized(syncMaximizeIcon);
  syncMaximizeIcon();

  initCanvas();
  initAgent();
  void checkUpdateOnBoot();
  routeReady = Promise.resolve(enterCanvas()).catch((error) => console.error(`进画布失败：${error}`));
  window.__inspace = { route: "canvas", ready: routeReady };
});
