/* 全局软件字体（不含阅读器正文——那套由 reader.js 的 --reader-font 独立管理）。
 *
 * 与 theme.js 同构：选中项存 localStorage，模块加载时就先套上（早于首帧，不闪默认）。
 * 主窗口是唯一真源：设置窗口点卡片 → 本地套上 + 通知 main；main 套上后广播回来。
 *
 * 中英分离：每个字体给「正文栈 + 标题栈」两条，拉丁字体在前、中文在后，
 * 靠 @font-face 的 unicode-range 逐字符匹配——英文数字维持原观感，中文换字体。
 *
 * 自定义字体（用户从本机导入的文件）：存在数据目录 fonts/，后端授权后返回绝对路径，
 * 这里用 convertFileSrc 转成 asset:// 注册 @font-face。自定义档的正文栈和标题栈都
 * 换成同一个家族名（用户选的就是「正文+标题都替换」）。 */

const STORAGE_KEY = "workbench.appFont";

/* 默认为系统默认字体。霞鹜文楷仍作为内置档保留，用户可随时在设置里选。 */
const DEFAULT_FONT = "system";

/* [id, 名称, 正文栈, 标题栈] —— 标题栈只在拉丁前缀上与正文不同（Syne） */
export const APP_FONTS = [
  [
    "lxgw", "霞鹜文楷（内置）",
    '"Manrope", "LXGW WenKai", "Segoe UI", "Microsoft YaHei", sans-serif',
    '"Syne", "LXGW WenKai", "Segoe UI", "Microsoft YaHei", sans-serif',
  ],
  [
    "system", "系统默认",
    'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
    'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
  ],
  [
    "yahei", "微软雅黑",
    '"Segoe UI", "Microsoft YaHei", sans-serif',
    '"Segoe UI", "Microsoft YaHei", sans-serif',
  ],
  [
    "song", "宋体",
    '"Georgia", "SimSun", "Songti SC", serif',
    '"Georgia", "SimSun", "Songti SC", serif',
  ],
  [
    "hei", "黑体",
    '"Segoe UI", "SimHei", "Microsoft YaHei", sans-serif',
    '"Segoe UI", "SimHei", "Microsoft YaHei", sans-serif',
  ],
  [
    "kai", "楷体",
    '"Georgia", "KaiTi", "STKaiti", "Kaiti SC", serif',
    '"Georgia", "KaiTi", "STKaiti", "Kaiti SC", serif',
  ],
  [
    "fangsong", "仿宋",
    '"Georgia", "FangSong", "STFangsong", serif',
    '"Georgia", "FangSong", "STFangsong", serif',
  ],
];

const core = window.__TAURI__?.core;
const CUSTOM_PREFIX = "custom:";
const FAMILY_PREFIX = "InspaceFont_";

let currentId = null;
/* 已导入的自定义字体档（和 APP_FONTS 同形状），由 loadCustomFonts 填充 */
let customFonts = [];
/* 模块加载时若保存的是自定义档，等字体注册完再套上 */
let pendingCustom = null;

const faceStyleId = (fontId) => `inspace-font-face-${fontId}`;

function formatOf(ext) {
  return ({ ttf: "truetype", otf: "opentype", woff: "woff", woff2: "woff2" })[String(ext).toLowerCase()] || "";
}

/* 把一个字体文件注册成 @font-face。重复注册先删旧的（重导入换字节时用）。 */
function registerFace(record) {
  if (!core?.convertFileSrc) return;
  const family = `${FAMILY_PREFIX}${record.id}`;
  document.getElementById(faceStyleId(record.id))?.remove();
  const style = document.createElement("style");
  style.id = faceStyleId(record.id);
  style.dataset.inspaceFont = record.id;
  const url = core.convertFileSrc(record.path);
  const fmt = formatOf(record.ext);
  style.textContent = `@font-face{font-family:"${family}";src:url("${url}")${fmt ? ` format("${fmt}")` : ""};font-display:swap}`;
  document.head.append(style);
}

function allFonts() {
  return [...APP_FONTS, ...customFonts];
}

function apply(id, { persist = true } = {}) {
  const font = allFonts().find((f) => f[0] === id) || APP_FONTS.find((f) => f[0] === DEFAULT_FONT);
  const root = document.documentElement;
  /* 写变量而不是直接写 font-family 属性：base.css 的 :root 引用这两个变量，
     阅读器 .reader-root 里覆盖它们，从而与全局字体隔离。 */
  root.style.setProperty("--app-font", font[2]);
  root.style.setProperty("--app-heading", font[3]);
  currentId = font[0];
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, font[0]);
    } catch {
      /* 隐私模式写不进去就算了，本次运行内仍生效 */
    }
  }
  for (const chip of document.querySelectorAll(".app-font-chip")) {
    chip.classList.toggle("is-active", chip.dataset.font === currentId);
  }
  document.dispatchEvent(new CustomEvent("fontchange", { detail: { id: currentId } }));
}

export function setAppFont(id) {
  apply(id);
  return currentId;
}

export function currentAppFont() {
  return currentId;
}

/* 当前全部可选字体（内置 + 自定义），设置界面据此渲染卡片 */
export function listAppFonts() {
  return allFonts();
}

/* 从后端读回已导入字体，注册 @font-face 并刷新自定义档列表。
   两个窗口各自调用：@font-face 是 per-document 的，不能只靠 localStorage。 */
export async function loadCustomFonts() {
  if (!core?.invoke) return customFonts;
  try {
    const records = await core.invoke("app_fonts_list");
    for (const style of document.querySelectorAll("style[data-inspace-font]")) style.remove();
    customFonts = (records || []).map((r) => {
      registerFace(r);
      const family = `${FAMILY_PREFIX}${r.id}`;
      const stack = `"${family}", system-ui, sans-serif`;
      return [`${CUSTOM_PREFIX}${r.id}`, r.name, stack, stack];
    });
    /* 若当前选的自定义字体被删了，回退到系统默认 */
    if (currentId?.startsWith(CUSTOM_PREFIX) && !customFonts.some((f) => f[0] === currentId)) {
      apply(DEFAULT_FONT, { persist: false });
    }
    document.dispatchEvent(new CustomEvent("customfontschange", { detail: { fonts: customFonts } }));
  } catch {
    /* 后端还没就绪就当没有自定义字体，下次再 load */
  }
  return customFonts;
}

/* 导入一个字体文件（路径由后端对话框给出），完成后重载列表 */
export async function importCustomFont(path) {
  await core.invoke("app_fonts_import", { path });
  await loadCustomFonts();
}

/* 删除自定义字体；若正选着它则回退到系统默认 */
export async function deleteCustomFont(id) {
  const wasCurrent = currentId === `${CUSTOM_PREFIX}${id}`;
  await core.invoke("app_fonts_delete", { id });
  await loadCustomFonts();
  if (wasCurrent) apply(DEFAULT_FONT);
}

/* 模块加载就套上上次选的字体（DOM 还没解析完，但 <html> 已在）。
   自定义档要先等字体注册，否则首帧会短暂落到兜底字体。 */
let saved = null;
try {
  saved = localStorage.getItem(STORAGE_KEY);
} catch {
  saved = null;
}
if (saved?.startsWith(CUSTOM_PREFIX)) {
  pendingCustom = saved;
  apply(DEFAULT_FONT, { persist: false });
  void loadCustomFonts().then(() => {
    if (pendingCustom && customFonts.some((f) => f[0] === pendingCustom)) {
      apply(pendingCustom, { persist: false });
    }
    pendingCustom = null;
  });
} else {
  apply(saved || DEFAULT_FONT, { persist: false });
  /* 非自定义档也异步载一次，让设置界面能显示已导入的字体卡片 */
  void loadCustomFonts();
}
