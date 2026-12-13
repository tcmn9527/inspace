/* 全局软件字体（不含阅读器正文——那套由 reader.js 的 --reader-font 独立管理）。
 *
 * 与 theme.js 同构：选中项存 localStorage，模块加载时就先套上（早于首帧，不闪默认）。
 * 主窗口是唯一真源：设置窗口点卡片 → 本地套上 + 通知 main；main 套上后广播回来。
 *
 * 中英分离：每个字体给「正文栈 + 标题栈」两条，拉丁字体在前、中文在后，
 * 靠 @font-face 的 unicode-range 逐字符匹配——英文数字维持原观感，中文换字体。 */

const STORAGE_KEY = "workbench.appFont";

/* 内置霞鹜文楷为默认。拉丁前缀沿用设计字体 Manrope(正文)/Syne(标题)，
   字体文件都在 src/fonts/，离线可用。 */
const DEFAULT_FONT = "lxgw";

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

let currentId = null;

function apply(id, { persist = true } = {}) {
  const font = APP_FONTS.find((f) => f[0] === id) || APP_FONTS.find((f) => f[0] === DEFAULT_FONT);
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

/* 模块加载就套上上次选的字体（DOM 还没解析完，但 <html> 已在） */
let saved = null;
try {
  saved = localStorage.getItem(STORAGE_KEY);
} catch {
  saved = null;
}
apply(saved || DEFAULT_FONT, { persist: false });
