/* 设置窗口：左侧平铺菜单，右侧只显示当前这一项。
 *
 * 窗口由 Rust 侧 open_settings_window 创建（label = settings），关闭就是销毁，
 * 下次打开重新读磁盘。主题和主窗口双向同步：主窗口是唯一真源，这里点色卡
 * 先本地生效再通知 main；主窗口那边有任何主题变化也会推回来。 */

import { initSettings, refreshSettings, applyUpdateState } from "./views/settings.js";
import { THEME_GROUPS, THEME_LIST, setTheme, currentTheme } from "./views/theme.js";
import {
  listAppFonts,
  setAppFont,
  currentAppFont,
  loadCustomFonts,
  importCustomFont,
  deleteCustomFont,
} from "./views/app-font.js";
import { initJellyTooltip } from "./jelly-tooltip.js";

initJellyTooltip();

const { getCurrentWindow } = window.__TAURI__.window;
const { emitTo, listen } = window.__TAURI__.event;
const { invoke } = window.__TAURI__.core;

/* 字体名来自文件名，拼进模板前先转义，避免引号/尖括号破坏结构 */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

const appWindow = getCurrentWindow();
const PANE_KEY = "workbench.settings.pane";
const PANES = ["theme", "font", "data", "gen", "video", "mcp", "shortcuts", "about", "ffmpeg"];

const ui = {};
let currentPane = "theme";

/* ---------- 左侧菜单 ---------- */

function paneButton(id) {
  return ui.nav.querySelector(`.settings-nav-item[data-pane="${id}"]`);
}

function showPane(id) {
  let target = PANES.includes(id) ? id : "theme";
  if (paneButton(target)?.hidden) target = "theme";
  currentPane = target;
  for (const button of ui.nav.querySelectorAll(".settings-nav-item")) {
    const on = button.dataset.pane === target;
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-current", on ? "page" : "false");
  }
  for (const pane of ui.content.querySelectorAll(".settings-pane")) {
    pane.hidden = pane.dataset.pane !== target;
  }
  ui.content.scrollTop = 0;
  try {
    localStorage.setItem(PANE_KEY, target);
  } catch {
    /* 写不进去只影响「记住上次」，不影响使用 */
  }
}

function initialPane() {
  const fromUrl = new URLSearchParams(location.search).get("page");
  if (fromUrl) return fromUrl;
  try {
    return localStorage.getItem(PANE_KEY) || "theme";
  } catch {
    return "theme";
  }
}

/* 条件项：视频组件只在缺 ffmpeg 时才出现。当前停在被收起的项上时退回主题页，
   别把人留在空白页。 */
function syncConditionalPanes() {
  paneButton("ffmpeg").hidden = document.querySelector("#settings-ffmpeg-card")?.hidden !== false;
  if (currentPane === "ffmpeg" && paneButton("ffmpeg").hidden) {
    showPane("theme");
  }
}

/* ---------- 主题（方案 C：双栏清单） ----------
 * 左侧：风格分类（全部 / 自然 / 科技 / 渐变 / 经典 + 套数）与明暗筛选；
 * 右侧：主题行（色板缩略 + 名称/标签 + 描述 + 选中对勾）。点一下立即套用。
 * 行上沿用 .theme-chip 类：theme.js 的 apply() 里按它同步选中态。 */

let themeGroup = "all";
let themeModeSel = "all";

const CHECK_SVG =
  '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">' +
  '<path d="M2.2 6.3 4.8 8.9 9.8 3.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function swatchEl(theme) {
  const sw = document.createElement("span");
  sw.className = "tsw";
  for (const [key, value] of Object.entries(theme.vars)) sw.style.setProperty(key, value);
  sw.innerHTML = '<span class="tsw-bar"></span><span class="tsw-card"></span><span class="tsw-dot"></span>';
  return sw;
}

function themeRow(theme) {
  const group = THEME_GROUPS.find((g) => g.id === theme.group);
  /* 两个标签各管一件事：明暗 + 风格分组（渐变组的主题即「浅色/深色 · 渐变」） */
  const tags = [theme.mode === "dark" ? "深色" : "浅色", group?.name || ""]
    .filter(Boolean)
    .map((t) => `<em>${t}</em>`)
    .join("");
  const row = document.createElement("button");
  row.type = "button";
  row.className = "theme-chip theme-row";
  row.id = `theme-chip-${theme.id}`;
  row.dataset.theme = theme.id;
  row.title = `${theme.name} · ${theme.desc}`;
  row.setAttribute("role", "option");
  row.setAttribute("aria-label", `主题 ${theme.name}`);
  row.classList.toggle("is-active", theme.id === currentTheme());
  row.innerHTML = `
    <span class="theme-row-sw"></span>
    <span class="theme-row-meta">
      <span class="theme-row-name">${theme.name}${tags}</span>
      <span class="theme-row-desc">${theme.desc}</span>
    </span>
    <span class="theme-row-check" aria-hidden="true">${CHECK_SVG}</span>
  `;
  row.querySelector(".theme-row-sw").append(swatchEl(theme));
  row.addEventListener("click", () => pickTheme(theme.id));
  return row;
}

function themeSideButton(label, on, onClick, extraClass = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `${extraClass}${on ? " is-on" : ""}`;
  b.setAttribute("aria-pressed", String(on));
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function renderThemeSide() {
  const side = ui.themeSide;
  side.textContent = "";
  side.append(
    themeSideButton("全部", themeGroup === "all", () => {
      themeGroup = "all";
      renderThemeBrowser();
    }, "theme-cat"),
  );
  for (const g of THEME_GROUPS) {
    side.append(
      themeSideButton(g.name, themeGroup === g.id, () => {
        themeGroup = g.id;
        renderThemeBrowser();
      }, "theme-cat"),
    );
  }
  const sep = document.createElement("span");
  sep.className = "theme-side-sep";
  const label = document.createElement("span");
  label.className = "theme-side-label";
  label.textContent = "明暗";
  side.append(sep, label);
  for (const [id, name] of [
    ["all", "全部"],
    ["dark", "深色"],
    ["light", "浅色"],
  ]) {
    side.append(
      themeSideButton(name, themeModeSel === id, () => {
        themeModeSel = id;
        renderThemeBrowser();
      }, "theme-mode"),
    );
  }
}

function renderThemeList() {
  const list = THEME_LIST.filter(
    (t) => (themeGroup === "all" || t.group === themeGroup) && (themeModeSel === "all" || t.mode === themeModeSel),
  );
  ui.themeList.replaceChildren(...list.map(themeRow));
}

function renderThemeBrowser() {
  renderThemeSide();
  renderThemeList();
}

function pickTheme(id) {
  if (currentTheme() === id) return;
  setTheme(id);
  /* 主窗口那侧收到后 setTheme，它会再把最终值推回来（theme-sync）。
     这里先本地生效是为了点下去就换色，不依赖跨窗口的往返。 */
  emitTo("main", "inspace:theme-set", { id }).catch(() => {});
}

/* ---------- 字体 ---------- */

function fontCard(font) {
  const [id, name, bodyStack] = font;
  const isCustom = id.startsWith("custom:");
  const card = document.createElement("button");
  card.type = "button";
  card.className = "app-font-chip";
  card.dataset.font = id;
  card.setAttribute("aria-label", `字体 ${name}`);
  /* 样本实时用该字体的栈渲染，一眼看出效果。字体栈含双引号，必须走 DOM API
     设置 style.fontFamily——拼进 style="..." 属性会被里面的双引号提前截断。 */
  card.innerHTML = `
    <span class="app-font-sample">字体 Aa 中文</span>
    <span class="app-font-name">${escapeHtml(name)}</span>
  `;
  card.querySelector(".app-font-sample").style.fontFamily = bodyStack;
  card.classList.toggle("is-active", id === currentAppFont());
  card.addEventListener("click", () => pickFont(id));
  if (isCustom) {
    card.classList.add("is-custom");
    const del = document.createElement("span");
    del.className = "app-font-del";
    del.textContent = "×";
    del.title = `删除字体 ${name}`;
    del.setAttribute("aria-label", del.title);
    del.addEventListener("click", async (event) => {
      event.stopPropagation();
      event.preventDefault();
      const fontId = id.slice("custom:".length);
      await deleteCustomFont(fontId);
      renderFontCards();
      /* 主窗口无论选没选这个字体，都让它重载一次列表并同步选中态 */
      emitTo("main", "inspace:app-fonts-changed", {}).catch(() => {});
    });
    card.append(del);
  }
  return card;
}

function importFontCard() {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "app-font-chip app-font-import";
  card.innerHTML = `
    <span class="app-font-import-plus">＋</span>
    <span class="app-font-name">导入字体文件…</span>
  `;
  card.title = "从本机导入 ttf / otf / woff / woff2 字体";
  card.addEventListener("click", async () => {
    card.disabled = true;
    try {
      const path = await invoke("app_fonts_pick");
      if (!path) return;
      await importCustomFont(path);
      renderFontCards();
      /* 让主窗口也注册这个 @font-face；若正选着别的字体不受影响 */
      emitTo("main", "inspace:app-fonts-changed", {}).catch(() => {});
    } catch (err) {
      window.__TAURI__?.dialog?.ask?.("导入字体失败：" + (err?.message || err));
    } finally {
      card.disabled = false;
    }
  });
  return card;
}

function renderFontCards() {
  ui.fontGrid.replaceChildren(...listAppFonts().map(fontCard), importFontCard());
}

function pickFont(id) {
  if (currentAppFont() === id) return;
  setAppFont(id);
  /* 和主题同构：本地先套上立即生效，再让主窗口套上并广播回来 */
  emitTo("main", "inspace:app-font-set", { id }).catch(() => {});
}

/* ---------- 事件 ---------- */

function setupWindow() {
  document.querySelector("#settings-win-min").addEventListener("click", () => appWindow.minimize());
  document.querySelector("#settings-win-close").addEventListener("click", () => appWindow.close());

  document.querySelectorAll(".settings-nav-item").forEach((button) => {
    button.addEventListener("click", () => showPane(button.dataset.pane));
  });

  /* Esc 关窗口：输入框和正在弹出的对话框自己先用掉 Esc，不连窗口一起关 */
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.repeat) return;
    const target = event.target;
    if (
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
      return;
    }
    event.preventDefault();
    appWindow.close();
  });

  /* 和主窗口一样：鼠标点完按钮摘掉焦点，键盘操作（detail=0）保留焦点框 */
  document.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest?.("button");
      if (button && event.detail > 0) button.blur();
    },
    true,
  );

  document.addEventListener("contextmenu", (event) => event.preventDefault());

  listen("inspace:theme-sync", (event) => {
    const id = event.payload?.id;
    if (id && id !== currentTheme()) setTheme(id);
  }).catch(() => {});

  listen("inspace:app-font-sync", (event) => {
    const id = event.payload?.id;
    if (id && id !== currentAppFont()) setAppFont(id);
  }).catch(() => {});

  /* 主窗口导入/删除了字体：这里重载一次，卡片和 @font-face 跟上
     （主窗口处理的字体会通过 app-font-sync 把选中态再推回来） */
  listen("inspace:app-fonts-changed", () => {
    void loadCustomFonts().then(() => renderFontCards());
  }).catch(() => {});

  /* 本窗口 import/delete 后 app-font.js 派发，刷新卡片选中态 */
  document.addEventListener("customfontschange", () => renderFontCards());

  listen("inspace:settings-page", (event) => {
    if (event.payload) showPane(String(event.payload));
  }).catch(() => {});

  document.addEventListener("themechange", syncConditionalPanes);
}

function start() {
  ui.nav = document.querySelector("#settings-nav");
  ui.content = document.querySelector("#settings-content");
  ui.themeSide = document.querySelector("#settings-theme-side");
  ui.themeList = document.querySelector("#settings-theme-list");
  ui.fontGrid = document.querySelector("#settings-font-grid");
  ui.nav.querySelectorAll(".settings-nav-item").forEach((button) => {
    button.id = `settings-pane-${button.dataset.pane}`;
  });

  setupWindow();
  initSettings({ onFfmpegState: syncConditionalPanes });
  renderThemeBrowser();
  renderFontCards();
  /* 触发一次自定义字体加载（模块顶层那次可能早于监听注册）；完成后
     customfontschange 会重新渲染卡片，把已导入的字体显示出来 */
  void loadCustomFonts();
  showPane(initialPane());
  syncConditionalPanes();

  refreshSettings().then(syncConditionalPanes);
  /* 问一次主窗口当前主题：两个 webview 的 localStorage 同源共享，
     但主窗口可能刚被 MCP 改过，以它为准更稳。 */
  emitTo("main", "inspace:theme-query", {}).catch(() => {});
  emitTo("main", "inspace:app-font-query", {}).catch(() => {});
  /* 主窗口启动时检查到新版本会广播过来；已经开着设置窗口也能立刻点亮 */
  listen("inspace:update-state", (event) => applyUpdateState(event.payload)).catch(() => {});
}

start();

/* 窗口由 Rust 以隐藏状态创建，页面 load 完成时那边会 show。
   这里不再用 rAF：隐藏窗口里 rAF 会被节流，反而拖到兜底定时器才出现。 */
