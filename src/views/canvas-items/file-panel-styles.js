/* 文件面板的 8 套预制风格：4 套果冻便签 + 4 套编辑杂志。
 * 圆角统一 10px；纯数据与 DOM 无关，模型规范化、单块浮条、右键菜单、多选样式弹层共用这一份目录。 */

const FILE_PANEL_RADIUS = 10;
export const FILE_PANEL_STYLE_DEFAULT = "jelly-mint";

export const FILE_PANEL_FAMILIES = [
  { id: "jelly", label: "果冻便签", hint: "软糖质感 · 大圆角 · 奶油底色" },
  { id: "editorial", label: "编辑杂志", hint: "杂志封面 · 色块衬线 · 纸张排版" },
];

export const FILE_PANEL_STYLES = [
  /* ---------- 果冻便签 ---------- */
  {
    id: "jelly-mint", family: "jelly", variant: 0, label: "薄荷奶糖", hint: "清爽薄荷 · 奶油白",
    radius: 10, c1: "#4fd6c2", c2: "#b8f2e4", accent: "#0e9b87", wash: "#effaf7", ink: "#182630",
  },
  {
    id: "jelly-grape", family: "jelly", variant: 1, label: "葡萄苏打", hint: "葡萄紫 · 气泡感",
    radius: 10, c1: "#8f7cf8", c2: "#d6cbff", accent: "#6552d9", wash: "#f4f1ff", ink: "#221c45",
  },
  {
    id: "jelly-peach", family: "jelly", variant: 2, label: "蜜桃布丁", hint: "蜜桃橘 · 暖奶油",
    radius: 10, c1: "#ff9c78", c2: "#ffd8c7", accent: "#e26745", wash: "#fff4ef", ink: "#3a231b",
  },
  {
    id: "jelly-soda", family: "jelly", variant: 3, label: "海盐苏打", hint: "海盐蓝 · 冰爽感",
    radius: 10, c1: "#42b7f5", c2: "#bde8ff", accent: "#1686cc", wash: "#eef8ff", ink: "#122c3d",
  },
  /* ---------- 编辑杂志 ---------- */
  {
    id: "editorial-coral", family: "editorial", variant: 0, label: "珊瑚特刊", hint: "珊瑚红 · 米白纸",
    radius: 10, block: "#ee573d", on: "#fff6ed", accent: "#ee573d", paper: "#fbf9f4", ink: "#1b1814", muted: "#8a8172",
  },
  {
    id: "editorial-cobalt", family: "editorial", variant: 1, label: "钴蓝读本", hint: "钴蓝 · 冷调纸",
    radius: 10, block: "#2554e8", on: "#f4f6ff", accent: "#2554e8", paper: "#f9f9fc", ink: "#171a2b", muted: "#7f8398",
  },
  {
    id: "editorial-lemon", family: "editorial", variant: 2, label: "柠檬索引", hint: "柠檬黄 · 黑墨",
    radius: 10, block: "#f4d63a", on: "#1f1a0a", accent: "#d2b000", paper: "#fbf9f2", ink: "#1b1814", muted: "#8a8172",
  },
  {
    id: "editorial-ink", family: "editorial", variant: 3, label: "墨黑典藏", hint: "墨黑 · 荧光绿字",
    radius: 10, block: "#1c1b20", on: "#d9ff68", accent: "#1c1b20", paper: "#fbf9f4", ink: "#1b1814", muted: "#8a8172",
  },
];

/* 选款弹层 / 多选样式里的缩略图（纯 HTML，颜色走 --t-* 变量） */
export function filePanelStyleThumbHtml(style) {
  const vars = style.family === "jelly"
    ? `--t-c1:${style.c1};--t-c2:${style.c2};--t-accent:${style.accent};--t-ink:${style.ink};`
    : `--t-block:${style.block};--t-on:${style.on};--t-accent:${style.accent};--t-paper:${style.paper};--t-ink:${style.ink};`;
  return `<span class="fp-thumb" data-family="${style.family}" data-variant="${style.variant}" style="${vars}border-radius:${FILE_PANEL_RADIUS}px">
    <i class="fp-thumb-blob b1"></i><i class="fp-thumb-blob b2"></i>
    <i class="fp-thumb-glyph"></i><i class="fp-thumb-type">TXT</i>
    <i class="fp-thumb-index">01</i><i class="fp-thumb-ext">TXT</i><i class="fp-thumb-ring"></i>
    <i class="fp-thumb-foot"><b>新文件</b><small>0 B</small></i>
  </span>`;
}

export function normalizeFilePanelStyleId(raw) {
  return FILE_PANEL_STYLES.some((style) => style.id === raw) ? raw : FILE_PANEL_STYLE_DEFAULT;
}

export function filePanelStyleOf(item) {
  return FILE_PANEL_STYLES.find((style) => style.id === item?.panelStyle) || FILE_PANEL_STYLES[0];
}

export function filePanelStylesOfFamily(family) {
  return FILE_PANEL_STYLES.filter((style) => style.family === family);
}

/* 公众号 / 头条文章面板也走果冻便签家族，但不开放编辑杂志：
   公众号默认薄荷奶糖，头条默认蜜桃布丁，保留两家的平台色记忆。 */
const ARTICLE_PANEL_STYLE_IDS = new Set(
  FILE_PANEL_STYLES.filter((style) => style.family === "jelly").map((style) => style.id),
);

export function articlePanelStyleDefaultId(type) {
  return type === "ttarticle" ? "jelly-peach" : "jelly-mint";
}

export function normalizeArticlePanelStyleId(raw, type) {
  return ARTICLE_PANEL_STYLE_IDS.has(raw) ? raw : articlePanelStyleDefaultId(type);
}

export function articlePanelStyleOf(item) {
  const id = normalizeArticlePanelStyleId(item?.panelStyle, item?.type);
  return FILE_PANEL_STYLES.find((style) => style.id === id) || FILE_PANEL_STYLES[0];
}

/* 换面板风格：圆角统一保持 10px；用户之后还能用圆角滑条微调 */
export function setFilePanelStyle(item, styleId) {
  const style = FILE_PANEL_STYLES.find((entry) => entry.id === styleId) || FILE_PANEL_STYLES[0];
  if (!item) return style;
  item.panelStyle = style.id;
  item.radius = FILE_PANEL_RADIUS;
  return style;
}

export function applyFilePanelStyleVars(panel, style) {
  if (!panel) return;
  panel.dataset.family = style.family;
  panel.dataset.variant = String(style.variant);
  panel.dataset.style = style.id;
  const set = (name, value) => {
    if (value) panel.style.setProperty(name, value);
    else panel.style.removeProperty(name);
  };
  if (style.family === "jelly") {
    set("--fp-c1", style.c1);
    set("--fp-c2", style.c2);
    set("--fp-accent", style.accent);
    set("--fp-wash", style.wash);
    set("--fp-ink", style.ink);
    for (const key of ["--fp-block", "--fp-on", "--fp-paper", "--fp-muted"]) panel.style.removeProperty(key);
  } else {
    set("--fp-block", style.block);
    set("--fp-on", style.on);
    set("--fp-accent", style.accent);
    set("--fp-paper", style.paper);
    set("--fp-ink", style.ink);
    set("--fp-muted", style.muted);
    for (const key of ["--fp-c1", "--fp-c2", "--fp-wash"]) panel.style.removeProperty(key);
  }
}

const CODE_EXTS = new Set([
  "json", "jsonl", "xml", "yaml", "yml", "toml", "ini", "js", "mjs", "cjs", "ts", "tsx", "jsx",
  "vue", "svelte", "py", "java", "kt", "rs", "go", "c", "h", "cc", "cpp", "hpp", "cs", "php",
  "rb", "swift", "sh", "bash", "ps1", "sql", "html", "htm", "css", "scss", "less", "lua", "r", "dart",
]);
const TABLE_EXTS = new Set(["csv", "tsv", "xls", "xlsx", "ods"]);
const ARCHIVE_EXTS = new Set(["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst"]);
const DB_EXTS = new Set(["db", "sqlite", "sqlite3", "mdb", "accdb"]);

export function filePanelCategory(item) {
  const ext = String(item?.ext || "").trim().toLowerCase();
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "md";
  if (ext === "csv" || ext === "tsv") return "csv";
  if (TABLE_EXTS.has(ext)) return "table";
  if (ext === "txt" || ext === "text") return "txt";
  if (ext === "log") return "log";
  if (ext === "json" || ext === "jsonl") return "json";
  if (CODE_EXTS.has(ext)) return "code";
  if (ext === "pdf") return "pdf";
  if (ext === "doc" || ext === "docx" || ext === "rtf") return "doc";
  if (ext === "ppt" || ext === "pptx" || ext === "key") return "ppt";
  if (ARCHIVE_EXTS.has(ext)) return "archive";
  if (DB_EXTS.has(ext)) return "db";
  if (["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "psd"].includes(ext)) return "image";
  if (["mp3", "wav", "flac", "aac", "ogg", "m4a"].includes(ext)) return "audio";
  if (["mp4", "mkv", "mov", "avi", "webm"].includes(ext)) return "video";
  return "file";
}

const TYPE_LABELS = {
  md: "Markdown",
  csv: "表格",
  table: "表格",
  txt: "纯文本",
  log: "日志",
  json: "JSON 数据",
  code: "代码",
  pdf: "PDF 文档",
  doc: "文档",
  ppt: "演示文稿",
  archive: "压缩包",
  db: "数据库",
  image: "图片",
  audio: "音频",
  video: "视频",
  file: "文件",
};

export function filePanelExtLabel(item) {
  const ext = String(item?.ext || "").trim().toLowerCase();
  return ext ? ext.toUpperCase().slice(0, 6) : "FILE";
}

export function filePanelTypeLabel(item) {
  return TYPE_LABELS[filePanelCategory(item)] || "文件";
}

export function filePanelMetaText(item) {
  const bytes = Math.max(0, Number(item?.size) || 0);
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const sizeText = `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
  return `${sizeText} · ${filePanelTypeLabel(item)}`;
}