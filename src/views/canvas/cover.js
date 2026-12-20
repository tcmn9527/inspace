/* 文件类块的脸：封面。
 *
 * 画布上放几百本小说时，一块一本摊开的书既占地方又吃内存（每本都是一个 iframe
 * 或一串 pdf.js 位图）。这里把默认形态改成一张书封：书名、作者、一张图。
 * 真想读的时候双击进「查看」，那里才是整屏正文。
 *
 * 封面从哪来，按能拿到的可靠程度往下退：
 *   EPUB  → OPF 里的 cover-image（后端解包，缩成缩略图存进画布目录）
 *   PDF   → pdf.js 渲第一页（前端画，顺便把总页数带回来）
 *   其余  → 拿书名画一张（文件名的《书名》作者规则 + 按名字固定一个底色）
 *
 * 封面文件落在 <画布>/covers/ 下，跟着 .inspace 一起打包：
 * 换台机器导入进来，书架还是这些封面，不用把每本书重新解一遍。
 */

import { renderPdfPage } from "../canvas-pdf.js";
import { current, scheduleItemsSave } from "../canvas.js";
import * as store from "../canvas-store.js";
import { formatSize, mediaExt } from "../canvas-items/dom-media.js";
import { drawPresetArt, findPreset, isPresetId, motifFor, presetsForKind, presetArtDataUrl } from "./cover-presets.js";

/* 缩略图尺寸：2:3 的书封比，二倍图足够卡片放大到 300 宽还清楚 */
const THUMB_W = 400;
const THUMB_H = 560;

const urlCache = new Map();
const inflight = new Map();

/* ---------- 一块只留一张封面 ---------- */

/* 换封面、换书名重画、移除封面，旧的那张都要当场收掉，
   不然 covers/ 里会躺着一堆没人认领的图。 */

function dropCover(canvasId, key) {
  if (!canvasId || !key) return;
  urlCache.delete(`${canvasId}|${key}`);
  void store.coverRemove(canvasId, key).catch(() => {});
}

/* 拷进 images/ 的那张原图：得确认没人再用它（别的块拿同一张当封面也算） */
function coverSrcInUse(src) {
  return Boolean(current) && current.items.some((one) => one.coverSrc === src);
}

function dropCoverSrc(canvasId, src) {
  if (!canvasId || !src) return;
  if (coverSrcInUse(src)) return;
  void store.deleteCanvasImage(canvasId, src, false).catch(() => {});
}

/* 把旧的封面（key + 原图）一起换掉。调用前 item 上的字段应该已经指向新的，
   这样引用检查不会把自己数进去。 */
function dropOldCover(canvasId, oldKey, oldSrc, newKey, newSrc) {
  if (oldKey && oldKey !== newKey) dropCover(canvasId, oldKey);
  if (oldSrc && oldSrc !== newSrc) dropCoverSrc(canvasId, oldSrc);
}


export function stripExt(name) {
  const text = String(name || "");
  const at = text.lastIndexOf(".");
  return at > 0 ? text.slice(0, at) : text;
}

function hashText(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/* 文件名里能挖出来的书名和作者。下载站那套命名花样不少，按可靠程度依次剥：
 *   《书名》作者            → 书名在书名号里，外面剩下的算作者
 *   …… 作者：某某          → 明说了作者
 *   ……(美)某某             → 括号里一两个字多半是国别，后面是作者
 *   ……（校对版全本）       → 纯版本说明，扔掉
 *   001.书名               → 序号前缀，扔掉
 * 都剥不出来就整串当书名，宁可朴素也不要瞎猜。
 */
const NATIONS = new Set(["美", "英", "日", "法", "德", "俄", "加", "澳", "韩", "印", "意", "西", "港", "台", "苏", "瑞士", "瑞典", "加拿大", "美国", "英国", "日本", "德国", "法国", "波兰", "奥地利"]);

function parseName(name) {
  let rest = String(name || "").trim();
  let author = "";

  const byTag = rest.match(/[（(]?作者[：:]\s*([^（()）\s]{1,24})[)）]?\s*$/);
  if (byTag) {
    author = byTag[1].trim();
    rest = rest.slice(0, byTag.index).trim();
  }

  const inBookMark = rest.match(/^《(.+?)》/);
  if (inBookMark) {
    if (!author) {
      const after = rest
        .slice(inBookMark.index + inBookMark[0].length)
        .replace(/[（(][^（()）]*[)）]/g, " ")
        .trim();
      if (after) author = after.split(/\s+/)[0];
    }
    rest = inBookMark[1].trim();
  }

  const nation = rest.match(/[（(]([^（()）]{1,3})[)）]\s*([^（()）]{1,24})$/);
  /* 括号里只有真的国别/地区才算作者前缀；（数学）2000年第2期 这种是期刊期号，不能当作者 */
  if (!author && nation && NATIONS.has(nation[1])) {
    author = nation[2].trim();
    rest = rest.slice(0, nation.index).trim();
  }

  let title = rest
    .replace(/[（(][^（()）]*[)）]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\d{1,4}[.、,，]\s*/, "")
    .trim();
  if (!title) title = String(name || "").trim();
  return { title, author: author.trim() };
}

/* 书名和作者：用户手填的 > 从文件里解析出来的 > 文件名里的规则 */
export function coverLabels(item) {
  const fromName = parseName(stripExt(item?.name));
  const title = String(item?.title || "").trim() || String(item?.metaTitle || "").trim() || fromName.title || "未命名";
  const author = String(item?.author || "").trim() || String(item?.metaAuthor || "").trim() || fromName.author || "";
  return { title, author: author.trim() };
}

/* 卡片副标题：文件大小和后缀放最前面，用户一眼能认出类型；
   作者 / PDF 页数跟在后面，空间不够时先截这些附加信息。 */
export function coverSub(item) {
  const { author } = coverLabels(item);
  const size = formatSize(item?.size);
  const ext = String(item?.ext || "").trim().toUpperCase() || mediaExt(item);
  const file = `${size}${ext ? ` · ${ext}` : ""}`;
  if (author) return `${file} · ${author}`;
  if (String(item?.ext || "").toLowerCase() === "pdf" && Number(item?.pageCount) > 0) {
    return `${file} · ${item.pageCount} 页`;
  }
  return file;
}

function isPdf(item) {
  return String(item?.ext || "").toLowerCase() === "pdf";
}

/* 当前认的预制封面 id：自定义封面 / 别的类别里不存在的 id 一律当默认 "" */
function presetIdOf(item) {
  if (!item || item.coverCustom) return "";
  const type = coverType(item);
  const raw = String(item.coverPreset || "");
  return raw && isPresetId(type.kind, raw) ? raw : "";
}

/* 封面用的图形规格：类别、图标、类型标签（默认设计 / 预制封面 / 缩略图共用） */
export function coverSpecOf(item) {
  const type = coverType(item);
  const ext = String(item?.ext || mediaExt(item) || "").toLowerCase();
  return { kind: type.kind, motif: motifFor(type.kind, ext), label: type.theme.label, ext: type.ext };
}

/* 新封面设计用的 g8 key（不带 t 前缀）：卡片底部显示 DOM 书名/副标题，图里不再画字。
   g6 → g7：角标装饰重画；g7 → g8：frame 护角改由卡片的 SVG 层按圆角实时画，
   位图不再带装饰线，旧图按新 key 自动重绘并回收 */
function generatedKey(item, type, presetId) {
  const { title, author } = coverLabels(item);
  return `g8${hashText(`${item.id}|${type.kind}|${type.ext}|${title}|${author}|${item.size || 0}|${presetId || ""}`)}.webp`;
}

/* 这张块"现在应该"是哪张封面。文件名里带书名、作者、大小：
   改了书名、换了文件，key 就对不上，重建卡片时会重画一张。
   EPUB 的封面由后端解包命名（书里的图，跟书名无关），这里给空串表示"不作为期望值"。 */
function expectKey(item) {
  if (!item) return "";
  /* 文件名只允许 ASCII：块 id 里可能有中文（导入时按书名生成的），
     直接拼进文件名会被后端的白名单挡掉，封面就永远画不出来。
     这里统一把 id 也折进 hash，key 就成了一串安全的十六进制。 */
  const type = coverType(item);
  const presetId = presetIdOf(item);
  /* 公众号推文卡改用订阅号信息流风（t7 前缀，旧深蓝封面自动重画）；
     头条文章是报刊头版风（t6 前缀），两者前缀不同、视觉也不同。 */
  if (type.kind === "wxarticle") {
    const { title, author } = coverLabels(item);
    return `t7${hashText(`${item.id}|${type.ext}|${title}|${author}|${item.size || 0}`)}.webp`;
  }
  if (type.kind === "toutiao") {
    const { title, author } = coverLabels(item);
    return `t6${hashText(`${item.id}|${type.ext}|${title}|${author}|${item.size || 0}`)}.webp`;
  }
  /* EPUB 默认封面从书里解包（key 由后端起名），选了预制封面才走自制图 */
  if (item.type === "ebook") {
    if (!presetId) return "";
    return generatedKey(item, type, presetId);
  }
  /* PDF 默认封面是首页渲染（p5）；选了预制封面改走自制图 */
  if (isPdf(item) && !presetId) return `p5${hashText(`${item.id}|${item.size || 0}`)}.webp`;
  /* 旧版 t5 / g6 / g7 前缀退场：统一换成 g8 新设计（含预设 id），旧图自动重绘并回收 */
  return generatedKey(item, type, presetId);
}

async function urlOf(canvasId, key) {
  if (!canvasId || !key) return null;
  const cacheKey = `${canvasId}|${key}`;
  if (urlCache.has(cacheKey)) return urlCache.get(cacheKey);
  try {
    const url = await store.coverPath(canvasId, key);
    urlCache.set(cacheKey, url);
    return url;
  } catch {
    /* 文件被清掉了（换了画布目录、手工删了 covers/）：当作没有，重画一张 */
    return null;
  }
}

/* 把任意尺寸的画布裁/缩成缩略图。cover 是裁掉多余部分（书封、PDF 首页），
   contain 是整页塞进去留白（PDF 首页用这档，页边距才不会被裁掉） */
function shrink(source, mode = "cover") {
  const out = document.createElement("canvas");
  out.width = THUMB_W;
  out.height = THUMB_H;
  const g = out.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, THUMB_W, THUMB_H);
  const sw = source.width || 1;
  const sh = source.height || 1;
  const scale = mode === "cover" ? Math.max(THUMB_W / sw, THUMB_H / sh) : Math.min(THUMB_W / sw, THUMB_H / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  g.drawImage(source, (THUMB_W - dw) / 2, (THUMB_H - dh) / 2, dw, dh);
  return out.toDataURL("image/webp", 0.86);
}

const COVER_THEMES = {
  wxarticle: {
    top: "#25677c",
    bottom: "#0c2935",
    accent: "#a7e7f5",
    label: "公众号文章",
  },
  toutiao: {
    top: "#f8f4ea",
    bottom: "#ece5d6",
    accent: "#e8632c",
    label: "头条文章",
  },
  pdf: {
    top: "#8f302d",
    bottom: "#3a1215",
    accent: "#ffd6c5",
    label: "PDF 文档",
  },
  document: {
    top: "#3559b8",
    bottom: "#182b60",
    accent: "#ffe08a",
    label: "Word 文档",
  },
  spreadsheet: {
    top: "#0f6c52",
    bottom: "#09362b",
    accent: "#a8f0ca",
    label: "Excel 表格",
  },
  presentation: {
    top: "#a64b24",
    bottom: "#481912",
    accent: "#ffd28a",
    label: "PPT 演示",
  },
  text: {
    top: "#25677c",
    bottom: "#0c2935",
    accent: "#a7e7f5",
    label: "文本文件",
  },
  code: {
    top: "#203b4b",
    bottom: "#091821",
    accent: "#7ff0c1",
    label: "源代码",
  },
  archive: {
    top: "#8b6318",
    bottom: "#392704",
    accent: "#ffd66b",
    label: "压缩包",
  },
  application: {
    top: "#505663",
    bottom: "#151a21",
    accent: "#bdc8da",
    label: "应用程序",
  },
  font: {
    top: "#6949a8",
    bottom: "#281a4d",
    accent: "#ddc7ff",
    label: "字体文件",
  },
  ebook: {
    top: "#11766f",
    bottom: "#0a3739",
    accent: "#aaf2e4",
    label: "电子书",
  },
  database: {
    top: "#70502f",
    bottom: "#2b1c0d",
    accent: "#edc590",
    label: "数据库",
  },
  design: {
    top: "#a53678",
    bottom: "#41142f",
    accent: "#ffc1db",
    label: "设计文件",
  },
  media: {
    top: "#3969a9",
    bottom: "#12284d",
    accent: "#bcd9ff",
    label: "媒体文件",
  },
  generic: {
    top: "#596370",
    bottom: "#202731",
    accent: "#d8e0ea",
    label: "文件",
  },
};

const COVER_TYPES = new Map(
  Object.entries({
    wxarticle: ["wxarticle"],
    toutiao: ["ttarticle"],
    document: ["doc", "docx", "docm", "dot", "dotx", "rtf", "odt", "pages", "wps"],
    spreadsheet: ["xls", "xlsx", "csv", "tsv", "ods", "numbers"],
    presentation: ["ppt", "pptx", "odp", "key"],
    text: ["txt", "text", "log", "md", "markdown"],
    code: [
      "json", "jsonl", "xml", "yaml", "yml", "toml", "ini",
      "js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "svelte", "py", "java",
      "kt", "rs", "go", "c", "h", "cc", "cpp", "hpp", "cs", "php", "rb",
      "swift", "sh", "bash", "ps1", "sql", "html", "htm", "css", "scss",
      "less", "lua", "r", "dart",
    ],
    archive: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst"],
    application: ["exe", "msi", "msix", "appx", "apk", "app", "dmg", "pkg", "deb", "rpm"],
    font: ["ttf", "otf", "woff", "woff2", "ttc"],
    ebook: ["epub", "mobi", "azw", "azw3", "fb2", "djvu", "cbz", "cbr"],
    database: ["db", "sqlite", "sqlite3", "mdb", "accdb"],
    design: ["psd", "ai", "sketch", "fig", "xd", "indd", "afdesign"],
    media: [
      "mp3", "wav", "flac", "aac", "ogg", "m4a", "wma", "mp4", "mkv", "avi",
      "mov", "wmv", "flv", "webm", "m4v",
    ],
  }).flatMap(([kind, exts]) => exts.map((ext) => [ext, kind])),
);

function coverType(item) {
  const ext = String(item?.ext || "").trim().toLowerCase() || mediaExt(item).toLowerCase();
  if (ext === "pdf") return { kind: "pdf", ext: "PDF", theme: COVER_THEMES.pdf };
  const kind = COVER_TYPES.get(ext) || "generic";
  return {
    kind,
    ext: ext ? ext.toUpperCase() : "FILE",
    theme: COVER_THEMES[kind] || COVER_THEMES.generic,
  };
}

function roundRectPath(g, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + radius, y);
  g.arcTo(x + w, y, x + w, y + h, radius);
  g.arcTo(x + w, y + h, x, y + h, radius);
  g.arcTo(x, y + h, x, y, radius);
  g.arcTo(x, y, x + w, y, radius);
  g.closePath();
}

function fillRoundRect(g, x, y, w, h, r, color) {
  g.fillStyle = color;
  roundRectPath(g, x, y, w, h, r);
  g.fill();
}

function strokeRoundRect(g, x, y, w, h, r, color, width = 2) {
  g.strokeStyle = color;
  g.lineWidth = width;
  roundRectPath(g, x, y, w, h, r);
  g.stroke();
}

function drawPage(g, theme, x = 124, y = 92, w = 152, h = 208) {
  fillRoundRect(g, x, y, w, h, 8, "rgba(255,255,255,0.11)");
  strokeRoundRect(g, x, y, w, h, 8, "rgba(255,255,255,0.26)", 2);
  g.beginPath();
  g.moveTo(x + w - 42, y);
  g.lineTo(x + w, y + 42);
  g.lineTo(x + w - 42, y + 42);
  g.closePath();
  g.fillStyle = theme.accent;
  g.globalAlpha = 0.75;
  g.fill();
  g.globalAlpha = 1;
}

function drawCoverMotif(g, { kind, ext, theme }) {
  const accent = theme.accent;
  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";

  if (kind === "spreadsheet") {
    drawPage(g, theme);
    const x = 149;
    const y = 126;
    const w = 102;
    const h = 120;
    g.fillStyle = "rgba(255,255,255,0.08)";
    g.fillRect(x, y, w, h);
    g.strokeStyle = "rgba(255,255,255,0.32)";
    g.lineWidth = 1.5;
    for (let col = 0; col <= 4; col += 1) {
      const px = x + (w / 4) * col;
      g.beginPath();
      g.moveTo(px, y);
      g.lineTo(px, y + h);
      g.stroke();
    }
    for (let row = 0; row <= 5; row += 1) {
      const py = y + (h / 5) * row;
      g.beginPath();
      g.moveTo(x, py);
      g.lineTo(x + w, py);
      g.stroke();
    }
    g.fillStyle = accent;
    g.globalAlpha = 0.72;
    g.fillRect(x + 2, y + 2, w / 4 - 4, h / 5 - 4);
    g.fillRect(x + w / 2 + 2, y + (h / 5) * 2 + 2, w / 4 - 4, h / 5 - 4);
    g.globalAlpha = 1;
  } else if (kind === "presentation") {
    fillRoundRect(g, 112, 108, 188, 116, 9, "rgba(255,255,255,0.09)");
    strokeRoundRect(g, 112, 108, 188, 116, 9, "rgba(255,255,255,0.22)");
    fillRoundRect(g, 128, 94, 168, 108, 8, "rgba(255,255,255,0.13)");
    strokeRoundRect(g, 128, 94, 168, 108, 8, "rgba(255,255,255,0.34)");
    g.fillStyle = accent;
    g.fillRect(148, 117, 74, 10);
    g.fillStyle = "rgba(255,255,255,0.42)";
    g.fillRect(148, 141, 116, 5);
    g.fillRect(148, 154, 91, 5);
    g.beginPath();
    g.moveTo(198, 228);
    g.lineTo(186, 250);
    g.lineTo(210, 250);
    g.closePath();
    g.fillStyle = "rgba(255,255,255,0.28)";
    g.fill();
  } else if (kind === "archive") {
    fillRoundRect(g, 142, 117, 126, 150, 12, "rgba(255,255,255,0.12)");
    strokeRoundRect(g, 142, 117, 126, 150, 12, "rgba(255,255,255,0.32)");
    g.fillStyle = "rgba(255,255,255,0.24)";
    g.fillRect(189, 117, 32, 150);
    g.strokeStyle = accent;
    g.lineWidth = 3;
    for (let y = 128; y <= 246; y += 18) {
      g.beginPath();
      g.moveTo(197, y);
      g.lineTo(213, y);
      g.stroke();
    }
    g.fillStyle = accent;
    g.fillRect(193, 194, 24, 18);
    g.strokeStyle = accent;
    g.lineWidth = 4;
    g.beginPath();
    g.arc(205, 194, 9, Math.PI, Math.PI * 2);
    g.stroke();
  } else if (kind === "code") {
    fillRoundRect(g, 109, 102, 182, 176, 12, "rgba(3,10,14,0.5)");
    strokeRoundRect(g, 109, 102, 182, 176, 12, "rgba(255,255,255,0.2)");
    g.fillStyle = "rgba(255,255,255,0.16)";
    g.fillRect(109, 102, 182, 30);
    ["#ff8f83", "#ffd36f", "#7fe0a5"].forEach((color, index) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(128 + index * 17, 117, 4, 0, Math.PI * 2);
      g.fill();
    });
    const rows = [
      [0.26, 0.52, 0.34],
      [0.18, 0.4, 0.56],
      [0.3, 0.7],
      [0.16, 0.32, 0.44],
    ];
    rows.forEach((parts, row) => {
      let x = 132;
      const y = 153 + row * 27;
      parts.forEach((part, index) => {
        g.fillStyle = index === parts.length - 1 ? accent : "rgba(255,255,255,0.36)";
        g.fillRect(x, y, 118 * part, 5);
        x += 118 * part + 10;
      });
    });
  } else if (kind === "font") {
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = '600 100px Georgia, "Times New Roman", serif';
    g.fillStyle = "rgba(255,255,255,0.94)";
    g.fillText("Aa", 200, 190);
    g.strokeStyle = "rgba(255,255,255,0.24)";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(122, 258);
    g.lineTo(278, 258);
    g.stroke();
    g.fillStyle = accent;
    g.fillRect(122, 252, 48, 4);
  } else if (kind === "application") {
    fillRoundRect(g, 112, 111, 176, 142, 10, "rgba(4,8,13,0.48)");
    strokeRoundRect(g, 112, 111, 176, 142, 10, "rgba(255,255,255,0.24)");
    g.fillStyle = "rgba(255,255,255,0.14)";
    g.fillRect(112, 111, 176, 28);
    g.font = "600 34px Consolas, monospace";
    g.fillStyle = accent;
    g.textBaseline = "top";
    g.fillText(">_", 137, 157);
    g.font = "500 15px Consolas, monospace";
    g.fillStyle = "rgba(255,255,255,0.44)";
    g.fillText("READY", 137, 208);
  } else if (kind === "ebook") {
    g.beginPath();
    g.moveTo(112, 122);
    g.quadraticCurveTo(164, 108, 198, 132);
    g.lineTo(198, 268);
    g.quadraticCurveTo(160, 244, 112, 256);
    g.closePath();
    g.fillStyle = "rgba(255,255,255,0.13)";
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.34)";
    g.lineWidth = 2;
    g.stroke();
    g.beginPath();
    g.moveTo(288, 122);
    g.quadraticCurveTo(236, 108, 202, 132);
    g.lineTo(202, 268);
    g.quadraticCurveTo(240, 244, 288, 256);
    g.closePath();
    g.fillStyle = "rgba(255,255,255,0.09)";
    g.fill();
    g.stroke();
    g.strokeStyle = accent;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(200, 132);
    g.lineTo(200, 264);
    g.stroke();
  } else if (kind === "database") {
    g.fillStyle = "rgba(255,255,255,0.13)";
    g.beginPath();
    g.ellipse(200, 128, 72, 24, 0, 0, Math.PI * 2);
    g.fill();
    g.fillRect(128, 128, 144, 112);
    g.beginPath();
    g.ellipse(200, 240, 72, 24, 0, 0, Math.PI);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.34)";
    g.lineWidth = 2;
    for (const y of [128, 168, 208, 240]) {
      g.beginPath();
      g.ellipse(200, y, 72, 24, 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = accent;
    g.beginPath();
    g.arc(200, 128, 7, 0, Math.PI * 2);
    g.fill();
  } else if (kind === "design") {
    fillRoundRect(g, 107, 104, 186, 170, 10, "rgba(255,255,255,0.08)");
    strokeRoundRect(g, 107, 104, 186, 170, 10, "rgba(255,255,255,0.3)");
    g.fillStyle = accent;
    g.beginPath();
    g.moveTo(150, 220);
    g.lineTo(200, 126);
    g.lineTo(250, 220);
    g.closePath();
    g.fill();
    g.globalAlpha = 0.4;
    g.fillStyle = "#ffffff";
    g.beginPath();
    g.arc(248, 142, 18, 0, Math.PI * 2);
    g.fill();
    g.fillRect(132, 232, 136, 12);
    g.globalAlpha = 1;
  } else if (kind === "media") {
    fillRoundRect(g, 112, 110, 176, 142, 12, "rgba(255,255,255,0.1)");
    strokeRoundRect(g, 112, 110, 176, 142, 12, "rgba(255,255,255,0.3)");
    g.fillStyle = accent;
    g.beginPath();
    g.moveTo(183, 145);
    g.lineTo(183, 219);
    g.lineTo(240, 182);
    g.closePath();
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.44)";
    g.lineWidth = 3;
    for (let i = 0; i < 5; i += 1) {
      const x = 136 + i * 28;
      const height = 12 + (i % 2) * 14;
      g.beginPath();
      g.moveTo(x, 270);
      g.lineTo(x, 270 - height);
      g.stroke();
    }
  } else if (kind === "pdf") {
    drawPage(g, theme);
    fillRoundRect(g, 158, 160, 84, 42, 6, "rgba(0,0,0,0.22)");
    g.font = '700 25px "Microsoft YaHei", system-ui, sans-serif';
    g.fillStyle = accent;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("PDF", 200, 181);
    g.textAlign = "start";
  } else if (kind === "wxarticle" || kind === "toutiao") {
    /* 公众号/头条文章：「推文卡片」——顶部配图 + 标题 + 正文 + 账号圆点，
       还原读者点开一篇文章看到的那一屏。头条用红色主题、强调色圆点。 */
    fillRoundRect(g, 100, 94, 200, 204, 14, "rgba(255,255,255,0.07)");
    strokeRoundRect(g, 100, 94, 200, 204, 14, "rgba(167,231,245,0.34)", 2);
    /* 配图区 */
    fillRoundRect(g, 113, 107, 174, 88, 8, "rgba(255,255,255,0.13)");
    /* 配图图标：山峰 + 太阳 */
    g.strokeStyle = accent;
    g.globalAlpha = 0.85;
    g.lineWidth = 3.5;
    g.beginPath();
    g.moveTo(126, 178);
    g.lineTo(158, 140);
    g.lineTo(184, 170);
    g.lineTo(204, 148);
    g.lineTo(258, 178);
    g.stroke();
    g.globalAlpha = 1;
    g.beginPath();
    g.arc(244, 132, 9, 0, Math.PI * 2);
    g.fillStyle = "rgba(167,231,245,0.85)";
    g.fill();
    /* 标题两行 */
    fillRoundRect(g, 113, 210, 150, 10, 5, accent);
    fillRoundRect(g, 113, 230, 172, 8, 4, "rgba(255,255,255,0.46)");
    /* 账号行：微信绿圆点（头条用主题强调色）+ 账号名 */
    g.beginPath();
    g.arc(120, 262, 6, 0, Math.PI * 2);
    g.fillStyle = kind === "toutiao" ? accent : "#07c160";
    g.fill();
    fillRoundRect(g, 134, 258, 96, 7, 3.5, "rgba(255,255,255,0.34)");
    fillRoundRect(g, 113, 280, 140, 6, 3, "rgba(255,255,255,0.22)");
  } else {
    drawPage(g, theme);
    const lines = kind === "text" ? [150, 232, 188, 252, 210] : [150, 246, 173, 270, 196];
    g.fillStyle = accent;
    g.globalAlpha = 0.72;
    lines.forEach((width, index) => {
      g.fillRect(151, 142 + index * 24, width, 6);
    });
    g.globalAlpha = 1;
    if (kind === "document") {
      g.strokeStyle = "rgba(255,255,255,0.42)";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(151, 246);
      g.lineTo(257, 246);
      g.stroke();
    }
  }
  g.restore();
}

/* 新版文件默认封面 / 预制封面：渐变底 + 装饰 + 大图标 + 左上类型标签（见 cover-presets.js）。
   书名与副标题由卡片 DOM 叠在底部（新版 key 是 g8 前缀，不会被当成旧"生成型封面"藏掉字）。
   frame 护角不在位图里画，由卡片的 SVG 覆盖层（cover-brackets.js）按面板圆角实时画。 */
function paintTextCover(item) {
  const type = coverType(item);
  if (type.kind === "wxarticle") return paintWxArticleCover(item);
  if (type.kind === "toutiao") return paintTtArticleCover(item);
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const g = canvas.getContext("2d");
  drawPresetArt(g, THUMB_W, THUMB_H, coverSpecOf(item), presetIdOf(item), { tag: true, lift: 0.055 });
  return canvas.toDataURL("image/webp", 0.88);
}

/* 公众号文章封面：订阅号信息流卡片风——薄荷绿渐变 + 微信绿对话气泡标识 +
   深墨绿大标题 + 底部「账号 / 关注」条。和头条的报刊头版风（黑+米白+橙）明显区分，
   整体绿色系但柔和不刺眼。书名画在封面里，底部书名列由卡片 DOM 叠（t7 前缀）。 */
function paintWxArticleCover(item) {
  const { title } = coverLabels(item);
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const g = canvas.getContext("2d");
  const fontFamily = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  const GREEN = "#07c160";
  const GREEN_DK = "#06a354";
  const INK = "#182a21";
  const padX = 36;
  const maxWidth = THUMB_W - padX * 2;

  /* 薄荷绿 → 白 → 淡雾绿的柔和渐变底 + 极淡斜纹质感 */
  const bg = g.createLinearGradient(0, 0, THUMB_W * 0.4, THUMB_H);
  bg.addColorStop(0, "#f4fbf6");
  bg.addColorStop(0.5, "#ffffff");
  bg.addColorStop(1, "#eaf5ee");
  g.fillStyle = bg;
  g.fillRect(0, 0, THUMB_W, THUMB_H);
  g.save();
  g.globalAlpha = 0.025;
  g.strokeStyle = "#0a7a45";
  g.lineWidth = 1;
  for (let x = -THUMB_H; x < THUMB_W + THUMB_H; x += 30) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + THUMB_H, THUMB_H);
    g.stroke();
  }
  g.restore();

  /* 账号标识行：微信绿圆角方块 + 白色对话气泡，右「公众号文章」，最右 WXARTICLE 胶囊 */
  fillRoundRect(g, padX, 34, 52, 52, 15, GREEN);
  g.fillStyle = "#ffffff";
  /* 气泡一（大） */
  roundRectPath(g, padX + 11, 45, 30, 22, 7);
  g.fill();
  g.beginPath();
  g.moveTo(padX + 18, 66);
  g.lineTo(padX + 18, 73);
  g.lineTo(padX + 27, 66);
  g.closePath();
  g.fill();
  /* 气泡二（小，叠在右上）带两个绿点 */
  fillRoundRect(g, padX + 27, 40, 20, 15, 6, GREEN_DK);
  g.fillStyle = GREEN_DK;
  g.beginPath(); g.arc(padX + 33, 47.5, 1.6, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(padX + 39, 47.5, 1.6, 0, Math.PI * 2); g.fill();

  g.font = `700 26px ${fontFamily}`;
  g.fillStyle = INK;
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.fillText("公众号文章", padX + 66, 60);
  g.font = `600 12px ${fontFamily}`;
  const badge = "WXARTICLE";
  const bw = g.measureText(badge).width + 24;
  fillRoundRect(g, THUMB_W - padX - bw, 43, bw, 30, 15, "rgba(7,193,96,0.08)");
  strokeRoundRect(g, THUMB_W - padX - bw, 43, bw, 30, 15, "rgba(7,193,96,0.34)", 1.5);
  g.fillStyle = GREEN_DK;
  g.textAlign = "center";
  g.fillText(badge, THUMB_W - padX - bw / 2, 59);
  g.textAlign = "left";

  /* 标识行下的微信绿细条 */
  g.fillStyle = GREEN;
  g.fillRect(0, 104, THUMB_W, 5);

  /* 大标题：按字数选字号 + 逐字断行（中文无词边界），深墨绿 */
  const size = title.length <= 6 ? 44 : title.length <= 10 ? 38 : title.length <= 16 ? 30 : 24;
  g.font = `700 ${size}px ${fontFamily}`;
  g.fillStyle = INK;
  g.textBaseline = "top";
  const lines = [];
  let line = "";
  for (const ch of title) {
    if (g.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) lines.push(line);
  const maxLines = 4;
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    let last = shown[maxLines - 1];
    while (last && g.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    shown[maxLines - 1] = `${last}…`;
  }
  const lineHeight = Math.round(size * 1.36);
  let y = 140;
  for (const text of shown) {
    g.fillText(text, padX, y);
    y += lineHeight;
  }

  /* 标题下：绿色短线 + 两条导语占位条 */
  fillRoundRect(g, padX, y + 6, 52, 6, 3, GREEN);
  const lead1 = y + 34;
  fillRoundRect(g, padX, lead1, 328, 8, 4, "#cfe7d7");
  fillRoundRect(g, padX, lead1 + 18, 252, 8, 4, "#e1f0e6");

  /* 底部「账号 / 关注」条：浅绿圆角卡片 + 圆形头像占位 + 账号名/简介占位 + 关注按钮 */
  const cardY = Math.max(322, Math.min(392, lead1 + 18 + 8 + 52));
  const cardH = 528 - cardY;
  fillRoundRect(g, padX, cardY, 328, cardH, 14, "#f2faf4");
  strokeRoundRect(g, padX, cardY, 328, cardH, 14, "rgba(7,193,96,0.22)", 1.5);
  const cy = cardY + cardH / 2;
  /* 头像圆 */
  g.save();
  g.beginPath();
  g.arc(padX + 50, cy, 26, 0, Math.PI * 2);
  g.clip();
  const av = g.createLinearGradient(padX + 24, cy - 26, padX + 76, cy + 26);
  av.addColorStop(0, "#5fe09a");
  av.addColorStop(1, GREEN);
  g.fillStyle = av;
  g.fillRect(padX + 24, cy - 26, 52, 52);
  g.fillStyle = "#ffffff";
  roundRectPath(g, padX + 38, cy - 9, 24, 17, 5);
  g.fill();
  g.restore();
  /* 账号名 / 简介占位 */
  fillRoundRect(g, padX + 90, cy - 14, 132, 11, 5, "#bfe2cc");
  fillRoundRect(g, padX + 90, cy + 6, 96, 9, 4.5, "#dcefe2");
  /* 关注按钮 */
  const followW = 62;
  fillRoundRect(g, THUMB_W - padX - 12 - followW, cy - 16, followW, 32, 16, GREEN);
  g.font = `700 15px ${fontFamily}`;
  g.fillStyle = "#ffffff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("关注", THUMB_W - padX - 12 - followW / 2, cy + 1);
  g.textAlign = "left";

  /* 这里不画作者：卡片底部已经有书名和作者那一栏了，封面上再写一遍就是同一句出现两次。 */
  return canvas.toDataURL("image/webp", 0.9);
}

/* 头条文章封面：报刊头版风——墨色报头 + 米白纸面 + 橙色点缀（不再用红色）。
   书名直接排在报头下面当大标题，下方是导语占位条与一张配图占位，底部书名列由卡片 DOM 叠。 */
function paintTtArticleCover(item) {
  const { title } = coverLabels(item);
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const g = canvas.getContext("2d");
  const fontFamily = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  const INK = "#15181d";
  const ACCENT = "#e8632c";
  const padX = 36;
  const maxWidth = THUMB_W - padX * 2;

  /* 米白纸面底 + 很淡的纸纹 */
  const bg = g.createLinearGradient(0, 0, THUMB_W * 0.55, THUMB_H);
  bg.addColorStop(0, "#fdfbf5");
  bg.addColorStop(0.55, "#f8f4ea");
  bg.addColorStop(1, "#ece5d6");
  g.fillStyle = bg;
  g.fillRect(0, 0, THUMB_W, THUMB_H);
  g.save();
  g.globalAlpha = 0.03;
  g.strokeStyle = "#3a2f22";
  g.lineWidth = 1;
  for (let y = -20; y < THUMB_H; y += 18) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(THUMB_W, y + 30);
    g.stroke();
  }
  g.restore();

  /* 报头：墨色横带 + 底部橙色细条；左「头条文章」、右 TTARTICLE 小胶囊 */
  g.fillStyle = INK;
  g.fillRect(0, 0, THUMB_W, 104);
  g.fillStyle = ACCENT;
  g.fillRect(0, 104, THUMB_W, 6);
  fillRoundRect(g, padX, 40, 6, 28, 3, ACCENT);
  g.font = `700 26px ${fontFamily}`;
  g.fillStyle = "#f7f3e8";
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.fillText("头条文章", padX + 18, 55);
  g.font = `600 13px ${fontFamily}`;
  const badge = "TTARTICLE";
  const bw = g.measureText(badge).width + 26;
  fillRoundRect(g, THUMB_W - padX - bw, 40, bw, 30, 15, "rgba(255,255,255,0.1)");
  strokeRoundRect(g, THUMB_W - padX - bw, 40, bw, 30, 15, "rgba(255,255,255,0.32)", 1.5);
  g.fillStyle = "rgba(255,255,255,0.82)";
  g.textAlign = "center";
  g.fillText(badge, THUMB_W - padX - bw / 2, 56);
  g.textAlign = "left";

  /* 大标题：按字数选字号 + 逐字断行（中文无词边界） */
  const size = title.length <= 6 ? 44 : title.length <= 10 ? 38 : title.length <= 16 ? 30 : 24;
  g.font = `700 ${size}px ${fontFamily}`;
  g.fillStyle = INK;
  g.textBaseline = "top";
  const lines = [];
  let line = "";
  for (const ch of title) {
    if (g.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) lines.push(line);
  const maxLines = 4;
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    let last = shown[maxLines - 1];
    while (last && g.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    shown[maxLines - 1] = `${last}…`;
  }
  const lineHeight = Math.round(size * 1.36);
  let y = 138;
  for (const text of shown) {
    g.fillText(text, padX, y);
    y += lineHeight;
  }

  /* 标题下的橙色短线 + 两条导语占位条 */
  fillRoundRect(g, padX, y + 6, 52, 6, 3, ACCENT);
  const lead1 = y + 34;
  fillRoundRect(g, padX, lead1, 328, 8, 4, "#d6cdbb");
  fillRoundRect(g, padX, lead1 + 18, 252, 8, 4, "#e0d8c8");

  /* 底部配图占位：暖灰卡片 + 墨线山峰 + 橙色太阳（高度随标题行数自适应） */
  const artY = Math.max(320, Math.min(392, lead1 + 18 + 8 + 56));
  const artH = 528 - artY;
  fillRoundRect(g, padX, artY, 328, artH, 14, "#ece4d3");
  strokeRoundRect(g, padX, artY, 328, artH, 14, "rgba(21,24,29,0.12)", 1.5);
  g.save();
  g.beginPath();
  g.rect(padX, artY, 328, artH);
  g.clip();
  const ax = padX;
  const top = artY + 26;
  const base = artY + artH - 30;
  const span = base - top;
  g.strokeStyle = "rgba(21,24,29,0.72)";
  g.lineWidth = 3.5;
  g.lineJoin = "round";
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(ax + 22, base);
  g.lineTo(ax + 104, top + span * 0.22);
  g.lineTo(ax + 172, base - span * 0.18);
  g.lineTo(ax + 226, top + span * 0.4);
  g.lineTo(ax + 306, base);
  g.stroke();
  g.beginPath();
  g.arc(ax + 268, top + Math.min(20, span * 0.22), 11, 0, Math.PI * 2);
  g.fillStyle = ACCENT;
  g.fill();
  g.restore();

  return canvas.toDataURL("image/webp", 0.9);
}

async function buildEbookCover(canvasId, item) {
  const meta = await store.coverEpub(canvasId, item.src, item.linked);
  if (!meta?.key) return null;
  /* 解析出来的书名作者缓存在块上：后面重建卡片、改名回退都不用再解一次书 */
  if (meta.title && !item.metaTitle) item.metaTitle = meta.title;
  if (meta.author && !item.metaAuthor) item.metaAuthor = meta.author;
  const oldKey = item.coverKey;
  item.coverKey = meta.key;
  scheduleItemsSave();
  dropOldCover(canvasId, oldKey, "", meta.key, "");
  return urlOf(canvasId, meta.key);
}

/* 判断渲染出来是不是一张白纸：不少扫描版/排版书的第一页是空白衬页，
   直接拿它当封面就是一片白。缩到 24×24 采样，墨迹少于 2% 视为空白。 */
function looksBlank(canvas) {
  const probe = document.createElement("canvas");
  probe.width = 24;
  probe.height = 24;
  const g = probe.getContext("2d", { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, 24, 24);
  const data = g.getImageData(0, 0, 24, 24).data;
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) {
    /* 透明像素的 r/g/b 全是 0：不跳过的话，一张全透明的空白页会被
       当成"满纸墨迹"，白图就这么混进书架了 */
    if (data[i + 3] < 128) continue;
    if (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235) ink += 1;
  }
  return ink < 24 * 24 * 0.015;
}

/* pdf.js 的 task.finished 对「图片型页面」会提前返回：页面内容是一整张
   XObject 图片时，绘制要等图片解码完才真的落到画布上（实测 finished 那一刻
   0% 像素，1.5 秒后才 100%）。这里盯着有没有像素，等到了再取样，最多 1 秒。 */
async function waitPainted(canvas, timeoutMs = 1000) {
  const probe = document.createElement("canvas");
  probe.width = 32;
  probe.height = 32;
  const g = probe.getContext("2d", { willReadFrequently: true });
  const started = performance.now();
  for (;;) {
    g.clearRect(0, 0, 32, 32);
    g.drawImage(canvas, 0, 0, 32, 32);
    const data = g.getImageData(0, 0, 32, 32).data;
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 16) opaque += 1;
    if (opaque > 32 * 32 * 0.01) return true;
    if (performance.now() - started > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, 90));
  }
}

async function buildPdfCover(canvasId, item) {
  const url = await store.fileUrl(canvasId, item.src, item.linked);
  let page = 1;
  let canvas = null;
  let total = 0;
  /* 最多往前翻 12 页，挑第一张真正有内容的；大多数书第一页就有字，
     不会多花渲染开销。整本前几页都空白就退回文字封面，总比一片白强。 */
  for (; page <= 12; page += 1) {
    const candidate = document.createElement("canvas");
    const slot = {};
    /* 宽度给到 600 再缩：直接按 400 渲出来字会糊，尤其扫描件 */
    const info = await renderPdfPage({ url, page, canvas: candidate, width: 600, slot });
    total = Number(info?.total) || 0;
    /* 等这一页真的画上去再判断，否则图片型页面会被当成空白跳过去 */
    const painted = await waitPainted(candidate);
    if (painted && !looksBlank(candidate)) {
      canvas = candidate;
      break;
    }
    if (total && page >= total) break;
  }
  if (!canvas) throw new Error("前几页都是空白，画一张文字封面");
  if (total > 0 && item.pageCount !== total) {
    item.pageCount = total;
  }
  const key = expectKey(item);
  const data = shrink(canvas, "contain");
  const oldKey = item.coverKey;
  await store.coverPut(canvasId, key, data);
  item.coverKey = key;
  scheduleItemsSave();
  dropOldCover(canvasId, oldKey, "", key, "");
  return urlOf(canvasId, key);
}

async function buildTextCover(canvasId, item) {
  const key = expectKey(item);
  const data = paintTextCover(item);
  const oldKey = item.coverKey;
  await store.coverPut(canvasId, key, data);
  item.coverKey = key;
  scheduleItemsSave();
  dropOldCover(canvasId, oldKey, "", key, "");
  return urlOf(canvasId, key);
}

/* 视频缩略图的封面：没有就请后端用 ffmpeg 从片子里抽一帧，存进 covers/。
 *
 * 为什么不在前端截：视频走 asset 协议，和页面不同源，drawImage 之后
 * canvas 就被污染了，toDataURL 会抛 SecurityError。交给 ffmpeg 反而更省事，
 * 也能处理浏览器解不动的编码。
 *
 * 抽帧是独立进程，几十个视频块一起抽会把机器拖住，所以这里串行排队。
 * 抽不出来（没装 ffmpeg、片子坏了）就返回 null，卡片保持渐变底。 */
let videoCoverQueue = Promise.resolve();

export async function ensureVideoCover(canvasId, item) {
  if (!canvasId || !item) return null;
  /* 用户设过封面，或者点过「移除封面」：都不再自动抽 */
  if (item.coverCustom || item.coverOff) return null;
  /* 选了预制封面（含从自定义切回默认设计）：画预制封面图，别去抽帧 */
  if (presetIdOf(item)) return ensureCover(canvasId, item);
  if (item.coverKey) {
    const cached = await urlOf(canvasId, item.coverKey);
    if (cached) return cached;
  }
  if (!item.src) return null;

  const job = `video|${canvasId}|${item.id}`;
  const running = inflight.get(job);
  if (running) return running;

  /* 真正干活的这一段放到队尾才跑：几十个视频块一起进来时，
     ffmpeg 是一个一个启动的，不会一瞬间开一堆进程 */
  const run = async () => {
    try {
      const key = `video-${item.id}-${Date.now()}.jpg`;
      const oldKey = item.coverKey;
      await store.videoCover(canvasId, item.src, Boolean(item.linked), key);
      item.coverKey = key;
      item.coverAuto = true;
      scheduleItemsSave();
      dropOldCover(canvasId, oldKey, "", key, "");
      return await urlOf(canvasId, key);
    } catch {
      return null;
    } finally {
      inflight.delete(job);
    }
  };

  const task = videoCoverQueue.then(run, run);
  videoCoverQueue = task.catch(() => {});
  inflight.set(job, task);
  return task;
}

/* 取封面地址；没有就现做一张。同一个块同时只会有一路在画，
   卡片重画、滚动反复进出视野都不会叠着生成 */
export async function ensureCover(canvasId, item) {
  if (!canvasId || !item) return null;
  /* 用户自己设过封面：一直用它，规则生成的 key 不再参与比较 */
  if (item.coverCustom && item.coverKey) {
    const custom = await urlOf(canvasId, item.coverKey);
    if (custom) return custom;
  }
  /* 只有"手里的 key 正好是现在该用的那张"才算命中：
     改了书名、作者，或者解析规则升级过，key 就变了，得重画 */
  const want = expectKey(item);
  if (item.coverKey && (!want || item.coverKey === want)) {
    const cached = await urlOf(canvasId, item.coverKey);
    if (cached) return cached;
  }

  const job = `${canvasId}|${item.id}|${item.coverKey || ""}`;
  const running = inflight.get(job);
  if (running) return running;

  const presetId = presetIdOf(item);
  const task = (async () => {
    try {
      /* 选了预制封面：EPUB 原封面 / PDF 首页都不用了，统一画预制封面图 */
      if (item.type === "ebook" && !presetId) return await buildEbookCover(canvasId, item);
      if (isPdf(item) && !presetId) return await buildPdfCover(canvasId, item);
      return await buildTextCover(canvasId, item);
    } catch {
      /* 生成失败不往卡片上写错误：退回文字封面，让人至少认得出是哪本书 */
      try {
        return await buildTextCover(canvasId, item);
      } catch {
        return null;
      }
    } finally {
      inflight.delete(job);
    }
  })();
  inflight.set(job, task);
  return task;
}

/* 只取用户自己设过的封面（文件 / 电子书 / 视频共用）。
   没设过就返回 null —— 视频这类块不该按书名规则硬画一张上去。 */
export async function customCoverUrl(canvasId, item) {
  if (!canvasId || !item?.coverCustom || !item.coverKey) return null;
  try {
    return await urlOf(canvasId, item.coverKey);
  } catch {
    return null;
  }
}

/* 清掉不再被引用的封面文件。只在封面攒够一轮（后端阈值 50 张）时才真扫盘，
   开关画布不会每次都去翻目录 */
export async function pruneCovers(canvasId, items) {
  if (!canvasId) return 0;
  const keep = [];
  for (const item of items || []) {
    if (item?.coverKey) keep.push(item.coverKey);
  }
  try {
    return await store.coverPrune(canvasId, keep);
  } catch {
    return 0;
  }
}

/* 自定义封面：用户挑一张图，先把原图拷进画布 images/，再从这份副本缩出封面。
   covers/ 里存的是缩略图，images/ 里留着原图 —— 导出的 .inspace 整目录打包，
   换台机器打开封面还在，也不依赖当初那张外部文件。 */
export async function applyCustomCover(canvasId, item, path) {
  const oldKey = item.coverKey;
  const oldSrc = item.coverSrc;
  const src = await store.importCanvasImage(canvasId, String(path));
  const key = await store.coverFromImage(canvasId, String(item.id), src);
  item.coverSrc = src;
  item.coverKey = key;
  item.coverCustom = true;
  /* 自定义封面顶掉之前选的预制封面 */
  item.coverPreset = "";
  /* 之前点过"移除封面"的话，这次是用户主动换一张，把那个开关放开 */
  item.coverOff = false;
  scheduleItemsSave();
  /* 一块只留一张：上一张连文件一起收掉 */
  dropOldCover(canvasId, oldKey, oldSrc, key, src);
  return urlOf(canvasId, key);
}

/* 给别的模块用：换封面时把旧的那张文件收掉（video-window 那边设完要回收入口） */
export function dropCoverFile(canvasId, key) {
  dropCover(canvasId, key);
}

/* 恢复默认封面：清掉自定义标记和 key，下次滚动到这块时按规则重画。
   拷进 images/ 的原图不删——它已经是画布自己的素材了，留着还能再用。 */
export function clearCustomCover(item) {
  const canvasId = current?.meta?.id;
  const oldKey = item.coverKey;
  const oldSrc = item.coverSrc;
  item.coverCustom = false;
  item.coverPreset = "";
  item.coverKey = "";
  item.coverSrc = "";
  /* 视频：清掉之后别又立刻自动抽一帧回来，用户点"移除"就是想看干净的渐变底 */
  if (item.type === "video") item.coverOff = true;
  scheduleItemsSave();
  /* 字段已经清空了，这里再回收不会把自己数成"还在用" */
  dropOldCover(canvasId, oldKey, oldSrc, "", "");
}

/* ---------- 预制封面（右键「设置封面」画廊用） ---------- */

/* 换预制封面：presetId 空串 = 默认封面（PDF 回首页、EPUB 回原封面、视频回自动抽帧）。
   清掉自定义与旧 key，下一次卡片重建按新预设重画；旧封面文件当场回收。 */
export function applyPresetCover(canvasId, item, presetId) {
  if (!item) return;
  const type = coverType(item);
  const id = presetId || "";
  const oldKey = item.coverKey;
  const oldSrc = item.coverSrc;
  item.coverPreset = isPresetId(type.kind, id) ? id : "";
  item.coverCustom = false;
  item.coverSrc = "";
  item.coverOff = false;
  item.coverKey = "";
  scheduleItemsSave();
  dropOldCover(canvasId, oldKey, oldSrc, "", "");
}

/* 封面现在是什么：给右键行尾的当前值与画廊选中态用 */
export function coverStateOf(item) {
  if (!item) return { selected: "", name: "默认封面" };
  if (item.coverCustom) return { selected: "custom", name: "自定义" };
  const type = coverType(item);
  const preset = findPreset(type.kind, presetIdOf(item));
  return { selected: preset.id || "", name: preset.name || "默认封面" };
}

/* 右键「设置封面」二级画廊需要的信息：规格 / 预设列表 / 当前选中 */
export function coverGalleryInfo(item) {
  const spec = coverSpecOf(item);
  const state = coverStateOf(item);
  return {
    spec,
    presets: presetsForKind(spec.kind).map((p) => ({ id: p.id, name: p.name })),
    selected: state.selected,
  };
}

/* 画廊里某一格的缩略图：预制封面现画；默认封面优先用卡片现成那张
   （PDF 首页 / 电子书原封面 / 视频抽帧），拿不到再退回同类别默认设计图。 */
export async function coverGalleryThumb(canvasId, item, presetId) {
  if (!item) return null;
  const spec = coverSpecOf(item);
  if (!presetId) {
    if (!item.coverCustom && !presetIdOf(item) && item.coverKey && canvasId) {
      const url = await urlOf(canvasId, item.coverKey);
      if (url) return url;
    }
    return presetArtDataUrl(spec, "", { width: 156, height: 218, tag: false });
  }
  const valid = isPresetId(spec.kind, presetId) ? presetId : "";
  return presetArtDataUrl(spec, valid, { width: 156, height: 218, tag: false });
}

/* 自定义封面格的缩略图：当前用的正好是自定义封面时才有 */
export async function coverGalleryCustomThumb(canvasId, item) {
  if (!canvasId || !item || !item.coverCustom || !item.coverKey) return null;
  try {
    return await urlOf(canvasId, item.coverKey);
  } catch {
    return null;
  }
}

/* 封面色板：卡片底部书名/副标题按封面墨色和底色配字（浅色封面用深字，深色封面用浅字）。
   自定义封面、PDF 首页、EPUB 原封面、视频抽帧返回 null（沿用卡片原先的白字 + 黑渐变）。 */
export function coverArtPalette(item) {
  if (!item || item.coverCustom) return null;
  const type = coverType(item);
  if (type.kind === "wxarticle" || type.kind === "toutiao") return null;
  const presetId = presetIdOf(item);
  if (item.type === "ebook" && !presetId) return null;
  if (isPdf(item) && !presetId) return null;
  if (item.type === "video" && !presetId) return null;
  const preset = findPreset(type.kind, presetId);
  return { ink: preset.colors[2], shade: preset.colors[1], acc: preset.colors[3] };
}

/* 「穿边护角」护角层：只有当前用的是带 frame 装饰的预设封面时才显示。
   默认封面（band/grid/…）、PDF 首页、EPUB 原封面、自定义封面、公众号推文卡都没有。
   护角颜色用预设的强调色（卡片上的 --cover-acc），由 SVG 层按面板圆角实时画。 */
export function coverFrameBracket(item) {
  if (!item || item.coverCustom) return null;
  const type = coverType(item);
  if (type.kind === "wxarticle" || type.kind === "toutiao") return null;
  const presetId = presetIdOf(item);
  if (!presetId) return null;
  const preset = findPreset(type.kind, presetId);
  return preset.decor === "frame" ? { acc: preset.colors[3] } : null;
}
