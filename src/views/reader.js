/* 全屏阅读模式。
 *
 * 把阅读面板的正文节点「搬」进一层覆盖整个窗口的阅读壳，退出时搬回原位。
 * 同一份 DOM、同一块 item 数据，所以字号、章节、页码、滚动进度天然和面板模式共享。
 * 只有两类例外在项目里显式处理：PDF 靠 pageScale 重排，纯文本靠 readFrac 复位。 */

import { showToast } from "./canvas/export.js";
import { createMarkdownEditor, isFileEditable, itemEls, store } from "./canvas.js";
import { confirmDialog } from "./dialog.js";
import { setScrollFraction } from "./canvas-items/scroll-memory.js";
import {
  captureSelection,
  clearPaint,
  closeMarkMenu,
  fillSwatches,
  hitAt,
  locate,
  makeBubble,
  markMenu,
  markSwatch,
  noteColor,
  noteId,
  noteTimeLabel,
  notesOf,
  openMarkMenu,
  paint,
  placeBubble,
  rangeAt,
  renderNoteList,
  textIndex,
} from "./reader-notes.js";
import { renderMarkdown } from "./markdown.js";
import { bindMarkdownCodeBlocks } from "./markdown-code.js";
import { resolveMarkdownImages } from "./markdown-images.js";
import { hydrateMermaidCharts } from "./markdown-charts.js";
import { hydrateMarkdownTables } from "./markdown-tables.js";

/* ---------- 状态 ---------- */
let root = null;
let ui = null;
let active = false;
let host = null;        /* 当前阅读的那块 item */
let hostEl = null;      /* 面板 DOM */
let bodyEl = null;      /* 被搬进来的正文 */
let bodyParent = null;
let bodyNext = null;
let kind = null;        /* text | pdf | docx | ebook */
let pdfActiveSync = null;  /* PDF 滚到哪一页，目录里就高亮哪一条 */
let ctx = null;         /* canvas.js 提供的依赖 */
let textState = null;   /* 纯文本分块加载的运行时状态 */
let tempOpened = false; /* 这次是从封面态临时摊开的，退出要折回去 */
let editing = false;    /* 查看层里是否停在编辑态 */
let tocTimer = 0;       /* 等 PDF 分页就绪的轮询，退出时要收掉 */
let tocPending = false; /* 目录还在异步准备（书解开 / PDF 读完），先按「有目录」对待 */
let sideTabManual = false;     /* 本次阅读中用户是否自己点过页签 */
let sideTabDefaultDone = false;/* 默认页签是否已经定下来 */
let sideManualHidden = false;  /* 用户是否自己收起了侧栏：翻页/重建目录不能把它又展开 */
let noteView = null;    /* 划线/批注的运行时状态：list / painted / index / 正在改哪条 */
let textTools = null;   /* 纯文本查找 / 字数统计运行时状态 */

const TEXT_SIZES = [12, 14, 16, 17, 18, 20, 24, 28, 32, 48];
const MAX_FIND_MATCHES = 500;
const FIND_EDIT_SYNC_LIMIT = 200000;
const EBOOK_SIZES = [12, 14, 16, 17, 18, 20, 22, 24, 28, 32];
const PDF_SCALES = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
/* markdown 整页缩放的档位：60% 到 200%，1 是原始大小 */
const MD_ZOOMS = [0.6, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const MD_ZOOM_MIN = MD_ZOOMS[0];
const MD_ZOOM_MAX = MD_ZOOMS[MD_ZOOMS.length - 1];
/* Markdown 编辑态左右分栏：比例存到块上；拖动时两栏都至少留 220px */
const MD_SPLIT_MIN = 0.2;
const MD_SPLIT_MAX = 0.8;
const MD_SPLIT_MIN_PX = 220;
/* Markdown 源码栏的字号下限：源码是等宽密排，比预览正文看着显小，
   默认给到 17px；用户若已调到更大就尊重更大值。整页缩放仍由 mdZoom 负责。 */
const MD_SOURCE_FONT_MIN = 17;
const READER_THEMES = [
  ["follow", "跟随"],
  ["paper", "纸张"],
  ["sepia", "护眼"],
  ["night", "夜间"],
  ["snow", "雪白"],
  ["gray", "浅灰"],
  ["mint", "薄荷"],
  ["forest", "墨绿"],
  ["dark", "深灰"],
  ["navy", "藏蓝"],
];
/* 阅读默认字体：霞鹜文楷随应用内置（src/fonts/lxgw-wenkai/），离线可用。
   想换默认只改这里，restoreReaderLook / applyReaderStyle 都走它；
   菜单里仍保留「系统」档，用户可以随时切回系统默认。 */
const DEFAULT_READER_FONT = "lxgw";

/* [id, 名称, 字体栈] —— 霞鹜文楷内置；其余靠 Windows/macOS 常见中文字体兜底 */
const READER_FONTS = [
  ["lxgw", "霞鹜文楷", '"Manrope", "LXGW WenKai", "Segoe UI", "Microsoft YaHei", sans-serif'],
  ["system", "系统", ""],
  ["serif", "衬线", 'Georgia, "Songti SC", "SimSun", serif'],
  ["sans", "无衬线", '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif'],
  ["mono", "等宽", '"Cascadia Mono", Consolas, "Courier New", monospace'],
  ["song", "宋体", '"SimSun", "Songti SC", serif'],
  ["hei", "黑体", '"SimHei", "Microsoft YaHei", sans-serif'],
  ["kai", "楷体", '"KaiTi", "STKaiti", "Kaiti SC", serif'],
  ["fangsong", "仿宋", '"FangSong", "STFangsong", serif'],
  ["yahei", "雅黑", '"Microsoft YaHei", "PingFang SC", sans-serif'],
  ["dengxian", "等线", '"DengXian", "Microsoft YaHei", sans-serif'],
];
/* 纸张尺寸菜单：A4 固定幅面 / 铺满全屏。id 与 host.paperMode 对应 */
const READER_PAPER_MODES = [
  ["a4", "A4纸"],
  ["full", "铺满"],
];

/* 取某一档字体的 font-family 值；system 返回空串表示交回默认 */
function fontFamilyOf(id) {
  return (READER_FONTS.find((f) => f[0] === id) || [])[2] || "";
}

/* ---------- 工具 ---------- */
function kindOf(item) {
  if (!item) return null;
  if (item.type === "ebook") return "ebook";
  if (item.type !== "file") return null;
  const ext = String(item.ext || "").toLowerCase();
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (item.text) return "text";
  return null;
}

function bodyOf(el, k) {
  if (!el) return null;
  if (k === "ebook") return el.querySelector(".canvas-ebook-body");
  if (k === "pdf") return el.querySelector(".canvas-file-pdf");
  if (k === "docx") return el.querySelector(".canvas-file-docx");
  return el.querySelector(".canvas-file-preview");
}

/* PDF 的 __agent 挂在 .canvas-file-pdf 上，EPUB 的挂在 .canvas-ebook-card 上。
   正文被搬走后 card 可能留在原面板，所以从正文往上找不到时回原 itemEl 找。 */
function agentOf(k) {
  if (k === "pdf") return bodyEl?.__agent || null;
  if (k === "ebook") {
    let el = hostEl?.querySelector(".canvas-ebook-card");
    if (el?.__agent) return el.__agent;
    if (hostEl?.__agent) return hostEl.__agent;
    return null;
  }
  return null;
}

function scrollOf(el, k) {
  if (!el) return null;
  if (k === "pdf") return el.querySelector(".canvas-file-pdf-stage");
  if (k === "ebook") return el.querySelector(".canvas-ebook-scroll");
  if (k === "docx") return el.querySelector(".canvas-file-docx-body");
  return el; /* 文本类自己就是滚动区 */
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/* 改主题、字体、字号都会让浏览器重新排版，滚动位置有时会被带回顶部。
   这里把改动前的滚动量记下来，改完立刻还原 —— 读到哪儿就该停在哪儿。
   （字号变大后同样是"停在原来的像素位置"，内容会往后挪，但不跳回开头） */
function holdScrollDuring(fn) {
  const sc = kind === "text" ? textState?.scroller : scrollOf(bodyEl, kind);
  if (!sc) {
    fn?.();
    return;
  }
  const top = sc.scrollTop;
  const left = sc.scrollLeft;
  const fix = () => {
    if (!sc.isConnected) return;
    if (Math.abs(sc.scrollTop - top) > 0.5) sc.scrollTop = top;
    if (Math.abs(sc.scrollLeft - left) > 0.5) sc.scrollLeft = left;
  };
  fn?.();
  fix();
  /* 重排可能排在下一帧，再补一次 */
  requestAnimationFrame(fix);
}

function nextFrames(fn, count = 2) {
  let left = count;
  const step = () => {
    left -= 1;
    if (left <= 0) fn();
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- 进度锚点 ---------- */
function captureAnchor() {
  if (!host || !bodyEl) return null;
  const sc = scrollOf(bodyEl, kind);
  if (!sc) return null;
  if (kind === "pdf") {
    const ctl = agentOf("pdf");
    const state = ctl?.state;
    if (state?.ready) return { kind: "pdf", page: state.page, frac: state.frac };
    return { kind: "pdf", page: Math.trunc(host.page) || 1, frac: Number(host.pageFrac) || 0 };
  }
  const key = sc.dataset?.scrollKey || "";
  const span = sc.scrollHeight - sc.clientHeight;
  const frac = span > 4 ? clamp(sc.scrollTop / span, 0, 1) : 0;
  return { kind, key, frac };
}

function applyAnchor(anchor) {
  if (!anchor || !bodyEl) return;
  const sc = scrollOf(bodyEl, kind);
  if (!sc) return;
  const restore = () => {
    if (kind === "pdf") {
      const ctl = agentOf("pdf");
      if (ctl && anchor.page) {
        try { ctl.goto(anchor.page); } catch { /* 还没读完就先放着 */ }
        const span = sc.scrollHeight - sc.clientHeight;
        if (span > 4) sc.scrollTop = clamp(anchor.frac, 0, 1) * span;
      }
      return;
    }
    const span = sc.scrollHeight - sc.clientHeight;
    if (span > 4) {
      sc.scrollTop = clamp(anchor.frac, 0, 1) * span;
      if (ctx?.markScrollSilent) ctx.markScrollSilent(sc);
    }
  };
  /* 搬进来/搬回去都要等新尺寸稳定再按锚点放，否则比例落在旧高度上会偏 */
  nextFrames(restore, 3);
}

/* 电子书阅读态的章内进度。正文被搬进全屏层后脱离了画布 world，
   scroll-memory 挂在那儿听不到这里的滚动，所以像文本/PDF 那样在这儿自己记一份。
   key 用「ebook:<章号>」，和面板态 scroll-memory 的口径一致，翻章各记各的。 */
function ebookRecordProgress(scroll) {
  if (kind !== "ebook" || !host || !scroll) return;
  const chapter = Number(agentOf("ebook")?.state?.chapter ?? host.chapter) || 0;
  const span = scroll.scrollHeight - scroll.clientHeight;
  const y = span > 4 ? clamp(scroll.scrollTop / span, 0, 1) : 0;
  if (y <= 0.001) return; /* 回到顶上就不用记，免得下次跳回开头 */
  const key = `ebook:${chapter}`;
  const scrolls = { ...(host.scrolls || {}) };
  const prev = scrolls[key];
  if (prev && Math.abs((prev.y || 0) - y) < 0.001) return;
  scrolls[key] = { x: 0, y };
  host.scrolls = scrolls;
  ctx?.scheduleItemsSave?.();
}

/* ---------- 纯文本分块阅读 ----------
   面板里的 .canvas-file-preview 只截了前 512KB，全屏另起一个滚动容器按字节段取，
   左右各留一段缓冲；滚到接近尾部自动取下一块。进度按全局字节偏移记在 item.readFrac。 */
const TEXT_CHUNK = 128 * 1024;

function textNewState(item) {
  return {
    item,
    size: Number(item.size) || 0,
    offset: 0,
    done: false,
    loading: false,
    generating: 0,
    parts: [],       /* 每块 { text, from, to }，from/to 是全文字节位置 */
    startByte: 0,
    bytes: 0,        /* 已加载的尾部字节位置 */
    scroller: null,
  };
}

async function textLoadChunk(st, from) {
  if (!ctx?.readFileChunk || !ctx?.canvasIdOf || st.loading || st.done) return;
  const canvasId = ctx.canvasIdOf();
  if (!canvasId || !st.item.src) return;
  st.loading = true;
  const gen = st.generating;
  try {
    const r = await ctx.readFileChunk(canvasId, st.item.src, st.item.linked, from, TEXT_CHUNK);
    if (gen !== st.generating || !st.scroller) return;
    /* from 必须是「这一块真正从哪读的」，不能拿 st.offset 顶：从头进来时它是 0，
       但从中间某段恢复时 from 已经跳过一大截，记错会让进度永远算回开头 */
    st.parts.push({ text: r.text || "", from, to: r.offset });
    st.offset = r.offset;
    st.bytes = r.offset;
    st.done = Boolean(r.done);
    if (r.size) st.size = r.size;
    textRender(st);
  } catch {
    if (gen === st.generating) showToast("读这段正文时出错，往回滚一点再试");
  } finally {
    st.loading = false;
  }
}

function textRender(st) {
  if (!st.scroller) return;
  const pre = st.scroller.querySelector(".reader-text-body");
  if (!pre) return;
  /* 分页块拼起来：每块一个 span，靠前一块的字符数换算出「当前处在全文哪个字节」 */
  const text = st.parts.map((p) => p.text).join("");
  paintReadTextBody(st, pre, text);
  if (!st.done) st.scroller.classList.add("has-more");
  else st.scroller.classList.remove("has-more");
  /* 正文长了，批注要重新对位（偏移是按当前这段文字算的）。
     跳转深层批注时会一口气读很多块，期间置 batchLoading 压住重绘：
     否则每读一块就把全部批注重算一遍（长篇上千条）会卡死主线程，读完统一画一次。 */
  if (!st.batchLoading && noteView && kind === "text") notePaint();
  if (kind === "text" && textState === st) onTextPageRendered(st);
}

function textEnsureAhead(st) {
  if (!st.scroller || st.done || st.loading) return;
  const sc = st.scroller;
  const nearEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - sc.clientHeight * 1.5;
  if (nearEnd) void textLoadChunk(st, st.offset);
}

function textRecordProgress(st) {
  if (!st?.scroller) return;
  const sc = st.scroller;
  /* markdown 不分块：位置直接按滚动高度比例记 */
  if (st.markdown) {
    const span = sc.scrollHeight - sc.clientHeight;
    if (span <= 4) return;
    const frac = clamp(sc.scrollTop / span, 0, 1);
    if (Math.abs((Number(st.item.readFrac) || 0) - frac) < 0.002) return;
    st.item.readFrac = frac;
    ctx?.scheduleItemsSave?.();
    return;
  }
  if (!st.size) return;
  const span = sc.scrollHeight - sc.clientHeight;
  if (span <= 4) return;
  /* 视口顶部落在已拼文本里的位置，换回它对应的字节偏移，再除全文大小 */
  const fracInParts = clamp(sc.scrollTop / span, 0, 1);
  const first = st.parts[0];
  const last = st.parts[st.parts.length - 1];
  if (!first || !last) return;
  /* 视口顶部落在已拼文本里的字符比例，映射到「已加载的那一段字节」，
     再除全文大小；不拿字符数当字节数，中文一个字是两三个字节 */
  const approxByte = first.from + fracInParts * Math.max(1, last.to - first.from);
  const readFrac = clamp(approxByte / st.size, 0, 1);
  if (Math.abs((Number(st.item.readFrac) || 0) - readFrac) < 0.001) return;
  st.item.readFrac = readFrac;
  ctx?.scheduleItemsSave?.();
}

/* .md 走「读全文 + 按语法渲染」这条路，不像 .txt 那样分块续读：
   分块会把标题、表格从中间截断，标记语法也就废了 */
function isMarkdownItem(item) {
  return String(item?.ext || "").toLowerCase() === "md";
}

/* ---------- markdown 内联颜色的对比度适配 ----------
 * 正文里可以写 <span style="color:#000">，这是作者的意思，不该抹掉；
 * 但他在浅色主题里挑的黑色，换到夜间主题就成了黑底黑字。
 * 做法是保留色相、只朝背景的反方向补亮度，够 4.5:1 就停手。
 * 原色记在 dataset 上，来回切主题都从原色重算，不会越调越偏。 */

function parseRgb(value) {
  const m = String(value).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function relativeLuminance([r, g, b]) {
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a, b) {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/* 够读就返回 null（不动），不够就返回补过亮度的颜色 */
function readableColor(fg, bg) {
  if (contrastRatio(fg, bg) >= 4.5) return null;
  const target = relativeLuminance(bg) > 0.5 ? [0, 0, 0] : [255, 255, 255];
  let out = fg;
  for (let t = 0.15; t <= 1.0001; t += 0.15) {
    out = fg.map((v, i) => v + (target[i] - v) * t);
    if (contrastRatio(out, bg) >= 4.5) break;
  }
  return out;
}

/* 阅读层此刻真正的底色：主题变量优先，拿不到再退回计算样式 */
function readerBackground() {
  if (!root) return [255, 255, 255];
  const fromVar = getComputedStyle(root).getPropertyValue("--bg").trim();
  return parseRgb(fromVar) || parseRgb(getComputedStyle(root).backgroundColor) || [255, 255, 255];
}

function adaptMarkdownColors(container) {
  if (!container || !isMarkdownItem(host)) return;
  /* 白纸上的正文按白纸算对比度，不能按主题底色算，否则深色主题会把
     作者原本的深色字补成浅色，落到白纸上反而看不见。 */
  const onPaper = container.closest?.(".reader-text-paper") || container.classList?.contains("reader-text-paper");
  const bg = onPaper ? [255, 255, 255] : readerBackground();
  for (const el of container.querySelectorAll("[style]")) {
    if (!el.style.color) continue;
    if (!el.dataset.mdColor) el.dataset.mdColor = el.style.color;
    const fg = parseRgb(el.dataset.mdColor);
    if (!fg) continue;
    const fixed = readableColor(fg, bg);
    el.style.color = fixed ? `rgb(${fixed.map((v) => Math.round(v)).join(",")})` : el.dataset.mdColor;
  }
}

function buildTextReader(item) {
  const md = isMarkdownItem(item);
  const sc = document.createElement("div");
  sc.className = "reader-text-scroll";
  const body = document.createElement(md ? "div" : "pre");
  body.className = md ? "reader-md-body md-body" : "reader-text-body";
  /* 阅读态也坐在 A4 纸上：滚动仍挂在外层 sc，bodyEl 引用保持不变，
     批注偏移、进度、图片解析与 mermaid 注入都不需要改。 */
  const paper = document.createElement("div");
  paper.className = "reader-text-paper reader-text-read-paper";
  paper.append(body);
  sc.append(paper);
  /* 阅读态任务列表勾选（事件委托，正文重渲染后不用重绑） */
  if (md) sc.addEventListener("click", (e) => void onReaderTaskClick(e));
  let timer = 0;
  sc.addEventListener("scroll", () => {
    /* markdown 一次读完，没有「续读下一块」这回事 */
    if (!md) textEnsureAhead(textState);
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      textRecordProgress(textState);
      noteFollowCurrent();
    }, 240);
  }, { passive: true });
  textState = textNewState(item);
  textState.scroller = sc;
  textState.bodyEl = body;
  textState.markdown = md;
  return sc;
}

/* 把 textState.fullText 渲染进正文节点。编辑态预览和阅读态勾选任务后都走这里，
   保证两处的渲染链路（含任务框激活、颜色适配）一致。 */
function renderMarkdownBodyHtml(st, item) {
  if (!st?.bodyEl) return;
  st.bodyEl.innerHTML = renderMarkdown(st.fullText);
  /* 代码块的换行 / 复制按钮：委托在正文容器上，重渲染后只恢复各块的换行状态 */
  bindMarkdownCodeBlocks(st.bodyEl, `read:${item?.id || ""}:${item?.src || ""}`);
  /* 阅读态任务框也做成可勾选：解除 disabled、按出现顺序编号 */
  activatePreviewTasks(st.bodyEl);
  adaptMarkdownColors(st.bodyEl);
  /* 表格列宽：按块上保存的宽度渲染；阅读态也允许直接拖表头调列宽 */
  hydrateMarkdownTables(st.bodyEl, item, {
    editable: true,
    onChange: () => ctx?.scheduleItemsSave?.(),
  });
}

/* 阅读态勾选任务：改全文对应行 → 写回文件 → 原地重渲染。
   和编辑态共用 toggleMarkdownTaskSource / activatePreviewTasks，编号口径一致。 */
async function onReaderTaskClick(event) {
  const box = event.target.closest?.('input[type="checkbox"][data-md-task-index]');
  const st = textState;
  if (!box || !st?.markdown || !st.bodyEl?.contains(box) || !ctx?.writeFileBack) return;
  event.preventDefault();
  const index = Number(box.dataset.mdTaskIndex) || 0;
  const next = toggleMarkdownTaskSource(st.fullText, index);
  if (next === st.fullText) return;
  const canvasId = st.canvasId || ctx.canvasIdOf?.();
  if (!canvasId) return;
  try {
    const res = await ctx.writeFileBack(canvasId, st.itemId, next, st.fileBody || {}, true);
    if (res?.conflict) throw new Error("文件被改动过");
    st.fullText = next;
    /* 写回换了 stamp，跟着更新，退出编辑/后续写回才不会误判成外部改动 */
    if (st.fileBody && res?.stamp) st.fileBody.stamp = res.stamp;
    renderMarkdownBodyHtml(st, host);
    void resolveMarkdownImages(st.bodyEl, canvasId, host);
    void hydrateMermaidCharts(st.bodyEl);
    if (noteView && textState === st) notePaint();
  } catch {
    showToast("任务状态没能保存");
  }
}

/* markdown 正文：整份读进来，交给 marked 渲染成 HTML。
   正文里的相对路径图片按文件目录解析后换成能显示的地址。 */
async function mountMarkdownBody(item, st, frac) {
  const canvasId = ctx?.canvasIdOf?.();
  if (!canvasId || !ctx?.readFileBody) return;
  try {
    const body = await ctx.readFileBody(canvasId, item.id);
    if (!st.bodyEl || textState !== st) return;
    st.fileBody = body;
    st.canvasId = canvasId;
    st.itemId = item.id;
    st.fullText = body?.text || "";
    st.loaded = true;
    renderMarkdownBodyHtml(st, item);
    /* 正文里的相对路径图片：按文件所在目录找到真图再换上 */
    void resolveMarkdownImages(st.bodyEl, canvasId, item);
    /* 正文里的 mermaid 代码块：换成 SVG */
    void hydrateMermaidCharts(st.bodyEl);
    /* 正文是异步填进来的：批注的偏移和高亮得按新正文重算一遍 */
    if (noteView && textState === st) notePaint();
  } catch {
    if (st.bodyEl) {
      st.bodyEl.classList.add("is-failed");
      st.bodyEl.textContent = "这份文件读不出来";
    }
    return;
  }
  /* 回到上次读到的比例位置 */
  const sc = st.scroller;
  if (sc && frac > 0) {
    requestAnimationFrame(() => {
      const span = Math.max(0, sc.scrollHeight - sc.clientHeight);
      sc.scrollTop = span * frac;
    });
  }
}

/* 把文本正文挂进来，并滚到「全文字节比例」该在的位置。
   readFrac 是全文比例，先算出该从哪一块读起，再把块内偏移还原成滚动位置 */
function mountTextBody(item, g) {
  const sc = buildTextReader(item);
  ui.content.append(sc);
  if (textState.markdown) {
    void mountMarkdownBody(item, textState, g);
    return;
  }
  const size0 = textState.size || 0;
  const from = size0 > 0 ? Math.max(0, Math.floor((g * size0) / TEXT_CHUNK) * TEXT_CHUNK) : 0;
  void textLoadChunk(textState, from).then(() => {
    const st = textState;
    if (!st?.scroller) return;
    const first = st.parts[0];
    const last = st.parts[st.parts.length - 1];
    if (!first || !last) return;
    const target = g * (st.size || 0);
    const lo = first.from;
    const hi = Math.max(last.to, lo + 1);
    const inChunk = clamp((target - lo) / (hi - lo), 0, 1);
    const span = sc.scrollHeight - sc.clientHeight;
    if (span > 4) sc.scrollTop = span * inChunk;
  });
  return sc;
}

/* ---------- 正文搬运 ---------- */
/* 搬进搬出会让 PDF 的可视区大小变一次，浏览器会把滚动位置重置，
   那一下滚动会把「读到第几页」写回第 1 页。搬动前后各静默一小会儿，
   页码由我们自己按锚点写回去。 */
function pdfSilent(stage) {
  if (!stage) return;
  stage.__pdfSilentUntil = Date.now() + 800;
}

function moveBodyIntoReader() {
  if (!bodyEl || !ui?.content) return;
  bodyParent = bodyEl.parentNode;
  bodyNext = bodyEl.nextSibling;
  ui.content.append(bodyEl);
  bodyEl.classList.add("reader-body");
  if (kind === "pdf") {
    pdfSilent(bodyEl.querySelector(".canvas-file-pdf-stage"));
    /* 正文刚从窄卡片搬进整屏，浏览器可能先按旧尺寸跑一轮 ResizeObserver。
       等两帧布局稳定后主动按阅读层宽度重排，第一页不会先画成小图。 */
    const fit = () => agentOf("pdf")?.fitWidth?.();
    requestAnimationFrame(() => {
      fit();
      requestAnimationFrame(fit);
    });
    /* PDF 文档解析慢时，前两帧可能还没拿到总页数；再补几次，等控制器就绪。 */
    setTimeout(fit, 120);
    setTimeout(fit, 360);
    setTimeout(fit, 900);
  }
}

function moveBodyBack() {
  if (!bodyEl || !bodyParent) return;
  bodyEl.classList.remove("reader-body");
  if (bodyNext && bodyNext.parentNode === bodyParent) bodyParent.insertBefore(bodyEl, bodyNext);
  else bodyParent.append(bodyEl);
  if (kind === "pdf") pdfSilent(bodyEl.querySelector(".canvas-file-pdf-stage"));
  bodyParent = null;
  bodyNext = null;
}

/* ---------- 目录 ---------- */
/* 没有目录的正文（txt、无标题的 markdown 等）连「目录」页签都不给：
   有批注时左栏只留「批注」，别摆一个点了没内容的空目录。
   pending 是 EPUB/PDF 还在解目录的过渡态：此时先留着页签等结果。 */
function setTocAvailable(has, pending = false) {
  if (!root) return;
  /* 没有目录但有批注时，栏也得留着：批注页签就在里面 */
  const hasNotes = (noteView?.list?.length || 0) > 0;
  const keep = has || pending || hasNotes;
  root.classList.toggle("no-toc", !keep);
  if (ui.tocTab) ui.tocTab.hidden = !has && !pending;
  /* 确认没有目录、且已经有批注时，别让用户停在空目录页签上 */
  if (!has && !pending && hasNotes && root.dataset.sideTab === "toc") setSideTab("notes");
  if (!keep) {
    /* 没有目录也没有批注：由内容决定收起，用户之后手动展开仍算手动 */
    root.classList.add("is-side-hidden");
    sideManualHidden = false;
    ui?.sideOpen?.classList.remove("is-on");
  } else if (!sideManualHidden) {
    root.classList.remove("is-side-hidden");
    ui?.sideOpen?.classList.remove("is-on");
  }
  ui.tocEmpty.hidden = true;
}

/* 等正文的目录信息就绪（书解开、PDF 页数读到）后重排一次目录。
   正文是异步来的，openReader 里那次 buildToc 常常还拿不到章节目录。 */
function waitTocReady(isReady) {
  clearInterval(tocTimer);
  const startedAt = Date.now();
  tocTimer = window.setInterval(() => {
    if (!active || Date.now() - startedAt > 8000) {
      clearInterval(tocTimer);
      tocTimer = 0;
      return;
    }
    if (!isReady()) return;
    clearInterval(tocTimer);
    tocTimer = 0;
    void buildToc();
  }, 160);
}

async function buildToc() {
  if (!ui?.toc) return;
  ui.toc.textContent = "";
  ui.tocEmpty.hidden = true;
  tocPending = false;
  if (!host) return;
  if (kind === "text") {
    setTocAvailable(false);
    applyDefaultSideTab();
    return;
  }
  if (kind === "ebook") {
    const ctl = agentOf("ebook");
    /* 书是异步解开的：刚进查看时 book 还没到，chapters 是空的。
       这时候建目录只会得到一条空白栏，等它就绪再建一次。 */
    if (!ctl?.state?.ready) {
      tocPending = true;
      setTocAvailable(false, true);
      waitTocReady(() => Boolean(ctl?.state?.ready));
      applyDefaultSideTab();
      return;
    }
    const chapters = ctl.state.chapters || [];
    if (!chapters.length) { setTocAvailable(false); applyDefaultSideTab(); return; }
    setTocAvailable(true);
    chapters.forEach((name, i) => {
      ui.toc.append(tocItem(`${i + 1}. ${name || `第 ${i + 1} 章`}`, () => {
        ctl?.goto(i).catch(() => {});
        markTocActive(i);
      }, i));
    });
    markTocActive(ctl?.state?.chapter || 0, true);
    applyDefaultSideTab();
    return;
  }
  if (kind === "pdf") {
    const ctl = agentOf("pdf");
    /* PDF 是异步打开的：刚刚从封面态摊开、搬进查看层时，页数还没读出来，
       这时候建目录只会得到一条空白栏。等它就绪再建一次。 */
    if (!ctl?.state?.ready) {
      tocPending = true;
      setTocAvailable(false, true);
      waitTocReady(() => Boolean(ctl?.state?.ready));
      applyDefaultSideTab();
      return;
    }
    const total = ctl.state.total || 0;
    if (!total) { setTocAvailable(false); applyDefaultSideTab(); return; }
    setTocAvailable(true);
    for (let p = 1; p <= total; p += 1) {
      ui.toc.append(tocItem(`第 ${p} 页`, () => {
        ctl?.goto(p);
        markTocActive(p - 1);
      }, p - 1));
    }
    markTocActive((ctl?.state?.page || 1) - 1, true);
    bindPdfActiveSync(ctl);
    applyDefaultSideTab();
    return;
  }
  /* Markdown / DOCX：从渲染后的标题抽目录 */
  const heads = collectHeadings();
  if (!heads.length) { setTocAvailable(false); applyDefaultSideTab(); return; }
  setTocAvailable(true);
  heads.forEach((h, i) => {
    ui.toc.append(tocItem(h.text, () => {
      h.el.scrollIntoView({ block: "start", behavior: "smooth" });
      markTocActive(i);
    }, i));
  });
  applyDefaultSideTab();
}

function collectHeadings() {
  const sc = scrollOf(bodyEl, kind);
  if (!sc) return [];
  const out = [];
  for (const el of sc.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const text = el.textContent.trim();
    if (!text) continue;
    out.push({ el, text: `${"· ".repeat((Number(el.tagName[1]) || 1) - 1)}${text}` });
  }
  return out;
}

function tocItem(label, onClick, index) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "reader-toc-item";
  b.textContent = label;
  b.dataset.index = String(index);
  b.addEventListener("click", onClick);
  return b;
}

/* PDF 打开时文档还在加载，目录高亮会停在第一页；
   文档读进来、滚到哪，就把哪一条点亮 */
function bindPdfActiveSync(ctl) {
  unbindPdfActiveSync();
  const stage = bodyEl?.querySelector(".canvas-file-pdf-stage");
  if (!stage) return;
  const sync = () => markTocActive((ctl?.state?.page || 1) - 1);
  pdfActiveSync = sync;
  stage.addEventListener("scroll", sync, { passive: true });
  setTimeout(sync, 1200);
  setTimeout(sync, 3200);
}

function unbindPdfActiveSync() {
  if (!pdfActiveSync) return;
  const stage = bodyEl?.querySelector(".canvas-file-pdf-stage");
  stage?.removeEventListener("scroll", pdfActiveSync);
  pdfActiveSync = null;
}

function markTocActive(index, reveal = false) {
  if (!ui?.toc) return;
  let activeItem = null;
  for (const b of ui.toc.querySelectorAll(".reader-toc-item")) {
    const on = Number(b.dataset.index) === index;
    b.classList.toggle("is-active", on);
    if (on) activeItem = b;
  }
  /* 加载/翻章时把当前项滚进目录可视区：目录长的时候，进度在中段的章节
     高亮了却停在滚动区外，看着像没跟上正文。只在这一项确实超出视口时滚，
     且用容器 scrollTop 精确控制，不动外层页面。PDF 滚动跟随不传 reveal，
     免得用户手动滚目录时被反复拽回当前页。 */
  if (reveal && activeItem) {
    /* 目录刚建好、侧栏刚展开时布局还没定，放一帧再量位置更准 */
    const item = activeItem;
    requestAnimationFrame(() => {
      if (!ui?.toc || !item.isConnected) return;
      const box = ui.toc;
      const top = item.offsetTop - box.offsetTop;
      const bottom = top + item.offsetHeight;
      if (top < box.scrollTop) {
        box.scrollTop = Math.max(0, top - 8);
      } else if (bottom > box.scrollTop + box.clientHeight) {
        box.scrollTop = bottom - box.clientHeight + 8;
      }
    });
  }
}

/* ---------- 字号 / 主题 / 字体 ---------- */
function currentSize() {
  if (!host) return 16;
  if (kind === "pdf") return Math.min(3, Math.max(0.05, Number(host.pageScale) || 1));
  if (kind === "ebook") return Number(host.fontSize) || 17;
  /* 纯文本（含 markdown 的 currentSize 来源）默认 17px，和预览正文/源码栏一个档；
     用户显式调过字号则尊重他的选择 */
  return Number(host.fontSize) || 17;
}

function stepSize(delta) {
  if (!host || !ctx) return;
  if (kind === "pdf") {
    const cur = currentSize();
    let idx = PDF_SCALES.findIndex((s) => Math.abs(s - cur) < 0.01);
    if (idx < 0) idx = PDF_SCALES.indexOf(1);
    idx = clamp(idx + delta, 0, PDF_SCALES.length - 1);
    const scale = PDF_SCALES[idx];
    host.pageScale = scale;
    /* 正文在阅读层里：只让控制器原地重排页链，不能重建面板（重建会把搬走的正文丢掉） */
    const ctl = agentOf("pdf");
    if (!ctl?.setScale) return;
    ctl.setScale(scale);
    ctx.scheduleItemsSave?.();
    showToast(`页面缩放 ${Math.round(scale * 100)}%`);
    buildToc();
    return;
  }
  /* markdown：整页缩放（图片、表格一起缩），不是只放大文字 */
  if (kind === "text" && isMarkdownItem(host)) {
    const cur = clamp(Number(host.mdZoom) || 1, MD_ZOOM_MIN, MD_ZOOM_MAX);
    let idx = MD_ZOOMS.findIndex((s) => Math.abs(s - cur) < 0.001);
    if (idx < 0) idx = MD_ZOOMS.indexOf(1);
    idx = clamp(idx + delta, 0, MD_ZOOMS.length - 1);
    host.mdZoom = MD_ZOOMS[idx];
    holdScrollDuring(applyReaderStyle);
    ctx?.scheduleItemsSave?.();
    showToast(`缩放 ${Math.round(host.mdZoom * 100)}%`);
    return;
  }
  const sizes = kind === "ebook" ? EBOOK_SIZES : TEXT_SIZES;
  const cur = currentSize();
  let idx = sizes.indexOf(cur);
  if (idx < 0) idx = sizes.reduce((best, s, i) => Math.abs(s - cur) < Math.abs(sizes[best] - cur) ? i : best, 0);
  idx = clamp(idx + delta, 0, sizes.length - 1);
  host.fontSize = sizes[idx];
  /* 字号变了行就重排，但阅读位置不能跟着跳回开头 */
  holdScrollDuring(() => {
    applyReaderStyle();
    /* 编辑态的字写在另一个 contenteditable 上，只刷外层样式不会跟着变，
       得把字号重新写一遍，否则要退出编辑再进才看得到 */
    applyEditTypography();
  });
  if (kind === "ebook") {
    const frame = bodyEl?.querySelector("iframe.canvas-ebook-page");
    frame?.contentWindow?.postMessage({ type: "workbench:ebook-font", px: host.fontSize }, "*");
  }
  ctx.scheduleItemsSave?.();
  showToast(`字号 ${host.fontSize}px`);
}

/* 阅读态的字号 / 字体 / 主题都存在块上，各块互不影响：
   同一本书下回打开还是上次的样子，换一块又是它自己那份。 */
/* 文本 / 电子书的纸张模式：A4（默认）或铺满全屏。
   Markdown 固定 A4（分栏本身即排版），PDF 等其它类型没有纸张按钮。
   状态记在块上，跟着 items.json 走；按钮在右侧工具条，读/写态都能切。 */
function paperSwitchable() {
  if (kind === "text") return !isMarkdownItem(host);
  return kind === "ebook";
}
function applyPaperMode() {
  if (!root) return;
  const switchable = paperSwitchable();
  const mode = switchable && host?.paperMode === "full" ? "full" : "a4";
  root.dataset.paperMode = mode;
  const btn = root.querySelector('[data-act="paper"]');
  if (btn) {
    btn.hidden = !switchable;
    btn.title = "纸张尺寸";
    btn.setAttribute("aria-label", "纸张尺寸");
  }
  if (edit && !edit.markdown) autoSizeTextEditor();
}
/* 供尺寸菜单调用：明确切到某个模式（a4 / full） */
function setPaperMode(mode) {
  if (!host || !paperSwitchable()) return;
  const next = mode === "full" ? "full" : "a4";
  if (host.paperMode === next) return;
  host.paperMode = next;
  applyPaperMode();
  ctx?.scheduleItemsSave?.();
  showToast(next === "a4" ? "已切到 A4 纸张" : "已铺满全屏");
}

function applyReaderStyle() {
  if (!root) return;
  const theme = root.dataset.readerTheme || "follow";
  const font = root.dataset.readerFont || DEFAULT_READER_FONT;
  root.dataset.readerTheme = theme;
  root.dataset.readerFont = font;
  const family = fontFamilyOf(font);
  if (family) root.style.setProperty("--reader-font", family);
  else root.style.removeProperty("--reader-font");
  if (kind === "pdf") {
    root.style.removeProperty("--reader-text-size");
  } else {
    /* markdown 源码栏有 17px 下限，预览正文也用同一下限，两栏字号才真的一样大；
       整页缩放 mdZoom 再统一叠加上去。 */
    const textSize = isMarkdownItem(host)
      ? Math.max(currentSize(), MD_SOURCE_FONT_MIN)
      : currentSize();
    root.style.setProperty("--reader-text-size", `${textSize}px`);
  }
  /* markdown 用整页缩放：图片、表格、代码块一起缩，不会出现「字大了但表格还是原来那点宽」 */
  if (kind === "text" && isMarkdownItem(host)) {
    root.style.setProperty("--reader-zoom", String(clamp(Number(host.mdZoom) || 1, MD_ZOOM_MIN, MD_ZOOM_MAX)));
  } else {
    root.style.removeProperty("--reader-zoom");
  }
  applyPaperMode();
}

/* 打开阅读层时把这块自己的观感接过来：没存过就用跟随/系统默认 */
function restoreReaderLook() {
  if (!root || !host) return;
  root.dataset.readerTheme = String(host.readerTheme || "follow");
  root.dataset.readerFont = String(host.readerFont || DEFAULT_READER_FONT);
  if (host) host.paperMode = isMarkdownItem(host) || host.paperMode !== "full" ? "a4" : "full";
}

function setReaderTheme(id) {
  if (!root) return;
  root.dataset.readerTheme = id;
  /* 记到块上：只动主题，字号和字体原样留着 */
  if (host) {
    host.readerTheme = id;
    ctx?.scheduleItemsSave?.();
  }
  if (ui?.pop?.dataset.kind === "theme") {
    for (const b of ui.pop.querySelectorAll("button")) {
      b.classList.toggle("is-active", b.textContent === (READER_THEMES.find((t) => t[0] === id) || [])[1]);
    }
  }
  /* markdown 正文底色变了，作者写的内联颜色要按新背景重算一遍 */
  if (textState?.markdown && textState.bodyEl) adaptMarkdownColors(textState.bodyEl);
  if (edit?.previewEl) adaptMarkdownColors(edit.previewEl);
  /* EPUB 正文在 iframe 里，主题变量进不去，得把颜色发过去 */
  syncEbookTheme();
  /* 换主题只该换配色：滚动位置必须原地不动，不然正读到一半就被甩回开头 */
  holdScrollDuring();
}

/* 把阅读层此刻实际生效的颜色读出来，发给书页 iframe。
   iframe 里是另一份文档，外层的 CSS 变量到不了，只能走消息。 */
function syncEbookTheme() {
  if (kind !== "ebook" || !bodyEl || !root) return;
  const frame = bodyEl.querySelector("iframe.canvas-ebook-page");
  if (!frame?.contentWindow) return;
  const cs = getComputedStyle(root);
  const pick = (name, fallback) => (cs.getPropertyValue(name).trim() || fallback);
  const bg = pick("--bg", "#fbfaf6");
  const fg = pick("--fg", "#1f2023");
  frame.contentWindow.postMessage(
    {
      type: "workbench:ebook-theme",
      bg,
      fg,
      quote: fg,
      link: pick("--accent", "#8a5a1f"),
      line: pick("--line", "#d8d2c4"),
    },
    "*",
  );
}

function setReaderFont(id) {
  if (!root) return;
  root.dataset.readerFont = id;
  /* 记到块上：只动字体，字号和主题原样留着 */
  if (host) {
    host.readerFont = id;
    ctx?.scheduleItemsSave?.();
  }
  /* 换字体行高会变，阅读位置得原地不动。
     编辑态的输入区有自己写死的 font-family 内联样式，只刷 root 变量不会变，
     得和改字号那支一样再刷一遍编辑区排版。 */
  holdScrollDuring(() => {
    applyReaderStyle();
    applyEditTypography();
  });
  if (ui?.pop?.dataset.kind === "font") {
    for (const b of ui.pop.querySelectorAll("button")) {
      b.classList.toggle("is-active", b.textContent === (READER_FONTS.find((t) => t[0] === id) || [])[1]);
    }
  }
  /* 书页 iframe 的字体也要跟着换 */
  if (kind === "ebook") {
    const frame = bodyEl?.querySelector("iframe.canvas-ebook-page");
    frame?.contentWindow?.postMessage({ type: "workbench:ebook-font-family", family: fontFamilyOf(id) }, "*");
  }
}

/* ---------- 翻页 ---------- */
/* 滚轮在章首/章尾继续同方向滚时翻章。第一次顶在边界只「上膛」，
   第二次同方向滚才真的翻，防止轻轻一滚就跑章。两次之间间隔太久或换了方向就重新上膛。 */
let lastReaderEdgeTurn = 0;
let edgeTurnArmed = 0;
let lastEdgeWheelAt = 0;
function onReaderWheel(event) {
  if (kind !== "ebook" || editing || !bodyEl || !event.deltaY) return;
  const sc = event.target instanceof Element
    ? event.target.closest(".canvas-ebook-scroll")
    : null;
  if (!sc || !root.contains(sc)) return;
  /* 帧里的正文不进鼠标路径，滚轮事件落在这一层；这里量到的就是章节边界 */
  const dir = event.deltaY > 0 ? 1 : -1;
  const atEdge = dir > 0
    ? sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 0.5
    : sc.scrollTop <= 0.5;
  if (!atEdge) {
    edgeTurnArmed = 0;
    return;
  }
  const now = performance.now();
  if (now - lastEdgeWheelAt > 700 || edgeTurnArmed !== dir) {
    /* 第一次撞到边界：只记住方向，不翻 */
    edgeTurnArmed = dir;
    lastEdgeWheelAt = now;
    return;
  }
  lastEdgeWheelAt = now;
  if (now - lastReaderEdgeTurn < 500) return;
  edgeTurnArmed = 0;
  lastReaderEdgeTurn = now;
  event.preventDefault();
  event.stopPropagation();
  turnPage(dir);
}

function turnPage(delta) {
  if (!host) return;
  const sc = kind === "text" ? textState?.scroller : scrollOf(bodyEl, kind);
  if (!sc) return;
  if (kind === "ebook") {
    const ctl = agentOf("ebook");
    const state = ctl?.state;
    if (!state?.ready) return;
    const at = clamp(state.chapter + delta, 0, state.total - 1);
    /* 往回翻落到上一章末尾，往前翻从头读。
       书页高度是异步回报的，跳章 promise 只等正文取到；再按两帧把末尾压准，
       否则滚动记忆会按旧高度把位置放回顶部。 */
    ctl.goto(at, { atEnd: delta < 0 }).then(() => {
      if (delta >= 0 || !sc.isConnected) return;
      setScrollFraction(sc, 1);
      window.setTimeout(() => { if (sc.isConnected) setScrollFraction(sc, 1); }, 350);
    }).catch(() => {});
    markTocActive(at, true);
    return;
  }
  if (kind === "pdf") {
    const ctl = agentOf("pdf");
    const state = ctl?.state;
    if (!state?.ready) return;
    const at = clamp(state.page + delta, 1, state.total);
    ctl.goto(at);
    markTocActive(at - 1, true);
    return;
  }
  const step = Math.max(120, sc.clientHeight - 48);
  sc.scrollBy({ top: step * delta, behavior: "smooth" });
}

/* 图标：阅读层里的按钮一律走 SVG，跟画布其它工具栏保持一个语气 */
const ICONS = {
  prev: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 12.2 10 7l5 5.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7.8 10 13l5-5.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  fontInc:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><text x="1.6" y="15" font-size="12.5" font-weight="500" fill="currentColor">A</text><path d="M15.4 7.2v6.4M12.2 10.4h6.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  fontDec:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><text x="1.6" y="15" font-size="12.5" font-weight="500" fill="currentColor">A</text><path d="M12.2 10.4h6.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  theme:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.2a6.8 6.8 0 1 0 0 13.6c1.1 0 1.9-.9 1.9-1.9 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.9 1.9-1.9h1.1A3.4 3.4 0 0 0 16.8 7.5C16.8 5.1 13.8 3.2 10 3.2Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><circle cx="6.9" cy="8.1" r="1" fill="currentColor"/><circle cx="10" cy="6.5" r="1" fill="currentColor"/><circle cx="13" cy="8.1" r="1" fill="currentColor"/></svg>',
  font: '<svg viewBox="0 0 20 20" aria-hidden="true"><text x="1.2" y="15" font-size="12.5" font-weight="500" fill="currentColor">A</text><text x="10" y="15" font-size="9.5" font-weight="500" fill="currentColor">a</text></svg>',
  edit:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 16.6l.9-3.5 9.1-9.1 2.7 2.7-9.1 9.1-3.6.8Z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M12.1 5.3l2.6 2.6" stroke="currentColor" stroke-width="1.35"/></svg>',
  /* 预览：编辑态下这枚按钮点一下进预览（退出编辑），用眼睛图标表达。
     和公众号面板 T_ICONS.read 同一枚眼睛，两处语义一致。 */
  eye: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10C4 6.8 6.8 5 10 5s6 1.8 7.8 5c-1.8 3.2-4.6 5-7.8 5s-6-1.8-7.8-5z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.2" fill="none" stroke="currentColor" stroke-width="1.35"/></svg>',
  find: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.6" cy="8.6" r="4.9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m12.3 12.3 3.8 3.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  undo:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.4 5.4 4 8.8l3.4 3.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.4 8.8h6.3a4.3 4.3 0 0 1 0 8.6H7.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  redo:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.6 5.4 16 8.8l-3.4 3.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.6 8.8H9.3a4.3 4.3 0 0 0 0 8.6h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  close:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.4 5.4 14.6 14.6M14.6 5.4 5.4 14.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  /* 返回画布：一根干净的左箭头（用户四方案里选的 A·简洁箭头），克制、
     像常规「返回」，语义是退回画布而非「关闭」，不借用 close 的红叉样式。 */
  back:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4.5m0 0 4.2-4.2M4.5 10l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  side: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.4" y="3.4" width="15.2" height="13.2" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M7 3.4v13.2" stroke="currentColor" stroke-width="1.3"/></svg>',
  /* 纸张尺寸：四角取景框（可调幅面）框住一张纸，点开选 A4 / 铺满 */
  paper:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.2 6.4V4.6c0-.8.6-1.4 1.4-1.4h1.8M13.6 3.2h1.8c.8 0 1.4.6 1.4 1.4v1.8M16.8 13.6v1.8c0 .8-.6 1.4-1.4 1.4h-1.8M6.4 16.8H4.6c-.8 0-1.4-.6-1.4-1.4v-1.8" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linecap="round"/><rect x="6.6" y="6.2" width="6.8" height="7.6" rx=".9" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M8.4 8.6h3.2M8.4 11.2h3.2" stroke="currentColor" stroke-width="1.05" stroke-linecap="round"/></svg>',
  /* 批注多选工具条：和画布 canvas-selection.js 的 SELECTION_ICONS 同一套画法
     （viewBox 18、stroke 1.35、round），保证两处浮条的图标观感一致。 */
  selectAll:
    '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="3.2" y="3.2" width="11.6" height="11.6" rx="2.2"/><path d="M6.2 9.1l2.2 2.2L12 7.3"/></svg>',
  clearSelect:
    '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4 4 14"/></svg>',
  trash:
    '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3.5 5h11M7 5V3.6h4V5M5 5l.6 9.2a1 1 0 0 0 1 .9h4.8a1 1 0 0 0 1-.9L13 5M7.5 8v4.4M10.5 8v4.4"/></svg>',
};

/* 目录显隐：收起时左栏整条让出来，左上浮一个图标把它叫回来 */
function toggleSide() {
  if (!root || root.classList.contains("no-toc")) return;
  const collapsed = root.classList.toggle("is-side-hidden");
  sideManualHidden = collapsed;
  if (ui?.sideOpen) ui.sideOpen.classList.toggle("is-on", collapsed);
  /* 无目录文件里这栏只装批注，提示别再写死「目录」 */
  const label = collapsed ? "显示侧栏" : "隐藏侧栏";
  for (const btn of root.querySelectorAll(".reader-side-toggle")) {
    btn.title = label;
    btn.setAttribute("aria-label", label);
  }
}

/* ---------- 纯文本：查找 + 字数统计（方案 B·工作台） ---------- */

function textToolsSupported() {
  return active && kind === "text" && !!host && !isMarkdownItem(host);
}

function newTextToolsState() {
  return {
    open: false,
    query: "",
    caseSensitive: false,
    current: 0,
    matches: [],
    truncated: false,
    composing: false,
    detailOpen: false,
    fullText: "",
    fullReady: false,
    loading: false,
    error: "",
    counts: null,
    gen: 0,
    pendingScroll: false,
    remountKey: "",
    editTimer: 0,
  };
}

function resetTextTools() {
  const nextGen = (textTools?.gen || 0) + 1;
  if (textTools?.editTimer) clearTimeout(textTools.editTimer);
  textTools = newTextToolsState();
  textTools.gen = nextGen;
  if (!root || !ui) return;
  if (ui.findPalette) ui.findPalette.hidden = true;
  if (ui.findResults) ui.findResults.hidden = true;
  if (ui.findInput) ui.findInput.value = "";
  if (ui.textStatus) ui.textStatus.hidden = true;
  if (ui.statusPop) ui.statusPop.hidden = true;
  if (ui.detailBtn) ui.detailBtn.setAttribute("aria-expanded", "false");
  const btn = root.querySelector('[data-act="find"]');
  if (btn) {
    btn.hidden = true;
    btn.classList.remove("is-on");
    btn.setAttribute("aria-pressed", "false");
  }
  root.classList.remove("has-text-tools");
  renderTextStats();
  renderTextSelectionCount();
}

function setupTextToolsForOpen() {
  if (!textTools) textTools = newTextToolsState();
  const enabled = kind === "text" && !isMarkdownItem(host);
  root.classList.toggle("has-text-tools", enabled);
  const btn = root.querySelector('[data-act="find"]');
  if (btn) {
    btn.hidden = !enabled;
    btn.classList.remove("is-on");
    btn.setAttribute("aria-pressed", "false");
  }
  if (ui.findPalette) ui.findPalette.hidden = true;
  if (ui.findResults) ui.findResults.hidden = true;
  if (ui.textStatus) ui.textStatus.hidden = !enabled;
  if (ui.statusPop) ui.statusPop.hidden = true;
  if (ui.detailBtn) ui.detailBtn.setAttribute("aria-expanded", "false");
  if (!enabled) return;
  textTools.open = false;
  textTools.query = "";
  textTools.caseSensitive = false;
  textTools.current = 0;
  textTools.matches = [];
  textTools.truncated = false;
  textTools.fullText = "";
  textTools.fullReady = false;
  textTools.loading = false;
  textTools.error = "";
  textTools.counts = null;
  textTools.pendingScroll = false;
  textTools.remountKey = "";
  if (ui.findInput) ui.findInput.value = "";
  renderTextStats();
  paintFindUi();
  loadTextFullText();
}

function escapeHtmlText(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExpText(s) {
  return String(s ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* 字数口径：汉字 + 英文单词 + 数字串；字符（不含空白）单列 */
function countTextStats(text) {
  const s = String(text ?? "");
  const cjk = (s.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length;
  const latin = (s.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || []).length;
  const nums = (s.match(/\d+(?:[.,]\d+)*/g) || []).length;
  const punct = (s.match(/[，。！？；：“”‘’（）《》、,.!?;:"'()\[\]…—\-％%]/g) || []).length;
  const paragraphs = s.split(/\n+/).filter((line) => line.trim()).length;
  const chars = s.replace(/\s/g, "").length;
  const total = cjk + latin + nums;
  const minutes = Math.max(1, Math.ceil((cjk + latin * 1.5) / 400));
  return { cjk, latin, nums, punct, paragraphs, chars, total, minutes };
}

function fmtStat(n) {
  return Number(n || 0).toLocaleString("zh-CN");
}

function recomputeTextMatches({ resetCurrent = false } = {}) {
  if (!textTools) return;
  if (!textTools.fullReady) {
    textTools.matches = [];
    textTools.truncated = false;
    textTools.current = 0;
    return;
  }
  const text = textTools.fullText || "";
  const q = textTools.query || "";
  if (!q) {
    textTools.matches = [];
    textTools.truncated = false;
    textTools.current = 0;
    return;
  }
  const re = new RegExp(escapeRegExpText(q), textTools.caseSensitive ? "g" : "gi");
  const out = [];
  let truncated = false;
  for (const m of text.matchAll(re)) {
    if (out.length >= MAX_FIND_MATCHES) {
      truncated = true;
      break;
    }
    const start = m.index || 0;
    out.push({ start, end: start + m[0].length });
  }
  textTools.matches = out;
  textTools.truncated = truncated;
  if (resetCurrent) textTools.current = 0;
  else if (!out.length || textTools.current >= out.length || textTools.current < 0) textTools.current = 0;
}

function locateLoadedSegment(full, loaded) {
  if (!full || !loaded || full === loaded) return 0;
  const st = textState;
  if (st?._findSeg?.full === full && st._findSeg.text === loaded) return st._findSeg.start;
  let start = full.indexOf(loaded);
  if (start < 0 && loaded.length > 200) start = full.indexOf(loaded.slice(0, 200));
  if (start < 0) start = 0;
  if (st) st._findSeg = { full, text: loaded, start };
  return start;
}

/* 把一段纯文本按匹配结果包成 <mark>；baseOffset 是这段文本在全文中的起始字符位置。
   这样阅读态只加载了局部块时也能只高亮落在这块里的命中。 */
function markedTextHtml(text, baseOffset, matches, current, useActive) {
  if (!matches.length) return escapeHtmlText(text);
  const end = baseOffset + text.length;
  let out = "";
  let last = 0;
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    if (m.end <= baseOffset) continue;
    if (m.start >= end) break;
    const s = Math.max(0, m.start - baseOffset);
    const e = Math.min(text.length, m.end - baseOffset);
    if (e <= s || s < last) continue;
    out += escapeHtmlText(text.slice(last, s));
    const active = useActive && i === current ? " is-active" : "";
    out += `<mark class="reader-find-hit${active}" data-find-match="${i}">${escapeHtmlText(text.slice(s, e))}</mark>`;
    last = e;
  }
  out += escapeHtmlText(text.slice(last));
  return out;
}

function paintReadTextBody(st, pre, text) {
  if (!pre) return;
  if (!textTools?.open || !textTools.query || !textTools.fullReady || !textTools.matches.length) {
    pre.textContent = text;
    return;
  }
  const segStart = locateLoadedSegment(textTools.fullText, text);
  pre.innerHTML = markedTextHtml(text, segStart, textTools.matches, textTools.current, true);
}

function paintEditMirror() {
  if (!edit || edit.markdown || !edit.mirror) return;
  const text = edit.area.value;
  if (textTools?.open && textTools.query && textTools.fullReady && textTools.matches.length) {
    edit.mirror.innerHTML = markedTextHtml(text, 0, textTools.matches, textTools.current, true);
  } else {
    edit.mirror.textContent = text;
  }
}

function renderTextFindPresentation() {
  if (!textTools) return;
  if (edit && !edit.markdown) {
    paintEditMirror();
  } else if (kind === "text" && textState?.scroller) {
    textRender(textState);
  } else if (kind === "text" && textState?.bodyEl) {
    paintReadTextBody(textState, textState.bodyEl, (textState.parts || []).map((p) => p.text).join(""));
  }
  paintFindUi();
  renderFindResults();
  renderTextSelectionCount();
}

function onTextPageRendered(st) {
  if (!textTools?.open || !textTools.query || !textTools.fullReady || !textTools.matches.length) return;
  if (!active || kind !== "text" || textState !== st || edit) return;
  if (!textTools.pendingScroll) return;
  textTools.pendingScroll = false;
  requestAnimationFrame(() => {
    if (!textTools?.open || !active || textState !== st) return;
    scrollToCurrentMatch(false, { allowRemount: false });
  });
}

function remountTextAt(frac) {
  if (!active || kind !== "text" || textState?.markdown) return;
  if (textState?.scroller) textState.scroller.remove();
  textState = null;
  if (host) host.readFrac = clamp(frac, 0, 1);
  mountTextBody(host, clamp(frac, 0, 1));
  ctx?.scheduleItemsSave?.();
}

function loadTextFullText() {
  if (!textTools || !textToolsSupported() || textTools.fullReady || textTools.loading) return;
  const canvasId = ctx?.canvasIdOf?.();
  if (!canvasId) {
    textTools.error = "没有画布，暂时读不到全文";
    textTools.loading = false;
    paintFindUi();
    renderTextStats();
    if (textTools.open) renderFindResults();
    return;
  }
  textTools.loading = true;
  textTools.error = "";
  const gen = textTools.gen;
  const item = host;
  paintFindUi();
  renderTextStats();
  if (textTools.open) renderFindResults();
  void (async () => {
    let text = "";
    let error = null;
    let ok = false;
    try {
      if (!ctx?.readFileBody) throw new Error("缺少读取正文的能力");
      const body = await ctx.readFileBody(canvasId, item.id);
      if (!textTools || textTools.gen !== gen) return;
      if (!body || typeof body.text !== "string") throw new Error("这份文件没有可读正文");
      text = body.text;
      ok = true;
    } catch (firstError) {
      if (!textTools || textTools.gen !== gen) return;
      try {
        if (!ctx?.readFileChunk || !item?.src) throw firstError;
        let from = 0;
        let guard = 0;
        let acc = "";
        while (true) {
          const r = await ctx.readFileChunk(canvasId, item.src, item.linked, from, 1024 * 1024);
          if (!textTools || textTools.gen !== gen) return;
          acc += r?.text || "";
          if (!r || r.done || r.offset <= from) break;
          from = r.offset;
          guard += 1;
          if (guard > 128) break;
        }
        text = acc;
        ok = true;
      } catch (fallbackError) {
        error = fallbackError;
      }
    }
    if (!textTools || textTools.gen !== gen) return;
    textTools.loading = false;
    if (!ok) {
      textTools.error = String(error?.message || error || "读取全文失败");
      textTools.fullReady = false;
      paintFindUi();
      renderTextStats();
      if (textTools.open) renderFindResults();
      return;
    }
    textTools.fullText = text;
    textTools.fullReady = true;
    textTools.counts = countTextStats(text);
    recomputeTextMatches({ resetCurrent: false });
    renderTextStats();
    paintFindUi();
    if (textTools.open) {
      renderTextFindPresentation();
      if (textTools.query && textTools.matches.length) scrollToCurrentMatch(false);
    }
  })();
}

/* 编辑态输入：普通文本即时更新；超长文本防抖，避免每敲一个字都重扫整篇 */
function applyTextToolsFromEdit(value) {
  if (!textTools) return;
  if (textTools.editTimer) {
    clearTimeout(textTools.editTimer);
    textTools.editTimer = 0;
  }
  textTools.fullText = value;
  textTools.fullReady = true;
  textTools.loading = false;
  textTools.error = "";
  textTools.counts = countTextStats(value);
  if (textTools.open && textTools.query) recomputeTextMatches({ resetCurrent: false });
  else {
    textTools.matches = [];
    textTools.truncated = false;
    textTools.current = 0;
  }
  textTools.remountKey = "";
  paintEditMirror();
  renderTextStats();
  paintFindUi();
  renderFindResults();
  renderTextSelectionCount();
}

function onTextEditorInput() {
  if (!edit || edit.markdown || !textTools) return;
  const value = edit.area.value;
  if (value.length <= FIND_EDIT_SYNC_LIMIT) {
    applyTextToolsFromEdit(value);
    return;
  }
  if (edit.mirror) edit.mirror.textContent = value;
  if (textTools.editTimer) clearTimeout(textTools.editTimer);
  textTools.editTimer = window.setTimeout(() => {
    if (!edit || edit.markdown || !textTools) return;
    textTools.editTimer = 0;
    applyTextToolsFromEdit(edit.area.value);
  }, 120);
  renderTextSelectionCount();
}

function syncTextToolsForEdit(bodyText) {
  if (!textTools || !textToolsSupported()) return;
  if (textTools.editTimer) {
    clearTimeout(textTools.editTimer);
    textTools.editTimer = 0;
  }
  /* 放弃阅读态那次可能还在路上的全文读取，改用刚读到的正文 */
  textTools.gen += 1;
  textTools.loading = false;
  textTools.error = "";
  textTools.fullText = bodyText;
  textTools.fullReady = true;
  textTools.counts = countTextStats(bodyText);
  textTools.pendingScroll = false;
  textTools.remountKey = "";
  if (textTools.open && textTools.query) recomputeTextMatches({ resetCurrent: false });
  else {
    textTools.matches = [];
    textTools.truncated = false;
    textTools.current = 0;
  }
  paintEditMirror();
  renderTextStats();
  paintFindUi();
  renderFindResults();
  renderTextSelectionCount();
}

/* 退出编辑、正文重建前：搜索关键词与当前命中保留，让阅读态恢复高亮 */
function prepareTextToolsForReadBody() {
  if (!textTools || !textToolsSupported()) return;
  textTools.remountKey = "";
  textTools.counts = countTextStats(textTools.fullText);
  if (textTools.open && textTools.query) recomputeTextMatches({ resetCurrent: false });
  else {
    textTools.matches = [];
    textTools.truncated = false;
    textTools.current = 0;
  }
  textTools.pendingScroll = !!(textTools.open && textTools.query && textTools.fullReady && textTools.matches.length);
  renderTextStats();
  paintFindUi();
  renderFindResults();
}

function renderTextStats() {
  if (!ui) return;
  const c = textTools?.fullReady ? textTools.counts : null;
  const dash = "—";
  const set = (el, value) => {
    if (el) el.textContent = value;
  };
  set(ui.statWord, c ? fmtStat(c.total) : dash);
  set(ui.statChar, c ? fmtStat(c.chars) : dash);
  set(ui.statPara, c ? fmtStat(c.paragraphs) : dash);
  set(ui.statMin, c ? String(c.minutes) : dash);
  set(ui.spTotal, c ? fmtStat(c.total) : dash);
  set(ui.spCjk, c ? fmtStat(c.cjk) : dash);
  set(ui.spLatin, c ? fmtStat(c.latin) : dash);
  set(ui.spNum, c ? fmtStat(c.nums) : dash);
  set(ui.spPunct, c ? fmtStat(c.punct) : dash);
  set(ui.spPara, c ? fmtStat(c.paragraphs) : dash);
  set(ui.spChars, c ? fmtStat(c.chars) : dash);
  set(ui.spTime, c ? String(c.minutes) : dash);
  renderTextSelectionCount();
}

function renderTextSelectionCount() {
  if (!ui) return;
  let selected = 0;
  let show = false;
  if (editing && edit && !edit.markdown && document.activeElement === edit.area) {
    const a = edit.area.selectionStart || 0;
    const b = edit.area.selectionEnd || 0;
    if (b > a) {
      const c = countTextStats(edit.area.value.slice(a, b));
      selected = c.total;
      show = c.total > 0;
    }
  }
  if (ui.statusSel) ui.statusSel.hidden = !show;
  if (ui.statusSelNum) ui.statusSelNum.textContent = fmtStat(selected);
  if (ui.spSelRow) ui.spSelRow.hidden = !show;
  if (ui.spSel) ui.spSel.textContent = `${fmtStat(selected)} 字`;
}

function paintFindUi() {
  if (!root) return;
  const btn = root.querySelector('[data-act="find"]');
  if (btn) {
    const on = !!textTools?.open;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  if (!ui?.findPalette) return;
  ui.findPalette.hidden = !textTools?.open;
  if (!textTools) return;
  const n = textTools.matches.length;
  const has = textTools.fullReady && n > 0;
  let label = "0 / 0";
  if (!textTools.fullReady) label = textTools.loading ? "…" : textTools.error ? "—" : "0 / 0";
  else if (textTools.query && n) label = `${textTools.current + 1} / ${n}${textTools.truncated ? "+" : ""}`;
  if (ui.findCount) {
    ui.findCount.textContent = label;
    ui.findCount.classList.toggle("is-empty", !has);
  }
  if (ui.findPrev) ui.findPrev.disabled = !has;
  if (ui.findNext) ui.findNext.disabled = !has;
  if (ui.findCase) {
    ui.findCase.classList.toggle("is-on", !!textTools.caseSensitive);
    ui.findCase.setAttribute("aria-pressed", textTools.caseSensitive ? "true" : "false");
  }
  if (ui.findInput && !textTools.composing && ui.findInput.value !== textTools.query) {
    ui.findInput.value = textTools.query;
  }
}

function findSnippetOf(text, match, index) {
  let pStart = text.lastIndexOf("\n\n", match.start);
  pStart = pStart < 0 ? 0 : pStart + 2;
  let pEnd = text.indexOf("\n\n", match.end);
  if (pEnd < 0) pEnd = text.length;
  const para = text.slice(0, pStart).split(/\n+/).filter((s) => s.trim()).length + 1;
  let sStart = Math.max(pStart, match.start - 20);
  let sEnd = Math.min(pEnd, match.end + 40);
  while (sStart < match.start && /[A-Za-z0-9]/.test(text[sStart] || "")) sStart += 1;
  while (sEnd > match.end && /[A-Za-z0-9]/.test(text[sEnd - 1] || "")) sEnd -= 1;
  let raw = text.slice(sStart, sEnd).replace(/\s+/g, " ");
  if (sStart > pStart) raw = `…${raw}`;
  if (sEnd < pEnd) raw = `${raw}…`;
  const pos = text.length ? Math.round((match.start / text.length) * 100) : 0;
  return { para, raw, pos, index };
}

function highlightFindSnippet(raw, query, caseSensitive) {
  if (!query) return escapeHtmlText(raw);
  const re = new RegExp(escapeRegExpText(query), caseSensitive ? "g" : "gi");
  let out = "";
  let last = 0;
  for (const m of raw.matchAll(re)) {
    const at = m.index || 0;
    out += escapeHtmlText(raw.slice(last, at));
    out += `<mark class="reader-find-snip">${escapeHtmlText(m[0])}</mark>`;
    last = at + m[0].length;
  }
  out += escapeHtmlText(raw.slice(last));
  return out;
}

function renderFindResults() {
  if (!ui?.findResults) return;
  if (!textTools?.open) {
    ui.findResults.hidden = true;
    return;
  }
  if (!textTools.query) {
    ui.findResults.hidden = true;
    if (ui.findList) ui.findList.innerHTML = "";
    if (ui.findSummary) ui.findSummary.textContent = "";
    return;
  }
  ui.findResults.hidden = false;
  if (!textTools.fullReady) {
    if (ui.findSummary) ui.findSummary.textContent = "";
    if (ui.findList) {
      if (textTools.loading) {
        ui.findList.innerHTML = '<div class="reader-find-empty">正在读取全文…</div>';
      } else {
        const msg = textTools.error || "读取全文失败";
        ui.findList.innerHTML = `<div class="reader-find-empty">暂时无法查找：<b>${escapeHtmlText(msg)}</b></div>`;
      }
    }
    return;
  }
  const matches = textTools.matches;
  if (!matches.length) {
    if (ui.findList) {
      ui.findList.innerHTML = `<div class="reader-find-empty">没有找到 <b>“${escapeHtmlText(textTools.query)}”</b></div>`;
    }
    if (ui.findSummary) ui.findSummary.textContent = "共 0 处匹配";
    return;
  }
  const text = textTools.fullText;
  if (ui.findList) {
    ui.findList.innerHTML = matches
      .map((m, i) => {
        const s = findSnippetOf(text, m, i);
        return `<button type="button" class="reader-find-row${i === textTools.current ? " is-active" : ""}" data-find-index="${i}" role="option" aria-selected="${i === textTools.current ? "true" : "false"}">
          <div class="reader-find-meta"><span>第 ${s.para} 段</span><span class="pos">位置 ${s.pos}%</span></div>
          <div class="reader-find-snippet">${highlightFindSnippet(s.raw, textTools.query, textTools.caseSensitive)}</div>
        </button>`;
      })
      .join("");
  }
  if (ui.findSummary) {
    ui.findSummary.textContent = `共 ${matches.length} 处匹配${textTools.truncated ? `（仅显示前 ${MAX_FIND_MATCHES} 处）` : ""}`;
  }
  const active = ui.findList?.querySelector(".reader-find-row.is-active");
  if (active && ui.findList) {
    const rowRect = active.getBoundingClientRect();
    const listRect = ui.findList.getBoundingClientRect();
    if (rowRect.top < listRect.top + 6) ui.findList.scrollTop -= listRect.top + 6 - rowRect.top;
    else if (rowRect.bottom > listRect.bottom - 6) ui.findList.scrollTop += rowRect.bottom - listRect.bottom + 6;
  }
}

function focusFindInput() {
  const input = ui?.findInput;
  if (!input) return;
  requestAnimationFrame(() => {
    if (!textTools?.open) return;
    input.focus({ preventScroll: true });
    input.select();
  });
}

function openTextFind({ focus = true } = {}) {
  if (!textToolsSupported() || !root) return;
  if (!textTools) textTools = newTextToolsState();
  textTools.open = true;
  textTools.remountKey = "";
  textTools.pendingScroll = false;
  if (ui.findInput && ui.findInput.value !== textTools.query) ui.findInput.value = textTools.query;
  if (!textTools.fullReady && !textTools.loading) loadTextFullText();
  recomputeTextMatches({ resetCurrent: false });
  renderTextFindPresentation();
  if (focus) focusFindInput();
}

function closeTextFind({ restoreFocus = true } = {}) {
  if (!textTools?.open) return;
  textTools.open = false;
  textTools.pendingScroll = false;
  textTools.remountKey = "";
  if (ui.findPalette) ui.findPalette.hidden = true;
  if (ui.findResults) ui.findResults.hidden = true;
  renderTextFindPresentation();
  if (restoreFocus && editing && edit && !edit.markdown) edit.area.focus({ preventScroll: true });
}

function toggleTextFind() {
  if (textTools?.open) closeTextFind({ restoreFocus: true });
  else openTextFind({ focus: true });
}

function onFindQueryInput() {
  if (!textTools || textTools.composing) return;
  textTools.query = ui.findInput?.value || "";
  textTools.current = 0;
  textTools.remountKey = "";
  textTools.pendingScroll = false;
  recomputeTextMatches({ resetCurrent: true });
  renderTextFindPresentation();
  if (textTools.open && textTools.query && textTools.fullReady && textTools.matches.length) {
    scrollToCurrentMatch(false);
  }
}

function setTextFindCurrent(index, { smooth = true, refocus = false } = {}) {
  if (!textTools?.matches.length) return;
  const n = textTools.matches.length;
  textTools.current = ((index % n) + n) % n;
  textTools.remountKey = "";
  textTools.pendingScroll = false;
  renderTextFindPresentation();
  scrollToCurrentMatch(smooth);
  if (refocus) focusFindInput();
}

function stepFind(dir) {
  if (!textTools?.matches.length) return;
  setTextFindCurrent(textTools.current + dir, { smooth: true });
}

function scrollToCurrentMatch(smooth = false, { allowRemount = true } = {}) {
  if (!textTools?.open || !textTools.query || !textTools.matches.length) return false;
  const m = textTools.matches[textTools.current];
  if (!m) return false;
  if (editing && edit && !edit.markdown) {
    const mark = edit.mirror?.querySelector(`mark[data-find-match="${textTools.current}"]`);
    if (mark) {
      mark.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
      return true;
    }
    return false;
  }
  if (kind !== "text" || !textState?.bodyEl) return false;
  const mark = textState.bodyEl.querySelector(`mark[data-find-match="${textTools.current}"]`);
  if (mark) {
    mark.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
    return true;
  }
  if (!allowRemount || !textTools.fullReady || textState.markdown) return false;
  const key = `${textTools.query}|${textTools.current}`;
  if (textTools.remountKey === key) return false;
  textTools.remountKey = key;
  textTools.pendingScroll = true;
  const frac = textTools.fullText.length ? m.start / textTools.fullText.length : 0;
  remountTextAt(clamp(frac, 0, 1));
  return false;
}

function setTextDetailOpen(open) {
  if (!textTools) return;
  textTools.detailOpen = !!open;
  if (ui?.statusPop) ui.statusPop.hidden = !textTools.detailOpen;
  if (ui?.detailBtn) ui.detailBtn.setAttribute("aria-expanded", textTools.detailOpen ? "true" : "false");
}

/* ---------- 建壳 ---------- */
function ensureRoot() {
  if (root) return true;
  root = document.createElement("div");
  root.id = "reader-root";
  root.className = "reader-root";
  root.hidden = true;
  /* 没有顶栏：左上角不再放书名，退出钮浮在右上角；工具栏浮在右侧中部。
     左上是目录开关，目录栏自身也能收起，两个入口都留着好找。 */
  root.innerHTML = `
    <div class="reader-main">
      <aside class="reader-side">
        <div class="reader-side-head">
          <div class="reader-side-tabs" role="tablist">
            <button type="button" class="reader-side-tab is-on" data-tab="toc" role="tab">目录</button>
            <button type="button" class="reader-side-tab" data-tab="notes" role="tab">批注<i class="reader-side-badge" hidden>0</i></button>
          </div>
          <button type="button" class="reader-side-toggle" data-act="side" title="隐藏侧栏" aria-label="隐藏侧栏">${ICONS.side}</button>
        </div>
        <div class="reader-toc"></div>
        <div class="reader-toc-empty" hidden>本文无目录</div>
        <div class="reader-notes" hidden></div>
        <div class="reader-side-resize" title="拖动调节目录宽度" aria-hidden="true"></div>
      </aside>
      <div class="reader-content"></div>
      <div class="reader-tools" role="toolbar" aria-label="阅读工具">
        <button type="button" class="reader-tool reader-exit" data-act="exit" title="返回画布" aria-label="返回画布">${ICONS.back}</button>
        <span class="reader-tool-sep" data-act="exit-sep" aria-hidden="true"></span>
        <button type="button" class="reader-tool" data-act="edit" title="编辑" aria-label="编辑" hidden>${ICONS.edit}</button>
        <button type="button" class="reader-tool" data-act="find" title="查找（Ctrl+F）" aria-label="查找" aria-pressed="false" hidden>${ICONS.find}</button>
        <span class="reader-tool-sep" data-act="edit-sep" aria-hidden="true" hidden></span>
        <button type="button" class="reader-tool" data-act="undo" title="上一步" aria-label="上一步" hidden>${ICONS.undo}</button>
        <button type="button" class="reader-tool" data-act="redo" title="下一步" aria-label="下一步" hidden>${ICONS.redo}</button>
        <span class="reader-tool-sep" data-act="edit-sep2" aria-hidden="true" hidden></span>
        <button type="button" class="reader-tool" data-act="prev" title="上一页" aria-label="上一页">${ICONS.prev}</button>
        <button type="button" class="reader-tool" data-act="next" title="下一页" aria-label="下一页">${ICONS.next}</button>
        <span class="reader-tool-sep" data-act="page-sep" aria-hidden="true"></span>
        <button type="button" class="reader-tool" data-act="font-inc" title="字号加大" aria-label="字号加大">${ICONS.fontInc}</button>
        <button type="button" class="reader-tool" data-act="font-dec" title="字号减小" aria-label="字号减小">${ICONS.fontDec}</button>
        <span class="reader-tool-sep" aria-hidden="true"></span>
        <button type="button" class="reader-tool" data-act="theme" title="主题" aria-label="主题">${ICONS.theme}</button>
        <button type="button" class="reader-tool" data-act="font" title="字体" aria-label="字体">${ICONS.font}</button>
        <button type="button" class="reader-tool" data-act="paper" title="纸张尺寸" aria-label="纸张尺寸" hidden>${ICONS.paper}</button>
        <div class="reader-pop" hidden></div>
      </div>
    </div>
    <div class="reader-find" hidden role="search" aria-label="在文中查找">
      <div class="reader-find-bar">
        <span class="reader-find-ico">${ICONS.find}</span>
        <input class="reader-find-input" type="text" placeholder="在本文中查找，或按关键词定位段落" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="查找关键词" />
        <span class="reader-find-count" aria-live="polite">0 / 0</span>
        <button type="button" class="reader-find-btn" data-find-act="prev" title="上一处（Shift+Enter）" aria-label="上一处" disabled>${ICONS.prev}</button>
        <button type="button" class="reader-find-btn" data-find-act="next" title="下一处（Enter）" aria-label="下一处" disabled>${ICONS.next}</button>
        <button type="button" class="reader-find-btn reader-find-aa" data-find-act="case" title="区分大小写" aria-label="区分大小写" aria-pressed="false">Aa</button>
        <span class="reader-find-div" aria-hidden="true"></span>
        <button type="button" class="reader-find-btn" data-find-act="close" title="关闭（Esc）" aria-label="关闭查找">${ICONS.close}</button>
      </div>
      <div class="reader-find-results" hidden>
        <div class="reader-find-list" role="listbox" aria-label="查找结果"></div>
        <div class="reader-find-foot">
          <span class="reader-find-summary"></span>
          <span class="reader-find-keys"><span class="reader-find-kbd">↑</span><span class="reader-find-kbd">↓</span> 选择 <span class="reader-find-kbd">Enter</span> 跳转 <span class="reader-find-kbd">Esc</span> 关闭</span>
        </div>
      </div>
    </div>
    <div class="reader-text-status-pop" role="dialog" aria-label="字数统计" hidden>
      <div class="reader-sp-head">
        <span class="title">本文统计</span>
        <span class="reader-sp-live"><i></i>实时</span>
      </div>
      <div class="reader-sp-hero">
        <span class="big" data-stat="spTotal">—</span>
        <span class="unit">字</span>
      </div>
      <div class="reader-sp-cells">
        <div class="reader-sp-cell"><span>中文字符</span><b data-stat="spCjk">—</b></div>
        <div class="reader-sp-cell"><span>英文单词</span><b data-stat="spLatin">—</b></div>
        <div class="reader-sp-cell"><span>数字</span><b data-stat="spNum">—</b></div>
        <div class="reader-sp-cell"><span>标点符号</span><b data-stat="spPunct">—</b></div>
        <div class="reader-sp-cell"><span>段落</span><b data-stat="spPara">—</b></div>
        <div class="reader-sp-cell"><span>字符（不含空白）</span><b data-stat="spChars">—</b></div>
      </div>
      <div class="reader-sp-sel" hidden><span>已选内容</span><b data-stat="spSel">0 字</b></div>
      <div class="reader-sp-foot">预计阅读约 <b data-stat="spTime">—</b> 分钟，按 400 字/分钟估算。<br>字数 = 汉字 + 英文单词 + 数字串。</div>
    </div>
    <div class="reader-text-status" aria-label="文档状态" hidden>
      <div class="reader-ts-group">
        <span class="reader-ts-item">字数 <b data-stat="word">—</b></span>
        <span class="reader-ts-dot"></span>
        <span class="reader-ts-item reader-ts-optional" title="字符数不含空白与换行">字符 <b data-stat="char">—</b></span>
        <span class="reader-ts-dot reader-ts-optional"></span>
        <span class="reader-ts-item reader-ts-optional">段落 <b data-stat="para">—</b></span>
      </div>
      <div class="reader-ts-right">
        <span class="reader-ts-save" hidden><i class="dot"></i><span>已保存</span></span>
        <span class="reader-ts-sel" hidden>已选 <b data-stat="selNum">0</b> 字</span>
        <span class="reader-ts-item">约 <b data-stat="min">—</b> 分钟</span>
        <span class="reader-ts-sep"></span>
        <button type="button" class="reader-ts-detail-btn" data-status-act="detail" aria-expanded="false" aria-controls="readerTextStatusPop">
          统计详情
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 10 4-4 4 4"/></svg>
        </button>
      </div>
    </div>
    <button type="button" class="reader-side-open" data-act="side" title="显示侧栏" aria-label="显示侧栏">${ICONS.side}</button>
    <div class="reader-save-state" hidden></div>`;
  /* 挂在画布区里：只盖住标题栏以下的那块，左侧画布树保持露在外面 */
  const host = document.querySelector(".canvas-content") || document.querySelector(".canvas-main") || document.body;
  host.append(root);

  ui = {
    toc: root.querySelector(".reader-toc"),
    tocEmpty: root.querySelector(".reader-toc-empty"),
    tocTab: root.querySelector('[data-tab="toc"]'),
    notesList: root.querySelector(".reader-notes"),
    tabs: [...root.querySelectorAll(".reader-side-tab")],
    badge: root.querySelector(".reader-side-badge"),
    content: root.querySelector(".reader-content"),
    tools: root.querySelector(".reader-tools"),
    pop: root.querySelector(".reader-pop"),
    side: root.querySelector(".reader-side"),
    sideOpen: root.querySelector(".reader-side-open"),
    saveState: root.querySelector(".reader-save-state"),
    findPalette: root.querySelector(".reader-find"),
    findInput: root.querySelector(".reader-find-input"),
    findCount: root.querySelector(".reader-find-count"),
    findPrev: root.querySelector('[data-find-act="prev"]'),
    findNext: root.querySelector('[data-find-act="next"]'),
    findCase: root.querySelector('[data-find-act="case"]'),
    findResults: root.querySelector(".reader-find-results"),
    findList: root.querySelector(".reader-find-list"),
    findSummary: root.querySelector(".reader-find-summary"),
    textStatus: root.querySelector(".reader-text-status"),
    statusPop: root.querySelector(".reader-text-status-pop"),
    detailBtn: root.querySelector('[data-status-act="detail"]'),
    statusSave: root.querySelector(".reader-ts-save"),
    statusSaveText: root.querySelector(".reader-ts-save > span"),
    statusSel: root.querySelector(".reader-ts-sel"),
    statusSelNum: root.querySelector('[data-stat="selNum"]'),
    statWord: root.querySelector('[data-stat="word"]'),
    statChar: root.querySelector('[data-stat="char"]'),
    statPara: root.querySelector('[data-stat="para"]'),
    statMin: root.querySelector('[data-stat="min"]'),
    spTotal: root.querySelector('[data-stat="spTotal"]'),
    spCjk: root.querySelector('[data-stat="spCjk"]'),
    spLatin: root.querySelector('[data-stat="spLatin"]'),
    spNum: root.querySelector('[data-stat="spNum"]'),
    spPunct: root.querySelector('[data-stat="spPunct"]'),
    spPara: root.querySelector('[data-stat="spPara"]'),
    spChars: root.querySelector('[data-stat="spChars"]'),
    spTime: root.querySelector('[data-stat="spTime"]'),
    spSelRow: root.querySelector(".reader-sp-sel"),
    spSel: root.querySelector('[data-stat="spSel"]'),
  };

  /* 选区气泡：挂在 root 上，位置按选区/批注的矩形算 */
  ui.notePop = makeBubble();
  ui.noteInput = ui.notePop.querySelector(".reader-note-input");
  ui.noteForm = ui.notePop.querySelector(".reader-note-form");
  ui.noteClose = ui.notePop.querySelector(".reader-note-close");
  ui.noteSwatches = ui.notePop.querySelector(".reader-note-swatches");
  ui.noteView = ui.notePop.querySelector(".reader-note-view");
  ui.noteViewText = ui.notePop.querySelector(".reader-note-view-text");
  ui.noteViewTime = ui.notePop.querySelector(".reader-note-view-time");
  root.append(ui.notePop);
  ui.notePop.addEventListener("pointerenter", cancelHoverClose);
  ui.notePop.addEventListener("pointerleave", () => scheduleHoverClose());
  ui.noteClose.addEventListener("click", () => hideNoteBubble());
  bindNoteResize();
  bindNoteDrag();

  /* 列表里右键一条批注的小菜单 */
  ui.noteMenu = document.createElement("div");
  ui.noteMenu.className = "reader-note-menu";
  ui.noteMenu.hidden = true;
  ui.noteMenu.innerHTML = `
    <button type="button" class="reader-note-menu-item" data-act="edit">编辑</button>
    <button type="button" class="reader-note-menu-item is-danger" data-act="remove">删除</button>`;
  root.append(ui.noteMenu);

  /* 批注多选工具条：和画布底部多选条同一套观感，挂在侧栏底部。
     >1 项才浮出；按钮沿用 canvas-selection-bar 的图标 + title 习惯。 */
  ui.noteSelBar = document.createElement("div");
  ui.noteSelBar.className = "reader-note-selbar";
  ui.noteSelBar.hidden = true;
  ui.noteSelBar.innerHTML = `
    <span class="reader-note-selcount" id="reader-note-selcount">已选 2 项</span>
    <span class="reader-note-selsep"></span>
    <button type="button" class="reader-note-selbtn" data-sel-act="all" title="全选" aria-label="全选">${ICONS.selectAll}</button>
    <button type="button" class="reader-note-selbtn" data-sel-act="clear" title="取消选择" aria-label="取消选择">${ICONS.clearSelect}</button>
    <span class="reader-note-selsep"></span>
    <button type="button" class="reader-note-selbtn is-danger" data-sel-act="delete" title="删除这些批注" aria-label="删除这些批注">${ICONS.trash}</button>`;
  ui.side.append(ui.noteSelBar);
  ui.noteSelBar.addEventListener("pointerdown", (e) => e.stopPropagation());
  ui.noteSelBar.addEventListener("contextmenu", (e) => e.preventDefault());
  ui.noteSelBar.addEventListener("click", onNoteSelBarClick);

  root.querySelector(".reader-exit").addEventListener("click", () => close());
  for (const btn of root.querySelectorAll('[data-act="side"]')) {
    btn.addEventListener("click", () => toggleSide());
  }
  root.querySelector('[data-act="prev"]').addEventListener("click", () => turnPage(-1));
  root.querySelector('[data-act="next"]').addEventListener("click", () => turnPage(1));
  /* 滚轮翻章已按用户要求停用：章首/章尾再滚不再自动翻页，翻章请用工具栏的
     上一章/下一章按钮。画布 wheel 处理里有 hasScrollableAncestor，正文滚动区
     还有余量时它不会碰画布，所以这里不拦也不会让画布误平移/缩放。
     onReaderWheel 及其状态变量保留但不绑定，方便日后需要时恢复（取消下行注释即可）。 */
  // root.addEventListener("wheel", onReaderWheel, { capture: true, passive: false });
  root.querySelector('[data-act="font-inc"]').addEventListener("click", () => stepSize(1));
  root.querySelector('[data-act="font-dec"]').addEventListener("click", () => stepSize(-1));
  root.querySelector('[data-act="theme"]').addEventListener("click", () => togglePop("theme"));
  root.querySelector('[data-act="font"]').addEventListener("click", () => togglePop("font"));
  root.querySelector('[data-act="paper"]').addEventListener("click", () => togglePop("paper"));
  root.querySelector('[data-act="edit"]').addEventListener("click", () => {
    if (editing) void exitEdit();
    else void enterEdit();
  });
  root.querySelector('[data-act="undo"]').addEventListener("click", () => stepHistory(-1, true));
  root.querySelector('[data-act="redo"]').addEventListener("click", () => stepHistory(1, true));

  /* 纯文本查找（方案 B）：顶部命令栏 + 结果列表 */
  root.querySelector('[data-act="find"]').addEventListener("click", () => toggleTextFind());
  ui.findInput.addEventListener("compositionstart", () => {
    if (textTools) textTools.composing = true;
  });
  ui.findInput.addEventListener("compositionend", () => {
    if (!textTools) return;
    textTools.composing = false;
    onFindQueryInput();
  });
  ui.findInput.addEventListener("input", () => {
    if (textTools?.composing) return;
    onFindQueryInput();
  });
  ui.findInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      stepFind(e.shiftKey ? -1 : 1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      stepFind(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      stepFind(-1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeTextFind({ restoreFocus: true });
    }
  });
  ui.findPrev.addEventListener("click", () => stepFind(-1));
  ui.findNext.addEventListener("click", () => stepFind(1));
  ui.findCase.addEventListener("click", () => {
    if (!textTools) return;
    textTools.caseSensitive = !textTools.caseSensitive;
    textTools.current = 0;
    textTools.remountKey = "";
    recomputeTextMatches({ resetCurrent: true });
    renderTextFindPresentation();
    if (textTools.open && textTools.query && textTools.fullReady && textTools.matches.length) {
      scrollToCurrentMatch(false);
    }
    ui.findInput.focus({ preventScroll: true });
  });
  root.querySelector('[data-find-act="close"]').addEventListener("click", () => closeTextFind({ restoreFocus: true }));
  ui.findList.addEventListener("click", (e) => {
    const row = e.target.closest(".reader-find-row");
    if (!row) return;
    setTextFindCurrent(Number(row.dataset.findIndex) || 0, { smooth: true, refocus: true });
  });
  /* 底部统计详情气泡：点按钮开合，点别处收起 */
  ui.detailBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!textTools) return;
    setTextDetailOpen(!textTools.detailOpen);
  });
  ui.statusPop.addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!textTools?.detailOpen) return;
      if (e.target instanceof Element && e.target.closest(".reader-text-status-pop, [data-status-act='detail']")) return;
      setTextDetailOpen(false);
    },
    true,
  );

  /* 左栏两个页签：目录 / 批注 */
  for (const tab of ui.tabs) {
    tab.addEventListener("click", () => {
      sideTabManual = true;
      setSideTab(tab.dataset.tab);
    });
  }
  /* 批注列表：单击跳到原文；双击改成在列表右侧弹浏览框（单击延迟一点，双击来了就取消）
     Ctrl/⌘+单击 = 多选切换，不跳转：追加/取消这一条，>1 项时底部浮出工具条。 */
  let noteJumpTimer = 0;
  ui.notesList.addEventListener("click", (e) => {
    const row = e.target.closest(".reader-note-row");
    if (!row?.dataset.id) return;
    const id = row.dataset.id;
    /* 多选：Ctrl/⌘ 点切换选中集合，绝不跳原文——跳转会把正文滚走，多行选到一半就乱了 */
    if (e.ctrlKey || e.metaKey) {
      clearTimeout(noteJumpTimer);
      noteJumpTimer = 0;
      noteToggleSelected(id);
      return;
    }
    /* 普通单击是单选：集合重置为这一条，工具条随之收起。
       选中态只由集合表达，hover 气泡碰不到它。 */
    if (noteView) {
      noteView.selectedIds.clear();
      noteView.selectedIds.add(id);
      syncNoteMulti();
    }
    clearTimeout(noteJumpTimer);
    noteJumpTimer = window.setTimeout(() => {
      noteJumpTimer = 0;
      void noteJump(id);
    }, 220);
  });
  ui.notesList.addEventListener("dblclick", (e) => {
    const row = e.target.closest(".reader-note-row");
    if (!row?.dataset.id) return;
    if (noteView?.selectedIds.size > 1) noteClearSelected();
    clearTimeout(noteJumpTimer);
    noteJumpTimer = 0;
    void noteOpenEditor(row.dataset.id, null, noteRectBesideList(row));
  });
  /* 右键一条：编辑 / 删除 */
  ui.notesList.addEventListener("contextmenu", (e) => {
    const row = e.target.closest(".reader-note-row");
    if (!row?.dataset.id) return;
    e.preventDefault();
    e.stopPropagation();
    openNoteMenu(row.dataset.id, e.clientX, e.clientY);
  });
  ui.noteMenu.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    const id = noteView?.menuId;
    const at = noteView?.menuAt;
    if (!act || !id) return;
    closeNoteMenu();
    if (act === "edit") void noteOpenEditor(id, at ? pointRect(at.x, at.y) : null);
    else if (act === "remove") {
      noteDelete(id);
      hideNoteBubble();
    }
  });
  /* 点别处 / Esc 都收掉菜单 */
  ui.noteMenu.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeNoteMenu();
    }
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!ui?.noteMenu || ui.noteMenu.hidden) return;
      if (e.target.closest?.(".reader-note-menu")) return;
      closeNoteMenu();
    },
    true,
  );
  /* 气泡里的动作：标记 / 复制 / 批注，就是一张普通菜单 */
  ui.notePop.addEventListener("click", (e) => {
    /* 先接色点：它不在 .reader-note-menu-item 上，别被下面的分支先吃掉 */
    const dot = e.target.closest(".reader-note-swatch");
    if (dot) {
      notePickColor(dot.dataset.color);
      return;
    }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "close") {
      hideNoteBubble();
      return;
    }
    if (act === "copy") {
      copyPlainText(noteView?.pending?.quote || "");
      hideNoteBubble();
      return;
    }
    if (act === "annotate") {
      openNoteForm();
      return;
    }
    if (act === "mark") {
      /* 标记是二级入口：在行右边展开四个颜色，跟画布右键菜单的二级一样向右弹。
         再点一次就收起，保持「同一颗按钮一开一关」的右键菜单手感 */
      if (markMenu()) {
        closeMarkMenu();
        setMarkExpanded(false);
        return;
      }
      openMarkMenu(ui.notePop.querySelector('[data-act="mark"]'), noteView?.color, (color) => {
        setMarkExpanded(false);
        noteCreate({ color });
      });
      setMarkExpanded(Boolean(markMenu()));
      return;
    }
  });
  /* 浏览态双击才切编辑态：单击只看看，不会误进输入框 */
  ui.noteView.addEventListener("dblclick", (e) => {
    const id = noteView?.viewingId;
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    void noteOpenEditor(id, pointRect(e.clientX, e.clientY));
  });
  ui.noteForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = ui.noteInput.value.trim();
    const id = noteView?.editingId;
    /* 颜色跟着当前选中的色点走：编辑既有批注时改色，和新建时选色是同一条路 */
    const color = noteView?.color || "yellow";
    if (id) {
      noteUpdate(id, { text, color });
      hideNoteBubble();
      return;
    }
    if (!text) {
      noteCreate({ color });
      return;
    }
    noteCreate({ text, color });
  });
  ui.noteInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      ui.noteForm.requestSubmit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      hideNoteBubble();
    }
  });
  /* 菜单里按 Esc 收二级色板，再按一次才收整张菜单 */
  ui.notePop.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !markMenu()) return;
    e.preventDefault();
    e.stopPropagation();
    closeMarkMenu();
    setMarkExpanded(false);
    ui.notePop.querySelector('[data-act="mark"]')?.focus();
  });
  /* 选完词松手才处理：拖选过程中不弹气泡 */
  ui.content.addEventListener("pointerup", (e) => {
    if (!active || editing) return;
    /* 批注编辑框开着时，正文的 pointerup 一律不处理：
       从编辑框输入框里按住往左拖、松手落到正文上，就会被当成「划选正文 → 折叠选区」，
       handleSelection 反手把编辑框关掉，像被手势划没了一样。
       用 noteFormOpen 而非 editingId —— 划词点「批注」进的编辑框没有 editingId。 */
    if (noteFormOpen()) return;
    if (kind === "ebook") return; /* 书页在帧里，另有一套 pointerdown/move/up */
    /* 气泡跟着松手的位置走，不跟选中文本的首尾走 */
    const at = { x: e.clientX, y: e.clientY };
    setTimeout(() => {
      /* 双击已批注的文字：只弹浏览框，不再弹标记气泡。
         dblOpened 由下面的 dblclick 处理置位，避免 setTimeout 反手把它收掉 */
      if (noteView?.dblOpened) {
        noteView.dblOpened = false;
        return;
      }
      handleSelection(at);
    }, 0);
  });
  /* 双击判定交给浏览器原生 dblclick：detail 自数会把「快速单击」误判成双击，
     导致单击时列表也被选中。这里只在真正双击时开浏览框。 */
  ui.content.addEventListener("dblclick", (e) => {
    if (!active || editing || !noteView) return;
    const hit = noteHitAtPoint(e.clientX, e.clientY);
    if (!hit.id) return;
    noteView.dblOpened = true;
    void noteOpenEditor(hit.id, null, hit.rect);
  });
  ui.content.addEventListener("pointermove", (e) => {
    if (!active || editing || !noteView) return;
    if (noteFormOpen()) return; /* 批注编辑框开着：正文不跟着做划词/hover */
    if (e.buttons) {
      cancelHoverClose();
      return;
    }
    if (ui.notePop.contains(e.target)) return;
    if (kind === "ebook") {
      hoverEbookAtPointer(e);
      return;
    }
    const now = performance.now();
    if (now - textHoverAt < 16) return;
    textHoverAt = now;
    const hit = noteHitAtPoint(e.clientX, e.clientY);
    if (hit.id) selectBodyHoverNote(hit.id);
    else clearBodyHoverSelection();
  });
  ui.content.addEventListener("pointerdown", () => {
    if (noteView?.hoverId) scheduleHoverClose(0);
  });
  ui.content.addEventListener("pointerleave", () => {
    ebookHoverSeq += 1;
    clearBodyHoverSelection();
    scheduleHoverClose();
  });
  bindEbookSelection();
  /* 点别处收起气泡（点气泡本身不算） */
  document.addEventListener("pointerdown", (e) => {
    /* 二级色板是挂在阅读层根上的，不在气泡里，得单独放行；
       里面点颜色由它自己的 click 收起，这里别抢。 */
    if (e.target.closest?.(".reader-note-mark-menu")) return;
    /* 标记按钮本身留给 click 做「再点一次收起」的开关，别在这里提前关掉；
       其余任何位置——包括气泡里的「批注/复制」——先把二级菜单收掉 */
    if (markMenu() && !e.target.closest?.('[data-act="mark"]')) {
      closeMarkMenu();
      setMarkExpanded(false);
    }
    if (!noteView || ui.notePop.hidden) return;
    if (ui.notePop.contains(e.target)) return;
    /* 让 pointerup 的选区处理先跑完：点正文再判定要不要收起 */
    if (e.target.closest?.(".reader-content")) return;
    hideNoteBubble();
  }, true);

  /* 点工具栏和弹层以外的地方收起选项 */
  document.addEventListener("pointerdown", (e) => {
    if (!ui?.pop || ui.pop.hidden) return;
    if (ui.tools.contains(e.target)) return;
    ui.pop.hidden = true;
  }, true);

  /* 批注多选后点列表/工具条以外的地方：取消选中、收起工具条。
     用冒泡阶段——工具条自己 stopPropagation 了 pointerdown，点它不会走到这里；
     且 pointerdown 早于正文 pointerup/click 里的「点已批注文字设单选」，
     两者不冲突（先清空，正文再按需设上）。hover 不触发 pointerdown，不受影响。 */
  document.addEventListener("pointerdown", (e) => {
    if (!noteView?.selectedIds?.size) return;
    /* 这些区域点完由各自的 click 处理，别在这里提前清掉选中 */
    if (e.target.closest?.(
      ".reader-note-row, .reader-note-menu, .dialog-mask, .ctx-menu, .color-pop"
    )) return;
    noteClearSelected();
  });

  bindSideResize();
  setReaderTheme("follow");
  setReaderFont(DEFAULT_READER_FONT);
  return true;
}

/* 目录右侧那条线可左右拖，调目录宽度；范围 160–420px，退屏不越界 */
function bindSideResize() {
  const handle = root.querySelector(".reader-side-resize");
  if (!handle) return;
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = ui.side.getBoundingClientRect().width;
    handle.setPointerCapture(e.pointerId);
    root.classList.add("is-resizing");
    const move = (ev) => {
      const w = Math.min(420, Math.max(160, startW + (ev.clientX - startX)));
      root.style.setProperty("--reader-side-w", `${Math.round(w)}px`);
      /* 工具条计数文案随侧栏宽度切换（窄态缩短），避免被裁 */
      refreshNoteSelBar();
    };
    const up = (ev) => {
      root.classList.remove("is-resizing");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      try { handle.releasePointerCapture(ev.pointerId); } catch {}
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
}

/* 批注编辑弹框：拖四边/四角改整块大小，输入框自己不提供 resize 手柄。
   left/top 与 placeBubble 同一套坐标系（offsetParent 相对），拖完不重排位置。 */
function bindNoteResize() {
  const pop = ui?.notePop;
  if (!pop) return;
  const MIN_W = 260;
  const MIN_H = 150;
  for (const handle of pop.querySelectorAll(".reader-note-resize")) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || ui.noteForm.hidden) return;
      e.preventDefault();
      e.stopPropagation();
      const dir = handle.dataset.dir || "";
      const east = dir.includes("e");
      const west = dir.includes("w");
      const south = dir.includes("s");
      const north = dir.includes("n");
      const x0 = e.clientX;
      const y0 = e.clientY;
      const w0 = pop.offsetWidth;
      const h0 = pop.offsetHeight;
      const left0 = parseFloat(pop.style.left) || 0;
      const top0 = parseFloat(pop.style.top) || 0;
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const base = (pop.offsetParent || document.body).getBoundingClientRect();
        const maxW = Math.max(MIN_W, Math.min(620, window.innerWidth - 16));
        const maxH = Math.max(MIN_H, window.innerHeight - 16);
        let w = Math.max(MIN_W, Math.min(maxW, w0 + (east ? ev.clientX - x0 : west ? x0 - ev.clientX : 0)));
        let h = Math.max(MIN_H, Math.min(maxH, h0 + (south ? ev.clientY - y0 : north ? y0 - ev.clientY : 0)));
        let left = west ? left0 + w0 - w : left0;
        let top = north ? top0 + h0 - h : top0;
        /* 贴边时把整块推回可视区，别让把手拖出屏幕 */
        const absLeft = base.left + left;
        const absTop = base.top + top;
        if (absLeft < 8) left += 8 - absLeft;
        if (absTop < 8) top += 8 - absTop;
        if (absLeft + w > window.innerWidth - 8) left -= absLeft + w - (window.innerWidth - 8);
        if (absTop + h > window.innerHeight - 8) top -= absTop + h - (window.innerHeight - 8);
        pop.style.width = `${Math.round(w)}px`;
        pop.style.height = `${Math.round(h)}px`;
        pop.style.left = `${Math.round(left)}px`;
        pop.style.top = `${Math.round(top)}px`;
      };
      const up = (ev) => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        try { handle.releasePointerCapture(ev.pointerId); } catch {}
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }
}

/* 批注编辑框：按住表单空白处拖动整块。输入框、按钮、色点和边框缩放手柄
   都保留原行为；只有真正落在空白上的 pointerdown 才进入移动。 */
function bindNoteDrag() {
  const pop = ui?.notePop;
  if (!pop) return;
  const interactive = "button, textarea, input, select, a, [contenteditable='true'], .reader-note-resize";
  pop.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || ui.noteForm.hidden) return;
    if (e.target.closest?.(interactive)) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const left0 = parseFloat(pop.style.left) || 0;
    const top0 = parseFloat(pop.style.top) || 0;
    pop.classList.add("is-dragging");
    pop.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const base = (pop.offsetParent || document.body).getBoundingClientRect();
      let left = left0 + ev.clientX - x0;
      let top = top0 + ev.clientY - y0;
      const absLeft = base.left + left;
      const absTop = base.top + top;
      if (absLeft < 8) left += 8 - absLeft;
      if (absTop < 8) top += 8 - absTop;
      if (absLeft + pop.offsetWidth > window.innerWidth - 8) {
        left -= absLeft + pop.offsetWidth - (window.innerWidth - 8);
      }
      if (absTop + pop.offsetHeight > window.innerHeight - 8) {
        top -= absTop + pop.offsetHeight - (window.innerHeight - 8);
      }
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    };
    const up = (ev) => {
      pop.classList.remove("is-dragging");
      pop.removeEventListener("pointermove", move);
      pop.removeEventListener("pointerup", up);
      pop.removeEventListener("pointercancel", up);
      try { pop.releasePointerCapture(ev.pointerId); } catch {}
    };
    pop.addEventListener("pointermove", move);
    pop.addEventListener("pointerup", up);
    pop.addEventListener("pointercancel", up);
  });
}

/* 主题 / 字体的选项，点图标后在工具栏左侧弹出 */
function togglePop(kind) {
  if (!ui?.pop) return;
  const same = ui.pop.dataset.kind === kind && !ui.pop.hidden;
  ui.pop.textContent = "";
  ui.pop.hidden = same;
  if (same) return;
  ui.pop.dataset.kind = kind;
  /* 定位：纸张菜单浮在工具栏左侧、顶部与纸张尺寸按钮对齐；
     主题/字体维持工具栏左侧垂直居中（走 CSS 默认）。按钮会随显隐挪位，
     所以用 offsetTop 动态取，不能写死。 */
  if (kind === "paper") {
    const anchor = ui.tools?.querySelector('[data-act="paper"]');
    ui.pop.style.top = anchor ? `${anchor.offsetTop}px` : "50%";
    ui.pop.style.transform = "none";
  } else {
    ui.pop.style.removeProperty("top");
    ui.pop.style.removeProperty("transform");
  }
  let list, current, apply;
  if (kind === "theme") {
    list = READER_THEMES;
    current = root.dataset.readerTheme || "follow";
    apply = setReaderTheme;
  } else if (kind === "font") {
    list = READER_FONTS.map(([id, label]) => [id, label]);
    current = root.dataset.readerFont || DEFAULT_READER_FONT;
    apply = setReaderFont;
  } else if (kind === "paper") {
    list = READER_PAPER_MODES;
    current = host?.paperMode === "full" ? "full" : "a4";
    apply = setPaperMode;
  } else {
    return;
  }
  for (const [id, label] of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.classList.toggle("is-active", id === current);
    b.addEventListener("click", () => {
      apply(id);
      ui.pop.hidden = true;
    });
    ui.pop.append(b);
  }
}

/* ---------- 对外 ---------- */
export function initReader(deps) {
  ctx = deps || {};
  ensureRoot();
  /* 平时阅读模式吞掉所有按键：只能点右上角退出，Esc 不生效。
     编辑态例外——按键归编辑器自己，只把撤销/重做/保存/退出这几组接管过来 */
  const swallow = (e) => {
    if (!active) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = String(e.key || "").toLowerCase();
    if (textToolsSupported()) {
      if (mod && !e.altKey && !e.shiftKey && key === "f") {
        e.preventDefault();
        e.stopPropagation();
        openTextFind({ focus: true });
        return;
      }
      if (e.key === "Escape" && textTools?.open) {
        e.preventDefault();
        e.stopPropagation();
        closeTextFind({ restoreFocus: true });
        return;
      }
      if (e.key === "Escape" && textTools?.detailOpen) {
        e.preventDefault();
        e.stopPropagation();
        setTextDetailOpen(false);
        return;
      }
      /* 查找栏 / 底部统计条里的输入框和按钮自己处理按键，别被阅读层的全局吞键盖掉 */
      if (e.target instanceof Element && e.target.closest(".reader-find, .reader-text-status, .reader-text-status-pop")) {
        return;
      }
    }
    /* 批注输入框这类输入元素：按键归它自己，捕获阶段别吞（否则连数字都打不出来）。
       正文的原地编辑另算，它要接管撤销/保存 */
    const field =
      e.target instanceof Element
        ? e.target.closest("textarea, input, select, [contenteditable=''], [contenteditable='true']")
        : null;
    if (field && !(editing && edit)) return;
    if (editing && edit) {
      if (mod && key === "z") {
        e.preventDefault();
        e.stopPropagation();
        stepHistory(e.shiftKey ? 1 : -1);
        return;
      }
      if (mod && key === "y") {
        e.preventDefault();
        e.stopPropagation();
        stepHistory(1);
        return;
      }
      if (mod && key === "s") {
        e.preventDefault();
        e.stopPropagation();
        void flushEdit();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        void exitEdit();
        return;
      }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener("keydown", swallow, true);
  document.addEventListener("keyup", (e) => {
    if (!active) return;
    if (editing) return;
    if (e.target instanceof Element && e.target.closest(".reader-find, .reader-text-status, .reader-text-status-pop")) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  /* 设置窗口改的是全局主题：阅读层 follow 模式的背景会跟着变，但书页正文在 iframe 里，
     CSS 变量进不去，得补发一次颜色——否则要等切章触发 iframe load 才刷新。
     themechange 派发时变量已 setProperty，等一帧再读更稳，避免拿到旧的计算值。 */
  document.addEventListener("themechange", () => {
    if (!active || kind !== "ebook") return;
    requestAnimationFrame(() => {
      if (active) syncEbookTheme();
    });
  });
}

export function readerActive() {
  return active;
}

/* 调试用：问书页帧要一份体检（正文长度、批注列表里几条、各自找没找到、挂了哪些 highlight）。
    父层拿不到帧里的 DOM，这是唯一能看见「帧里到底发生了什么」的路 */
let ebookProbe = null;
let probeSeq = 0;

function probeEbookFrame() {
  const frame = noteEbookFrame();
  if (!frame) return;
  frame.contentWindow?.postMessage({ type: "workbench:ebook-probe", id: `probe-${++probeSeq}` }, "*");
}

/* 调试用：把一条批注直接写进这本书（跳过划词），给 MCP 做端到端验证。
    只走和真实操作同一条路：noteCommit → 内存 item + 排存盘 + 推帧。 */
export function readerDebugNote({ quote = "", text = "", color = "yellow", pos = 0 } = {}) {
  if (!active || !noteView || kind !== "ebook") throw new Error("当前不在电子书阅读态");
  if (!quote) throw new Error("quote 不能为空");
  const now = Date.now();
  const note = {
    id: noteId(),
    quote: String(quote),
    anchor: { pos: Number(pos) || 0, chapter: noteChapter() ?? 0 },
    text: String(text || ""),
    color: noteColor(color),
    created: now,
    updated: now,
  };
  noteCommit([...noteView.list, note]);
  return { id: note.id, notes: noteView.list.length };
}

/* 调试用：把阅读态此刻的批注状态摊平成一份扁平数据，给 MCP 的 ui_inspect 取。
    帧里画没画高亮，父层自己看不见（跨进程 iframe 拿不到 CSS.highlights），
    那就把「帧回报了什么」如实报出来，别让人靠猜。 */
export function readerDebug() {
  if (!active) return null;
  const frame = noteEbookFrame();
  /* 顺手踢一次帧内体检：帧的回答要过一条消息，本次读的是上一次的、下一次读的才是刚才这次 */
  probeEbookFrame();
  return {
    active,
    kind,
    probe: ebookProbe,
    view: noteView
      ? {
          notes: noteView.list.length,
          painted: noteView.painted instanceof Map ? [...noteView.painted.keys()] : noteView.painted,
          missing: noteView.missing || [],
          index: noteView.index ? noteView.index.text.length : null,
          ids: noteView.list.map((n) => n.id),
        }
      : null,
    frame: frame
      ? {
          /* 沙箱书帧的 contentDocument 从父层读永远是 null；用书页自己维护的就绪标记 */
          ready: Boolean(frame.__ebookReady) || frame.contentDocument !== null,
          src: (frame.getAttribute("srcdoc") || "").length,
          height: frame.getBoundingClientRect().height,
        }
      : null,
    highlight: {
      api: typeof window.Highlight,
      css: Boolean(window.CSS?.highlights),
    },
    textParts: kind === "text" && textState ? {
      count: textState.parts?.length || 0,
      firstByte: textState.parts?.[0]?.from ?? null,
      lastByte: textState.parts?.[textState.parts.length - 1]?.to ?? null,
      size: textState.size || 0,
      hint: noteLoadedHint(),
    } : null,
    epubNotesQuotes: (notesOf(host) || []).map((n) => ({
      id: n.id,
      color: n.color,
      chapter: n.anchor?.chapter ?? null,
      quote: String(n.quote || "").slice(0, 40),
    })),
  };
}

export function canRead(item) {
  return Boolean(kindOf(item));
}

export function openReader(item, itemEl) {
  if (active || !item || !ensureRoot()) return false;
  const k = kindOf(item);
  if (!k) return false;

  /* 封面态在块里只有一张书封、没有正文。这里临时把这块摊开，让正文卡照常建出来，
     再按老办法搬进查看层；退出时收起标记并重建书封，正文连同 pdf.js 文档、
     书页 iframe 一起被丢掉，画布上不留负担。
     关键是：绝不动块上的 view —— 文件面板的 view 永远是 cover，内容态只在
     阅读层这一瞬存在。__readerOpen 是纯运行时标记，保存时会被剥掉。 */
  const wasCover = k !== "text";
  if (wasCover) {
    item.__readerOpen = true;
    ctx?.refreshFileBlock?.(item);
    itemEl = itemEls.get(item.id) || itemEl;
  }

  /* 文本类另起分块容器（面板那份只截了开头），其余类型搬原有的正文 */
  const isVirtual = k === "text";
  const el = isVirtual ? null : bodyOf(itemEl, k);
  if (!isVirtual && !el) {
    /* 懒挂载的正文还没建：逼它现在建一次（双击的块一定在视野内） */
    itemEl?.__mountBody?.();
    const retry = isVirtual ? null : bodyOf(itemEl, k);
    if (!retry) {
      if (wasCover) {
        item.__readerOpen = false;
        ctx?.refreshFileBlock?.(item);
      }
      showToast("正文还没加载好，稍等一下再试");
      return false;
    }
  }
  const anchor = captureAnchor();
  active = true;
  host = item;
  hostEl = itemEl;
  bodyEl = isVirtual ? null : (el || bodyOf(itemEl, k));
  kind = k;
  /* 记着进来前是封面态，退出时要折回去 */
  tempOpened = wasCover;

  /* 每次进来目录都先展开，上次收起的状态不带着走；
     纯文本这类没有目录的，buildToc 会立刻把整条栏收掉 */
  root.classList.remove("is-side-hidden", "no-toc");
  ui.sideOpen?.classList.remove("is-on");
  sideManualHidden = false;
  tocPending = false;
  sideTabManual = false;
  sideTabDefaultDone = false;
  if (ui?.tocTab) ui.tocTab.hidden = false;
  ui.pop.hidden = true;
  /* 阅读态不该接着显示上次编辑留下的「已保存」 */
  setSaveState("", "ok");
  root.hidden = false;
  document.body.classList.add("is-reading");
  resetTextTools();

  if (isVirtual) {
    mountTextBody(item, clamp(Number(item.readFrac) || 0, 0, 1));
  } else {
    moveBodyIntoReader();
    /* 正文搬进阅读层后脱离了画布 world，那里挂的滚动监听听不到这里。
       在阅读层 root 上单独初始化一份（幂等），滚到哪才记得回块上——
       否则只有章节号存得住，章内进度每次重开都丢。 */
    ctx?.initScrollMemory?.(root);
    applyAnchor(anchor);
  }
  /* 只有文本类文件给编辑按钮；PDF/EPUB/DOCX 是只读的 */
  paintEditChrome(false);
  /* 先把这块自己的字体主题接过来，再刷样式，否则会闪一下默认配色 */
  restoreReaderLook();
  applyReaderStyle();
  paintSizeHints();
  /* 标出当前看的是什么：markdown 没有「页」，也没有「选字体」可言，
     翻页和字体两个按钮在样式表里按这个标记藏掉 */
  root.dataset.readerKind = kind === "text" && isMarkdownItem(host) ? "md" : kind || "";
  setupTextToolsForOpen();
  /* EPUB 正文在 iframe 里：等它装载完把主题色和字体补进去（字号由原有的 load 钩子发） */
  if (kind === "ebook") {
    bindEbookFrame();
    /* 阅读态的滚动脱离了画布 world 的监听，自己记章内进度——
       否则重开只能回到章节开头，读到这里的位置每次都丢 */
    const sc = scrollOf(bodyEl, "ebook");
    if (sc) {
      let ebookTimer = 0;
      sc.addEventListener(
        "scroll",
        () => {
          clearTimeout(ebookTimer);
          ebookTimer = window.setTimeout(() => ebookRecordProgress(sc), 240);
        },
        { passive: true },
      );
    }
  }
  void buildToc();
  startNotes();
  return true;
}

/* 书页每换一章都会重建 iframe 文档，load 每次都补一次主题和字体，
   否则翻章之后又变回默认的纸色 */
function bindEbookFrame() {
  const frame = bodyEl?.querySelector("iframe.canvas-ebook-page");
  if (!frame) return;
  const apply = () => {
    syncEbookTheme();
    frame.contentWindow?.postMessage({ type: "workbench:ebook-font", px: currentSize() }, "*");
    frame.contentWindow?.postMessage({ type: "workbench:ebook-font-family", family: fontFamilyOf(root?.dataset.readerFont || DEFAULT_READER_FONT) }, "*");
    /* 批注也得在这里补一次：startNotes() 里的 pushEbookNotes() 只对「此刻已经在文档里」的帧有效。
       从书卡进阅读态时帧才挂上去，消息发出去时帧里还没有监听器，丢得无声无息——
       结果列表有了、正文一条高亮都没有。load 每次换章都会再来，正好也覆盖翻章重建文档。 */
    pushEbookNotes();
  };
  if (frame.__readerThemeHandler) frame.removeEventListener("load", frame.__readerThemeHandler);
  frame.__readerThemeHandler = apply;
  frame.addEventListener("load", apply);
  apply();
}

/* ---------- 划线 / 批注 ----------
 * 锚点与绘制都在 reader-notes.js；这里管三件事：
 *   1. 选完词把锚点记下来（TXT/MD 直接读选区，EPUB 等帧里把选区发上来）；
 *   2. 批注写回块上的 notes 字段（走 scheduleItemsSave，跟阅读进度同一条路）；
 *   3. 左栏列表、跳回原文、点高亮改/删。
 * PDF 没有文字层，一期不做。
 */
const NOTE_KINDS = new Set(["text", "ebook"]);

function noteSupported() {
  /* Markdown 明确不支持批注 */
  if (isMarkdownItem(host)) return false;
  return NOTE_KINDS.has(kind) && !!(kind === "ebook" ? bodyEl : textState?.bodyEl);
}

/* 正文里可以划线的那个节点：TXT/MD 是搬进来的正文，EPUB 在 iframe 里由帧自己算偏移 */
function noteScope() {
  if (kind !== "text") return null;
  return textState?.bodyEl || null;
}

function noteChapter() {
  if (kind !== "ebook") return undefined;
  return Number(agentOf("ebook")?.state?.chapter) || 0;
}

function noteEbookFrame() {
  return kind === "ebook" ? bodyEl?.querySelector("iframe.canvas-ebook-page") || null : null;
}

function ebookRectToScreen(frame, box) {
  if (!frame || !box) return null;
  const base = frame.getBoundingClientRect();
  const x = Number(box.x || 0);
  const y = Number(box.y || 0);
  return {
    left: base.left + x,
    right: base.left + x + Number(box.w || 0),
    top: base.top + y,
    bottom: base.top + y + Number(box.h || 0),
    width: Number(box.w || 0),
    height: Number(box.h || 0),
  };
}

async function ebookNoteRect(id, frame = noteEbookFrame()) {
  if (!id || !frame) return null;
  const box = await askFrame("workbench:ebook-note-rect", { id });
  return ebookRectToScreen(frame, box);
}

/* 帧里换了章就重建文档，高亮得重新推一遍 */
function pushEbookNotes() {
  const frame = noteEbookFrame();
  if (!frame || !noteView) return;
  /* 帧换了章要重画：当前章的批注先标成「未校验」（留在 Map 里），等帧回报再判失联。
     不能从 Map 里删——列表把「Map 里没有」当成失联，删掉会闪一下「原文已变」。 */
  const chapter = noteChapter();
  for (const note of noteView.list || []) {
    const nc = Number(note.anchor?.chapter);
    if ((!Number.isFinite(nc) || nc === chapter) && noteView.painted instanceof Map) {
      noteView.painted.set(note.id, {});
    }
  }
  noteRenderPanel();
  frame.contentWindow?.postMessage(
    { type: "workbench:ebook-notes", notes: noteView.list },
    "*",
  );
}

/* 问帧要个答案：书页是跨进程的，坐标、偏移、点了哪条都只能发消息问
   每个请求带 id，回包对上号就兑现；帧没起来就超时给 null，不让人等在这儿 */
let ebookAsk = 0;
const ebookAnswers = new Map();

function askFrame(type, payload) {
  const frame = noteEbookFrame();
  if (!frame?.contentWindow) return Promise.resolve(null);
  const id = `r${(ebookAsk += 1)}`;
  return new Promise((resolve) => {
    ebookAnswers.set(id, resolve);
    frame.contentWindow.postMessage({ type, id, ...payload }, "*");
    window.setTimeout(() => {
      if (ebookAnswers.delete(id)) resolve(null);
    }, 1500);
  });
}

function answerFrame(id, value) {
  const fn = ebookAnswers.get(id);
  if (!fn) return;
  ebookAnswers.delete(id);
  fn(value);
}

/* 让书页把「选中」清掉：帧里的那块蓝底是它自己画的，父层删不掉 */
function clearEbookSelection() {
  const frame = noteEbookFrame();
  if (!frame) return;
  frame.contentWindow?.postMessage({ type: "workbench:ebook-sel-clear" }, "*");
}

/* 书页划词：帧不接鼠标（滚轮、拖动都归外层），所以外层自己数着手指，
   把坐标发进去问「这是第几个字」，再让帧按字偏移画高亮。
   一条手势里最多每 80ms 问一次，松手时用最后一次的结果。 */
function bindEbookSelection() {
  let drag = null;
  let lastAt = 0;

  /* 点阅读层里除书页、气泡以外的地方（页边、目录、工具栏）也把选中收掉：
     帧里的选区是帧自己画的蓝底，父层这一下只能请它自己清 */
  const shell = ui.notePop?.parentElement;
  shell?.addEventListener(
    "pointerdown",
    (e) => {
      if (kind !== "ebook" || !noteView) return;
      if (e.target.closest?.(".reader-note-pop")) return;
      if (noteFormOpen()) return; /* 批注编辑框开着：别处按下不收起它 */
      const frame = noteEbookFrame();
      if (frame && inside(e, frame.getBoundingClientRect())) return;
      if (noteView.pending) hideNoteBubble();
      clearEbookSelection();
    },
    true,
  );

  const inside = (point, rect) =>
    point.clientX >= rect.left &&
    point.clientX <= rect.right &&
    point.clientY >= rect.top &&
    point.clientY <= rect.bottom;

  ui.content.addEventListener("pointerdown", (e) => {
    if (kind !== "ebook" || !noteView || editing) return;
    if (noteFormOpen()) return; /* 批注编辑框开着：书页不接手势、也不关气泡 */
    const frame = noteEbookFrame();
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (!inside(e, rect)) return;
    drag = { rect, anchor: -1, focus: -1, x0: e.clientX, y0: e.clientY, moved: false, last: null };
    hideNoteBubble();
    /* 书页里的蓝底块是帧自己画的，父层点别处清不掉，得让它自己清 */
    clearEbookSelection();
  });

  ui.content.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) < 6) return;
    drag.moved = true;
    const now = Date.now();
    if (now - lastAt < 80) return;
    lastAt = now;
    const x = e.clientX - drag.rect.left;
    const y = e.clientY - drag.rect.top;
    const at = { x, y };
    void (async () => {
      if (drag.anchor < 0) {
        drag.anchor = await askFrame("workbench:ebook-caret", at);
        if (drag.anchor == null || drag.anchor < 0) {
          drag = null;
          return;
        }
      }
      const focus = await askFrame("workbench:ebook-caret", at);
      if (!drag || focus == null || focus < 0) return;
      drag.focus = focus;
      if (drag.anchor === focus) return;
      const sel = await askFrame("workbench:ebook-sel", { a: drag.anchor, b: focus });
      if (sel) drag.last = sel;
    })();
  });

  ui.content.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const current = drag;
    drag = null;
    void (async () => {
      if (!current.moved) {
        /* 单击：命中批注就左栏选中这条（不弹框）；悬停预览由 pointermove 管，
           双击直接进编辑。
           pointerdown 那一下已经 hideNoteBubble 清过选中，这里重新设上。 */
        const off = await askFrame("workbench:ebook-caret", {
          x: e.clientX - current.rect.left,
          y: e.clientY - current.rect.top,
        });
        if (off != null && off >= 0) {
          const hit = await askFrame("workbench:ebook-note-hit", { off });
          if (hit?.id) {
            /* 正文里真实点击已批注文字 = 显式单选，和列表单击同一语义 */
            noteView.selectedIds.clear();
            noteView.selectedIds.add(hit.id);
            syncNoteMulti();
          }
        }
        clearEbookSelection();
        return;
      }
      const sel = current.last || (await askFrame("workbench:ebook-sel", { a: current.anchor, b: current.focus }));
      if (!sel || !String(sel.quote || "").trim()) {
        noteEbookFrame()?.contentWindow?.postMessage({ type: "workbench:ebook-sel-clear" }, "*");
        return;
      }
      noteView.pending = {
        quote: sel.quote,
        prefix: sel.prefix || "",
        suffix: sel.suffix || "",
        pos: Number(sel.pos) || 0,
        /* 拖选时 x0/y0 是按下位置；气泡要落在松手的位置 */
        rect: pointRect(e.clientX, e.clientY),
      };
      noteView.editingId = null;
      noteView.viewingId = null;
      noteView.selectedIds.clear(); /* 重新划词：左栏取消上一批注的选中 */
      syncNoteMulti();
      ui.noteInput.value = "";
      ui.noteForm.hidden = true;
      if (ui.noteView) ui.noteView.hidden = true;
      resetNoteMenu();
      fillSwatches(ui.noteSwatches, noteView.color);
      placeBubble(ui.notePop, noteView.pending.rect, ui.content);
    })();
  });
  /* EPUB 双击：帧不接鼠标，dblclick 落在父层的 ui.content 上，
     这里问帧有没有批注，有就直接打开编辑框。 */
  ui.content.addEventListener("dblclick", (e) => {
    if (!noteView || editing) return;
    const frame = noteEbookFrame();
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
    void (async () => {
      const off = await askFrame("workbench:ebook-caret", {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
      if (off == null || off < 0) return;
      const hit = await askFrame("workbench:ebook-note-hit", { off });
      if (hit?.id) {
        const noteRect =
          ebookRectToScreen(frame, hit.rect) || (await ebookNoteRect(hit.id, frame));
        await noteOpenEditor(hit.id, null, noteRect);
      }
    })();
  });
}

function setSideTab(which) {
  /* 目录页签被隐藏（无目录文件）时，任何切到目录的请求都落到批注 */
  const want = which === "notes" || (which === "toc" && ui?.tocTab?.hidden) ? "notes" : "toc";
  for (const tab of ui.tabs || []) tab.classList.toggle("is-on", tab.dataset.tab === want);
  const showNotes = want === "notes";
  ui.toc.hidden = showNotes;
  ui.tocEmpty.hidden = true;
  ui.notesList.hidden = !showNotes;
  root.dataset.sideTab = want;
  /* 切到批注时把栏展开：空白栏是点不出来的 */
  if (showNotes) {
    root.classList.remove("is-side-hidden", "no-toc");
    sideManualHidden = false;
    ui.sideOpen?.classList.remove("is-on");
  } else {
    refreshSide();
  }
  refreshNoteSelBar();
}

/* 左栏什么时候该露出来：有目录，或者有批注 */
function refreshSide() {
  if (!root) return;
  const hasToc = (ui?.toc?.childElementCount || 0) > 0;
  const hasNotes = (noteView?.list?.length || 0) > 0;
  const show = hasToc || hasNotes;
  root.classList.toggle("no-toc", !show);
  if (!show) {
    root.classList.add("is-side-hidden");
    sideManualHidden = false;
    ui?.sideOpen?.classList.remove("is-on");
    return;
  }
  /* 有内容才恢复展开；但用户自己收起的不能因为翻页重建目录就弹回来 */
  if (sideManualHidden || !root.classList.contains("is-side-hidden")) return;
  root.classList.remove("is-side-hidden");
  ui?.sideOpen?.classList.remove("is-on");
}

function noteRenderPanel() {
  if (!ui?.notesList) return;
  const list = noteView?.list || [];
  const activeId = noteSinglePick();
  /* 纯文本按块续读：还没读到的那一段，批注自然量不到，不等于原文被改了。
     txt 未读完时把「原文已变」换成「未加载」，免得整张目录看着像坏了。 */
  const lostLabel = kind === "text" && textState && !textState.done ? "未加载" : "原文已变";
  renderNoteList(ui.notesList, null, orderedNotes(list), noteView?.painted, activeId, lostLabel);
  for (const row of ui.notesList.querySelectorAll(".reader-note-row")) {
    row.addEventListener("pointerenter", () => {
      if (!row.dataset.id) return;
      void showHoverViewer(row.dataset.id, null, noteRectBesideList(row));
    });
    row.addEventListener("pointerleave", () => scheduleHoverClose());
  }
  if (ui.badge) {
    ui.badge.textContent = String(list.length);
    ui.badge.hidden = list.length === 0;
  }
  if (root?.dataset.sideTab === "notes") ui.notesList.hidden = false;
  /* 列表重建后恢复多选态：行是复制复用的，is-selected/勾选框会在 syncNoteMulti 里补回 */
  syncNoteMulti();
  refreshSide();
}

/* 纯文本分块读：正文进度是字节比例，批注 pos 是字符量级，
   两边刻度不同但单调一致。按 (readFrac × 批注 pos 区间) 找最近的一条，
   让左栏批注列表跟着正文走；用户自己翻批注栏时暂停一会儿，不跟他抢。 */
let noteFollowPausedUntil = 0;
let noteFollowProgrammatic = false;
function noteFollowCurrent() {
  if (kind !== "text" || !noteView || !ui?.notesList || ui.notesList.hidden) return;
  const st = textState;
  if (!st?.size || !st.item) return;
  if (!ui.notesList.dataset.followBound) {
    ui.notesList.dataset.followBound = "1";
    ui.notesList.addEventListener("scroll", () => {
      if (!noteFollowProgrammatic) noteFollowPausedUntil = performance.now() + 3000;
    }, { passive: true });
  }
  if (performance.now() < noteFollowPausedUntil) return;
  const notes = noteView.list || [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of notes) {
    const p = Number(n.anchor?.pos);
    if (!Number.isFinite(p)) continue;
    lo = Math.min(lo, p);
    hi = Math.max(hi, p);
  }
  if (!(lo <= hi)) return;
  const target = lo + clamp(Number(st.item.readFrac) || 0, 0, 1) * (hi - lo);
  let best = null;
  let bestD = Infinity;
  for (const n of notes) {
    const p = Number(n.anchor?.pos);
    if (!Number.isFinite(p)) continue;
    const d = Math.abs(p - target);
    if (d < bestD) { bestD = d; best = n; }
  }
  if (!best) return;
  const row = [...ui.notesList.querySelectorAll(".reader-note-row")]
    .find((el) => el.dataset.id === best.id);
  if (!row) return;
  const listBox = ui.notesList.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  const margin = 24;
  if (box.top >= listBox.top + margin && box.bottom <= listBox.bottom - margin) return;
  noteFollowProgrammatic = true;
  ui.notesList.scrollTop = Math.max(0, ui.notesList.scrollTop + box.top - listBox.top - margin);
  requestAnimationFrame(() => { noteFollowProgrammatic = false; });
}

/* 只切选中态，不重建整张批注列表。悬停预览会频繁开关，
   几百条批注时每次都重排列表会让弹框明显慢半拍。 */
/* 选中态唯一来源：selectedIds。单选(集合仅 1 条)给 is-active，多条交给
   syncNoteMulti 的 is-selected。hover 气泡改写的 selectedId/viewingId/editingId
   一概不参与高亮——鼠标划到哪条都不影响选中态。 */
function noteSinglePick() {
  if (!noteView || noteView.selectedIds.size !== 1) return null;
  return [...noteView.selectedIds][0] || null;
}

function syncNoteSelection() {
  if (!ui?.notesList) return;
  /* 高亮锚点只从选中集合取（集合仅 1 条时那条）；>1 条由 syncNoteMulti 的
     is-selected 表达。hover 气泡不再调本函数，选中态不受鼠标位置影响。 */
  const activeId = noteSinglePick();
  for (const row of ui.notesList.querySelectorAll(".reader-note-row")) {
    row.classList.toggle("is-active", row.dataset.id === activeId);
  }
}

/* ---------- 批注多选 ----------
   和画布块多选同一套语言：Ctrl/⌘+点击追加，>1 项底部浮出工具条。
   selectedIds 只装当前还存在的批注 id；列表重建、批注删除后都要过一遍
   syncNoteMulti() 把集合里失效的 id 摘掉并重画状态。 */
function noteToggleSelected(id) {
  if (!noteView) return;
  /* 单选时单击已把那条放进集合，这里直接 toggle 即可——A 天然保留，
     不需要任何"锚点交接"。hover 从不写集合，读到的永远是显式选中的项。 */
  const set = noteView.selectedIds;
  if (set.has(id)) set.delete(id);
  else set.add(id);
  syncNoteMulti();
}

function noteClearSelected() {
  if (!noteView) return;
  noteView.selectedIds.clear();
  syncNoteMulti();
}

/* 工具条浮出时点空白/切页签之外，也靠这里收尾 */
function syncNoteMulti() {
  if (!ui?.notesList || !noteView) return;
  const set = noteView.selectedIds;
  /* 列表可能被 notePaint 重建、批注可能刚被删：先把不在列表里的 id 摘掉 */
  const validIds = new Set([...ui.notesList.querySelectorAll(".reader-note-row")].map((r) => r.dataset.id));
  for (const id of [...set]) if (!validIds.has(id)) set.delete(id);

  /* 选中态只用 .is-selected 高亮表达，不加复选框 */
  for (const row of ui.notesList.querySelectorAll(".reader-note-row")) {
    row.classList.toggle("is-selected", set.has(row.dataset.id));
  }
  /* 单选高亮 is-active 也由同一个集合派生。集合变化（清空/点外部/加减项）后
     必须同步它，否则 size===1 时留下的 is-active 不会随集合清空而消失——
     表现就是「点其他地方那条还是选中」。 */
  syncNoteSelection();
  refreshNoteSelBar();
}

function refreshNoteSelBar() {
  if (!ui?.noteSelBar) return;
  const n = noteView?.selectedIds?.size || 0;
  const notesTab = root?.dataset.sideTab === "notes" && !ui.notesList.hidden;
  /* 严格 >1 项才出现，和画布 canvas-selection-bar 同一个门槛 */
  const show = n > 1 && notesTab;
  ui.noteSelBar.hidden = !show;
  ui.side?.classList.toggle("has-note-selbar", show);
  const count = ui.noteSelBar.querySelector("#reader-note-selcount");
  if (count) {
    /* 侧栏可拖窄到 160px，工具条跟着缩。窄态把计数文案切短，
       保证数字和三个按钮都不被 overflow:hidden 裁掉。
       三个按钮 28×3 + 两条分隔线 + 内边距约需 130px，
       宽度紧张时依次退到「N 项」「N」，完整文案放 title。 */
    const w = ui.side?.getBoundingClientRect().width || 220;
    count.textContent = w >= 205 ? `已选 ${n} 项` : (w >= 172 ? `${n} 项` : `${n}`);
    count.title = `已选 ${n} 项`;
  }
  if (!show) return;
}

async function onNoteSelBarClick(e) {
  const btn = e.target.closest("button[data-sel-act]");
  if (!btn || !noteView) return;
  const act = btn.dataset.selAct;
  const set = noteView.selectedIds;
  if (act === "all") {
    for (const row of ui.notesList.querySelectorAll(".reader-note-row")) {
      if (row.dataset.id) set.add(row.dataset.id);
    }
    syncNoteMulti();
  } else if (act === "clear") {
    noteClearSelected();
  } else if (act === "delete") {
    const ids = new Set(set);
    if (ids.size < 2) return;
    /* 对齐画布删面板：确认后再删，误点不丢批注 */
    const ok = await confirmDialog({
      title: "删除批注",
      message: `确认删除这 ${ids.size} 条批注？删掉的内容不能恢复。`,
      okText: "删除",
      danger: true,
    });
    if (!ok || !noteView) return;
    noteView.selectedIds.clear();
    noteCommit(noteView.list.filter((n) => !ids.has(n.id)));
    hideNoteBubble();
  }
}

function scrollNoteRowIntoView(id) {
  if (!ui?.notesList || ui.notesList.hidden) return;
  const row = ui.notesList.querySelector(`.reader-note-row[data-id="${id}"]`);
  if (!row) return;
  const list = ui.notesList.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  if (box.top < list.top) ui.notesList.scrollTop -= list.top - box.top;
  else if (box.bottom > list.bottom) ui.notesList.scrollTop += box.bottom - list.bottom;
}

/* 正文 hover 到已批注文字：只做预览定位，不改选中态。
   选中只由列表单击/Ctrl+单击、正文真实点击设置，hover 绝不碰它。 */
function selectBodyHoverNote(id) {
  if (!noteView || !id || noteView.editingId) return;
  if (noteView.hoverId && noteView.viewingId === noteView.hoverId) hideNoteBubble();
  noteView.bodyHoverId = id;
  scrollNoteRowIntoView(id);
}

function clearBodyHoverSelection() {
  if (!noteView?.bodyHoverId) return;
  noteView.bodyHoverId = null;
}

/* 默认页签：目录优先。目录还在异步准备时也先站目录，等 buildToc 真正拿到
   章节/页数再定；用户手动切过就不再抢，避免翻页/缩放重建目录时跳回去。 */
function applyDefaultSideTab() {
  if (!active || sideTabManual || sideTabDefaultDone) return;
  const hasToc = !ui?.tocTab?.hidden && (tocPending || (ui?.toc?.childElementCount || 0) > 0);
  setSideTab(hasToc ? "toc" : "notes");
  if (!tocPending) sideTabDefaultDone = true;
}

/* 左栏按「原文里出现的先后」排，不按添加时间；定位不到的挪到最后 */
function orderedNotes(list) {
  const key = (n) => {
    if (kind === "ebook") {
      const ch = n.anchor?.chapter;
      return [ch === undefined || ch === null ? -1 : Number(ch), Number(n.anchor?.pos) || 0];
    }
    const hit = noteView?.index ? locate(noteView.index, anchorOf(n)) : null;
    return hit ? [0, hit.start] : [1, Number(n.created) || 0];
  };
  return list
    .map((n, i) => ({ n, i, k: key(n) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.i - b.i)
    .map((x) => x.n);
}

/* 纯文本分块时，算出「当前已加载段」在全书批注 pos 轴上的范围，
   给 locate 做局部搜索用；没有数据就返回 null，走原来的兜底。 */
function noteLoadedHint() {
  if (kind !== "text" || !textState || !noteView?.list?.length) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of noteView.list) {
    const p = Number(n.anchor?.pos);
    if (!Number.isFinite(p)) continue;
    lo = Math.min(lo, p);
    hi = Math.max(hi, p);
  }
  if (!(lo <= hi)) return null;
  const first = textState.parts?.[0];
  const last = textState.parts?.[textState.parts.length - 1];
  if (!first || !last || !textState.size) return null;
  const span = hi > lo ? hi - lo : Math.max(1, hi);
  const at = (byte) => lo + clamp(byte / textState.size, 0, 1) * span;
  return { startPos: at(first.from), endPos: at(last.to) };
}

/* 重新算偏移、重画高亮 */
function notePaint() {
  if (!noteView) return;
  const scope = noteScope();
  if (!scope) {
    noteView.index = null;
    /* EPUB：正文在帧里，父层没有可量的节点。存活与否只能由帧回报
       （paintNotes 末尾那条 workbench:ebook-notes-painted），
       这里不能把 painted 清空——清了就会在帧答复到达前把每条批注都标成「原文已变」。
       保留上一次的结果，等帧发来新的一份；第一次进来（painted 为 null）就标成「未知」：
       左右列表先渲染、批注随后才推到帧里，中间这一段不能先判死刑。 */
    if (kind !== "ebook") noteView.painted = new Map();
    else if (!noteView.painted) noteView.painted = null;
    noteRenderPanel();
    return;
  }
  const index = textIndex(scope);
  noteView.index = index;
  const result = paint(scope, noteView.list, noteLoadedHint());
  noteView.painted = result.painted;
  noteView.missing = result.missing;
  noteRenderPanel();
  noteFollowCurrent();
}

function startNotes() {
  /* Markdown 不做批注：不初始化 noteView，选词气泡、高亮、左栏批注列表
     全部依赖它，保持 null 就一并关掉（已有的 notes 数据不删，只是不展示）。 */
  if (isMarkdownItem(host)) return;
  noteView = {
    list: notesOf(host),
    /* null = 「还不知道」：帧还没回报过任何一次。渲染列表时 null 不标「原文已变」，
       空 Map 才表示全都没画上（TXT 在父层自己量的，永远给确定值） */
    painted: null,
    missing: [],
    index: null,
    pending: null,
    editingId: null,
    viewingId: null,
    selectedId: null,   /* 气泡内部字段，不参与左栏高亮 */
    selectedIds: new Set(), /* 选中态唯一来源：单击=1条，Ctrl/⌘+点击追加；>1 项浮出底部工具条 */
    hoverId: null,
    bodyHoverId: null,
    color: "yellow",
  };
  ui.notePop.hidden = true;
  /* 默认页签交给 applyDefaultSideTab()：目录优先，异步目录尚未就绪时先站目录，
     等 buildToc 拿到章节再定；确实没有目录（纯文本）才落到批注。 */
  applyDefaultSideTab();
  notePaint();
  if (kind === "ebook") {
    window.addEventListener("message", onEbookNoteMessage);
    /* 帧可能还没 load，这次发出去可能没人接；bindEbookFrame 的 load 钩子会再发一遍 */
    pushEbookNotes();
  }
}

function stopNotes() {
  window.removeEventListener("message", onEbookNoteMessage);
  closeNoteMenu();
  clearPaint();
  hideNoteBubble();
  if (kind === "ebook") {
    /* 把画上的高亮撤掉：书页 iframe 是复用的，退出阅读态后它还停在那儿，
       留着就是「已经不在阅读了，正文还红着」 */
    noteEbookFrame()?.contentWindow?.postMessage({ type: "workbench:ebook-notes", notes: [] }, "*");
  }
  noteView = null;
  if (ui?.notesList) ui.notesList.textContent = "";
  if (ui?.badge) ui.badge.hidden = true;
  if (root) delete root.dataset.sideTab;
}

/* 这个屏幕坐标落在哪条批注上（普通文本）：caretRangeFromPoint 给文本节点，再查高亮区间。
   同时把高亮 Range 自己的矩形带回去，悬停框按文字位置落，不拿鼠标当锚点。 */
function noteHitAtPoint(x, y) {
  if (!noteView) return { id: null, rect: null };
  const scope = noteScope();
  if (!scope) return { id: null, rect: null };
  let node = null;
  let offset = 0;
  if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  } else if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  }
  if (!node || !scope.contains(node)) return { id: null, rect: null };
  const id = hitAt(noteView.painted, noteView.index || textIndex(scope), node, offset);
  const range = id ? noteView.painted?.get(id)?.range : null;
  const box = range?.getBoundingClientRect?.();
  return { id: id || null, rect: box && box.width ? box : null };
}

/* 选中一段就出气泡；折叠选区（点在原文上）只收起旧气泡，双击才打开批注 */
function handleSelection(at) {
  if (!noteView || !active || editing) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return hideNoteBubble();
  const scope = noteScope();
  if (!scope) return hideNoteBubble();
  if (sel.isCollapsed) {
    /* 点正文里已批注的文字：左栏选中这条（不弹框，双击才弹）。
       没点在批注上就把弹框和选中一起收掉。 */
    const node = sel.anchorNode;
    if (node && scope.contains(node)) {
      const id = hitAt(noteView.painted, noteView.index || textIndex(scope), node, sel.anchorOffset);
      if (id) {
        /* 浏览框刚被双击打开时别把它关掉（两次 pointerup 的延迟处理可能晚于 dblclick） */
        if (!noteView.viewingId && !noteView.editingId) hideNoteBubble();
        /* 点正文里已批注文字 = 显式单选 */
        noteView.selectedIds.clear();
        noteView.selectedIds.add(id);
        syncNoteMulti();
        noteRenderPanel();
        return;
      }
    }
    return hideNoteBubble();
  }
  if (!scope.contains(sel.anchorNode) || !scope.contains(sel.focusNode)) return hideNoteBubble();
  const cap = captureSelection(noteView.index || textIndex(scope), sel);
  if (!cap) return hideNoteBubble();
  /* cap.rect 是选区自己的 range 矩形，placeBubble 会据此把气泡贴在选中文字下方；
     不再用鼠标抬起处覆盖——那样鼠标划到哪儿气泡就跟到哪儿，离选区很远。 */
  noteView.pending = cap;
  noteView.editingId = null;
  noteView.viewingId = null;
  noteView.selectedIds.clear(); /* 重新划词：左栏取消上一批注的选中 */
  syncNoteMulti();
  ui.noteInput.value = "";
  ui.noteForm.hidden = true;
  if (ui.noteView) ui.noteView.hidden = true;
  resetNoteMenu();
  fillSwatches(ui.noteSwatches, noteView.color);
  placeBubble(ui.notePop, cap.rect, ui.content);
}

/* 复制正文片段：先试异步剪贴板，WebView2 里偶尔会因为拿不到焦点被拒，
   退回 execCommand 那条老路（阅读层是全屏覆盖层，textarea 兜底对用户不可见）。 */
function copyPlainText(text) {
  const value = String(text || "");
  if (!value) return;
  const fallback = () => {
    const box = document.createElement("textarea");
    box.value = value;
    box.setAttribute("readonly", "");
    box.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.append(box);
    box.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    box.remove();
    showToast(ok ? "已复制" : "复制失败");
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(value).then(
      () => showToast("已复制"),
      fallback,
    );
    return;
  }
  fallback();
}

let noteHoverTimer = 0;
let noteHoverSeq = 0;
let textHoverAt = 0;
let ebookHoverAt = 0;
let ebookHoverSeq = 0;
let ebookHoverBusy = false;

function cancelHoverClose() {
  if (!noteHoverTimer) return;
  clearTimeout(noteHoverTimer);
  noteHoverTimer = 0;
}

function scheduleHoverClose(delay = 60) {
  cancelHoverClose();
  if (!noteView || noteView.editingId) return;
  noteHoverTimer = window.setTimeout(() => {
    noteHoverTimer = 0;
    if (!noteView || noteView.editingId) return;
    if (ui?.notePop && !ui.notePop.hidden && ui.notePop.matches(":hover")) return;
    const id = noteView.hoverId;
    if (!id) return;
    noteHoverSeq += 1;
    noteView.hoverId = null;
    if (noteView.viewingId === id) hideNoteBubble();
  }, delay);
}

async function showHoverViewer(id, at, rectOverride) {
  if (!noteView || !id || noteView.editingId) return;
  noteView.bodyHoverId = null;
  if (noteView.hoverId === id && noteView.viewingId === id && !ui.notePop.hidden) {
    cancelHoverClose();
    return;
  }
  cancelHoverClose();
  const token = (noteHoverSeq += 1);
  noteView.hoverId = id;
  const opened = await noteOpenViewer(id, at, rectOverride, token);
  if (!opened && noteView?.hoverId === id) noteView.hoverId = null;
}

function hoverEbookAtPointer(e) {
  if (!noteView || editing || e.buttons) return;
  if (ui.notePop.contains(e.target)) return;
  const frame = noteEbookFrame();
  if (!frame) return;
  const rect = frame.getBoundingClientRect();
  const inside =
    e.clientX >= rect.left &&
    e.clientX <= rect.right &&
    e.clientY >= rect.top &&
    e.clientY <= rect.bottom;
  if (!inside) {
    ebookHoverSeq += 1;
    scheduleHoverClose();
    return;
  }
  const now = performance.now();
  if (ebookHoverBusy || now - ebookHoverAt < 35) return;
  ebookHoverAt = now;
  ebookHoverBusy = true;
  const token = (ebookHoverSeq += 1);
  void (async () => {
    try {
      const off = await askFrame("workbench:ebook-caret", {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
      if (token !== ebookHoverSeq || !noteView || editing) return;
      if (off == null || off < 0) {
        scheduleHoverClose();
        return;
      }
      const hit = await askFrame("workbench:ebook-note-hit", { off });
      if (token !== ebookHoverSeq || !noteView || editing) return;
      if (hit?.id) {
        selectBodyHoverNote(hit.id);
      } else clearBodyHoverSelection();
    } finally {
      ebookHoverBusy = false;
    }
  })();
}

/* 批注编辑框是否正开着。不能只看 noteView.editingId：
   划词后点气泡里的「批注」走 openNoteForm，那条路径不设 editingId；
   两种入口共同的事实是表单可见。用它统一豁免正文的划词/关闭逻辑。 */
function noteFormOpen() {
  return Boolean(noteView && ui?.notePop && !ui.notePop.hidden && ui.noteForm && !ui.noteForm.hidden);
}

function hideNoteBubble() {
  if (!ui?.notePop) return;
  cancelHoverClose();
  noteHoverSeq += 1;
  ui.notePop.hidden = true;
  ui.noteForm.hidden = true;
  if (ui.noteView) ui.noteView.hidden = true;
  /* 下次打开回到默认尺寸，别把上一次拖大的框带过来 */
  ui.notePop.style.width = "";
  ui.notePop.style.height = "";
  resetNoteMenu();
  closeMarkMenu();
  if (noteView) {
    noteView.pending = null;
    noteView.editingId = null;
    noteView.viewingId = null;
    noteView.hoverId = null;
    noteView.bodyHoverId = null;
  }
  /* 关气泡不再动选中态——选中只由显式单击/多选决定，稳定不闪。 */
}

/* 每次重开菜单都先收起「标记」二级色板，别把上回展开的状态带进来 */
function resetNoteMenu() {
  closeMarkMenu();
  setMarkExpanded(false);
}

function setMarkExpanded(on) {
  ui?.notePop?.querySelector('[data-act="mark"]')?.setAttribute("aria-expanded", on ? "true" : "false");
}

/* 点色点：只是「选一下」这个色，不动任何已存的批注。
   新建时记住这个色，等点「保存」才落库；编辑既有批注时也不当场改色——
   否则点一下就把那条的颜色改了，想取消都没机会。改色统一在保存时提交。 */
function notePickColor(color) {
  if (!noteView || !color) return;
  noteView.color = noteColor(color);
  markSwatch(ui.noteSwatches, noteView.color);
  const dot = ui.noteSwatches.querySelector(`[data-color="${noteView.color}"]`);
  ui.noteForm.style.setProperty(
    "--note-current",
    dot?.style.getPropertyValue("--note-dot") || "",
  );
}

function openNoteForm() {
  if (!ui.notePop || ui.notePop.hidden) return;
  /* 编辑框和二级色板不能同时挂着：从「标记」二级切到「批注」时，
     上一个浮层得先收掉，否则两个弹层叠在一起。 */
  if (markMenu()) {
    closeMarkMenu();
    setMarkExpanded(false);
  }
  ui.noteForm.hidden = false;
  fillSwatches(ui.noteSwatches, noteView?.color || "yellow");
  const dot = ui.noteSwatches.querySelector(`[data-color="${noteView?.color || "yellow"}"]`);
  ui.noteForm.style.setProperty(
    "--note-current",
    dot?.style.getPropertyValue("--note-dot") || "",
  );
  ui.noteInput.focus();
  const end = ui.noteInput.value.length;
  ui.noteInput.setSelectionRange(end, end);
  /* 输入框撑开以后气泡变高，重新贴一次位 */
  placeBubble(ui.notePop, noteView?.pending?.rect || lastNoteRect, ui.content);
}

let lastNoteRect = null;

/* 无法定位时的兜底位置：正文中间偏上，别让气泡跑到左上角 */
function pointRect(x, y) {
  return { left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
}

function defaultBubbleRect() {
  const box = ui.content.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + Math.min(160, box.height / 3);
  return { left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
}

/* 列表悬停 / 双击：气泡贴在这条批注行的右边、与行顶对齐。
   placeBubble 用 left 定水平、bottom+6 定竖直，所以这里 right 传行顶。 */
function noteRectBesideList(row) {
  const box = row.getBoundingClientRect();
  const left = box.right + 12;
  return { left, right: left, top: box.top, bottom: box.top, width: 0, height: 0 };
}

/* 浏览态：正文悬停、列表悬停、右键「查看」都走这里，只显示批注内容。
   hoverToken 用来丢弃鼠标已经移走后才返回的异步定位，避免旧批注把新预览盖掉。 */
async function noteOpenViewer(id, at, rectOverride, hoverToken = null) {
  if (!noteView) return false;
  const note = noteView.list.find((n) => n.id === id);
  if (!note) return false;
  /* 列表双击传了「贴列表右侧」的矩形就直接用，不再去正文里定位 */
  const rect = rectOverride || (await noteAnchorRect(note, at));
  if (!rect) return false;
  if (
    hoverToken !== null &&
    (hoverToken !== noteHoverSeq || noteView.hoverId !== id || noteView.editingId)
  ) {
    return false;
  }
  lastNoteRect = rect;
  noteView.viewingId = id;
  noteView.editingId = null;
  noteView.pending = { quote: note.quote, anchor: note.anchor, rect };
  /* 纯颜色标记没有批注文字：显示原文，别给一个空弹框 */
  ui.noteViewText.textContent = note.text || note.quote || "";
  const timeLabel = noteTimeLabel(note);
  if (ui.noteViewTime) {
    ui.noteViewTime.textContent = timeLabel ? `修改于 ${timeLabel}` : "";
    ui.noteViewTime.hidden = !timeLabel;
  }
  resetNoteMenu();
  ui.noteForm.hidden = true;
  ui.noteView.hidden = false;
  ui.notePop.hidden = false;
  placeBubble(ui.notePop, rect, ui.content);
  return true;
}

/* 这条批注在正文里的位置：EPUB 用点中的坐标兜底，其余按原文定位。
   定位不到返回 null（比如原文真变了），调用方就别弹框。 */
async function noteAnchorRect(note, at) {
  if (kind === "ebook") return at || lastNoteRect || defaultBubbleRect();
  const hit = locate(noteView.index || textIndex(noteScope()), anchorOf(note));
  const range = hit ? rangeAt(noteView.index, hit.start, hit.end) : null;
  const rect = range?.getBoundingClientRect();
  if (!rect) {
    showToast("这条批注的原文已经变了");
    return null;
  }
  return rect;
}

async function noteOpenEditor(id, at, rectOverride = null) {
  if (!noteView) return;
  const note = noteView.list.find((n) => n.id === id);
  if (!note) return;
  cancelHoverClose();
  noteHoverSeq += 1;
  noteView.hoverId = null;
  noteView.bodyHoverId = null;
  noteView.viewingId = null;
  ui.noteView.hidden = true;
  if (kind === "ebook") {
    /* 帧里点中的：优先用点击位置，其次上次记录，最后兜底 */
    const rect = rectOverride || at || lastNoteRect || defaultBubbleRect();
    lastNoteRect = rect;
    noteView.editingId = id;
    noteView.pending = { quote: note.quote, anchor: note.anchor, rect };
    noteView.color = noteColor(note.color);
    ui.noteInput.value = note.text || "";
    fillSwatches(ui.noteSwatches, noteView.color);
    ui.notePop.hidden = false;
    syncNoteSelection(); /* 切到编辑：左栏选中保持 */
    openNoteForm();
    return;
  }
  const hit = rectOverride ? null : locate(noteView.index || textIndex(noteScope()), anchorOf(note));
  const range = hit ? rangeAt(noteView.index, hit.start, hit.end) : null;
  const rect = rectOverride || range?.getBoundingClientRect();
  if (!rect) {
    showToast("这条批注的原文已经变了");
    return;
  }
  lastNoteRect = rect;
  noteView.editingId = id;
  noteView.pending = { quote: note.quote, anchor: note.anchor, rect };
  noteView.color = noteColor(note.color);
  ui.noteInput.value = note.text || "";
  fillSwatches(ui.noteSwatches, noteView.color);
  ui.notePop.hidden = false;
  syncNoteSelection(); /* 切到编辑：左栏选中保持 */
  openNoteForm();
}

/* 批注的 anchor 只存前后文和偏移，原文在 note.quote 上，定位时合成一份 */
function anchorOf(note) {
  return { ...(note.anchor || {}), quote: note.quote || "" };
}

/* 落盘：既改内存里的 item（面板共用同一块），也排一次存盘 */
function noteCommit(list) {
  if (!host) return;
  host.notes = list;
  noteView.list = list;
  ctx?.scheduleItemsSave?.();
  /* 标记/批注是用户刚做的动作，不能只在 500ms 后写盘：
     紧接着关软件（或强杀开发进程）会丢，这里立刻 flush。 */
  void ctx?.flushItemsSave?.();
  notePaint();
  if (kind === "ebook") pushEbookNotes();
}

function noteCreate({ text = "", color = "" }) {
  if (!noteView?.pending) return;
  const anchor = {
    prefix: noteView.pending.prefix || "",
    suffix: noteView.pending.suffix || "",
    pos: noteView.pending.pos || 0,
  };
  const chapter = noteChapter();
  if (chapter !== undefined) anchor.chapter = chapter;
  const useColor = color ? noteColor(color) : noteView.color;
  noteView.color = useColor;
  const now = Date.now();
  noteCommit([
    ...noteView.list,
    {
      id: noteId(),
      quote: noteView.pending.quote,
      anchor,
      text,
      color: useColor,
      created: now,
      updated: now,
    },
  ]);
  hideNoteBubble();
  window.getSelection()?.removeAllRanges();
}

function noteUpdate(id, patch) {
  if (!noteView) return;
  noteCommit(
    noteView.list.map((n) => (n.id === id ? { ...n, ...patch, updated: Date.now() } : n)),
  );
}

function noteDelete(id) {
  if (!noteView) return;
  noteCommit(noteView.list.filter((n) => n.id !== id));
}

/* 跳回原文：纯文本是按块续读的，目标可能还在没读到的那一段，边读边找 */
async function noteJump(id) {
  if (!noteView) return;
  const note = noteView.list.find((n) => n.id === id);
  if (!note) return;
  if (kind === "ebook") {
    const ctl = agentOf("ebook");
    const chapter = Number(note.anchor?.chapter);
    if (Number.isFinite(chapter) && chapter !== (ctl?.state?.chapter || 0)) {
      await ctl?.goto?.(chapter).catch(() => {});
    }
    noteEbookFrame()?.contentWindow?.postMessage(
      { type: "workbench:ebook-notes-jump", id, quote: note.quote },
      "*",
    );
    return;
  }
  const scope = noteScope();
  if (!scope) return;
  let hit = locate(noteView.index || textIndex(scope), anchorOf(note));
  /* 目标正文还没读到（批注当目录用，目标可能在书很后面）：
     靠 anchor.pos 判断要读到哪，逐块补齐正文。循环里只累加 parts 的字符数，
     不重建全文索引、不做定位——那两样对长篇是 O(全文)，逐块做会卡死。
     batchLoading 让 textRender 压住批注重绘，读完统一画一次。 */
  /* 之前带 !textState.done：一旦读到书尾（或跳到书尾），done=true 后
     点任何未加载批注都不会再起读。目标位置可能早已不在当前段里，必须允许重定位。 */
  if (!hit && textState) {
    const target = Number(note.anchor?.pos);
    textState.batchLoading = true;
    try {
      /* 批注 pos 是全书字符量级，分块读的是字节。先把目标 pos 按比例换成字节，
         直接从目标块起读；不要从当前段逐块往后追，那会让 pre 反复拼接整篇正文。 */
      let lo = Infinity;
      let hi = -Infinity;
      for (const n of noteView.list || []) {
        const p = Number(n.anchor?.pos);
        if (!Number.isFinite(p)) continue;
        lo = Math.min(lo, p);
        hi = Math.max(hi, p);
      }
      const spanPos = hi > lo ? hi - lo : Math.max(1, hi || 1);
      const size = Math.max(1, textState.size || 0);
      if (Number.isFinite(target)) {
        const targetByte = clamp(((target - lo) / spanPos) * size, 0, size - 1);
        const fromByte = Math.max(0, Math.floor(targetByte / TEXT_CHUNK) * TEXT_CHUNK);
        const first = textState.parts[0];
        const last = textState.parts[textState.parts.length - 1];
        /* 目标不在当前已加载段里：重起一段。段内只留目标块和后续一小段，
           既避免读到书尾，也避免每读一块就 join 越来越大的全文。 */
        if (!first || !last || targetByte < first.from || targetByte > last.to) {
          textState.parts = [];
          textState.offset = fromByte;
          textState.bytes = fromByte;
          textState.done = false;
          await textLoadChunk(textState, fromByte);
        }
        /* 引文可能跨块，再补最多两块；正常情况一次就够 */
        let guard = 0;
        while (!textState.done && textState.bytes < targetByte + TEXT_CHUNK * 2 && guard < 3) {
          await textLoadChunk(textState, textState.offset);
          guard += 1;
        }
      }
    } finally {
      textState.batchLoading = false;
    }
    /* 正文换了新段，左栏的「未加载」要跟着刷新。
       notePaint 现在带 noteLoadedHint，只对当前段做局部匹配，
       不再让上千条批注逐条扫全文。 */
    notePaint();
    /* notePaint 刚按当前段重画过：它已经命中的这条直接用，不要再单独 locate 一次。
       以前这里一次失败就把「没加载/没定位到」误报成「原文已变」。 */
    const painted = noteView.painted instanceof Map ? noteView.painted.get(id) : null;
    hit = painted
      ? { start: painted.start, end: painted.end }
      : locate(noteView.index, anchorOf(note), undefined, noteLoadedHint());
  }
  if (!hit) {
    showToast(
      kind === "text" && textState && !textState.done
        ? "这条批注暂时没定位到，正文可能还没加载到这里"
        : "这条批注的原文已经变了",
    );
    return;
  }
  const range = rangeAt(noteView.index, hit.start, hit.end);
  scrollRangeIntoView(range);
  flashNote(range);
}

/* 把某段文字滚到视野中间。
   不能直接 scrollIntoView：TXT 的整篇正文就是**一个** <pre>，把它的祖先滚进视野
   等于"滚到这个巨大的 pre 的开头"，视觉上就是纹丝不动。这里自己算纵向偏移。 */
function scrollerOf(node) {
  let el = node instanceof Element ? node : node?.parentElement;
  while (el) {
    const style = getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 4) return el;
    el = el.parentElement;
  }
  return null;
}

function scrollRangeIntoView(range, center = true) {
  if (!range) return;
  const box = range.getBoundingClientRect();
  const sc = scrollerOf(range.startContainer);
  if (!sc) {
    (range.startContainer.parentElement || null)?.scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
  const sbox = sc.getBoundingClientRect();
  const delta = box.top - sbox.top;
  const target = center ? sc.scrollTop + delta - (sbox.height - box.height) / 2 : sc.scrollTop + delta - 24;
  sc.scrollTo({ top: Math.max(0, Math.round(target)), behavior: "smooth" });
}

function openNoteMenu(id, x, y) {
  if (!ui?.noteMenu || !noteView) return;
  cancelHoverClose();
  noteHoverSeq += 1;
  noteView.hoverId = null;
  noteView.menuId = id;
  noteView.menuAt = { x, y };
  const menu = ui.noteMenu;
  menu.hidden = false;
  menu.style.left = "0px";
  menu.style.top = "0px";
  const box = menu.getBoundingClientRect();
  const base = (ui.notePop.offsetParent || ui.content.parentElement || document.body).getBoundingClientRect();
  let left = x - base.left;
  let top = y - base.top;
  if (left + box.width > base.width - 6) left = base.width - box.width - 6;
  if (top + box.height > base.height - 6) top = base.height - box.height - 6;
  menu.style.left = `${Math.max(6, Math.round(left))}px`;
  menu.style.top = `${Math.max(6, Math.round(top))}px`;
}

function closeNoteMenu() {
  if (!ui?.noteMenu) return;
  ui.noteMenu.hidden = true;
  if (noteView) noteView.menuId = null;
}

function flashNote(range) {
  if (!range || !window.CSS?.highlights) return;
  CSS.highlights.set("note-flash", new Highlight(range));
  window.setTimeout(() => CSS.highlights.delete("note-flash"), 900);
}

/* 电子书帧的回报：选区、点开某条、重绘完成 */
function onEbookNoteMessage(e) {
  const data = e.data || {};
  if (!noteView || !active || kind !== "ebook") return;
  /* 翻章走 body 热替换（不重建文档）后，帧里清空了旧高亮，这里补画本章批注 */
  if (data.type === "workbench:ebook" && data.kind === "body-ready") {
    pushEbookNotes();
    return;
  }
  if (data.type === "workbench:ebook-caret-reply") {
    answerFrame(data.id, Number(data.off));
    return;
  }
  if (data.type === "workbench:ebook-sel-reply") {
    answerFrame(data.id, data.quote ? data : null);
    return;
  }
  if (data.type === "workbench:ebook-note-hit-reply") {
    answerFrame(
      data.id,
      data.noteId ? { id: data.noteId, rect: data.rect || null } : null,
    );
    return;
  }
  if (data.type === "workbench:ebook-note-rect-reply") {
    answerFrame(data.id, data.rect || null);
    return;
  }
  if (data.type === "workbench:ebook-note-hit") {
    if (data.id) {
      void (async () => {
        const rect =
          ebookRectToScreen(noteEbookFrame(), data.rect) ||
          (await ebookNoteRect(data.id));
        if (rect) void noteOpenViewer(data.id, null, rect);
      })();
    }
    return;
  }
  if (data.type === "workbench:ebook-probe-reply") {
    ebookProbe = data;
    return;
  }
  if (data.type === "workbench:ebook-notes-painted") {
    /* 帧自己画好了，父层只更新「哪些失联」用于列表标记。
       帧必须带 ids：旧版帧只在 jumpTo 里发这条、且不带 ids，
       拿空的 ids 覆盖会让整张列表都标成「原文已变」。没带就当作没收到。 */
    if (!Array.isArray(data.ids)) return;
    const alive = new Set(data.ids);
    const chapter = noteChapter();
    /* 帧只装了当前章，别的章的批注解不出引文是正常的，不是「原文已变」。
       这些条目按「未校验」处理（放进 painted 但不算存活），列表就不会误标。 */
    const checked = new Map();
    for (const note of noteView.list || []) {
      const nc = Number(note.anchor?.chapter);
      const elsewhere = !Number.isFinite(nc) || nc !== chapter;
      if (alive.has(note.id) || elsewhere) checked.set(note.id, {});
    }
    noteView.painted = checked;
    noteRenderPanel();
    return;
  }
  if (data.type === "workbench:ebook-note-at") {
    /* 批注跳转：帧报来这段文字在正文里的纵向位置，由外层滚动区摆到视口上部。
       滚动区只有一个（.canvas-ebook-scroll），帧自己不许再滚，否则两处各滚一份。
       y 为 null 表示帧收到了却没找到这条：多半是重进阅读态时帧还没收到批注列表，
       等它画完再跳，别在这儿提示「原文已变」——那是列表的事 */
    if (data.y === null || data.y === undefined) return;
    ebookScrollTo(Number(data.y) || 0);
    return;
  }
}

/* 把书页正文滚到某个纵坐标，让这段字落在视口三分之一处，上方留出上下文。
   直接写 scrollTop 而不是 scrollIntoView：目标在跨进程帧里，外层量不到它的盒子 */
function ebookScrollTo(y) {
  const sc = scrollOf(bodyEl, "ebook");
  if (!sc) return;
  const top = Math.max(0, Math.round(y - sc.clientHeight * 0.3));
  sc.scrollTo({ top, behavior: "smooth" });
}

/* 帧里的坐标是相对帧的，换算成页面坐标再摆气泡 */
function frameRect(rect) {
  const frame = noteEbookFrame();
  if (!rect) return frame?.getBoundingClientRect() || { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
  const box = frame?.getBoundingClientRect();
  if (!box) return rect;
  return {
    left: box.left + Number(rect.left || 0),
    top: box.top + Number(rect.top || 0),
    width: Number(rect.width || 0),
    height: Number(rect.height || 0),
    right: box.left + Number(rect.left || 0) + Number(rect.width || 0),
    bottom: box.top + Number(rect.top || 0) + Number(rect.height || 0),
  };
}

/* ---------- 编辑态 ----------
 * 只有文本类文件能编（PDF/EPUB/DOCX 只读，按钮根本不给）。
 * 编辑区就是一张撑满的 textarea：整屏大小、停下来就存盘、自己的撤销栈。
 *
 * 为什么不用浏览器原生的 undo：正文是进查看时现建的，重建一次历史就清零；
 * 而"停顿就写盘 + 换过内容"混在一起时原生栈经常丢步。这里按「停顿一拍」存快照，
 * 两个方向都能走，步数上限按文本大小分档（大文件只留 20 步，省内存）。
 */
const HISTORY_MAX = 100;
const HISTORY_MAX_BIG = 20;
const HISTORY_BIG_TEXT = 256 * 1024;
const SAVE_DELAY = 800;
const SNAP_IDLE = 600;
const SNAP_GAP = 1200;

let edit = null;

function canEditItem(item) {
  return item?.type === "file" && isFileEditable(item);
}

function setSaveState(text, tone = "ok") {
  if (!ui?.saveState) return;
  ui.saveState.hidden = !text;
  ui.saveState.textContent = text || "";
  ui.saveState.dataset.tone = tone;
  if (ui.statusSave) {
    ui.statusSave.hidden = !text;
    ui.statusSave.dataset.tone = tone;
    if (ui.statusSaveText) ui.statusSaveText.textContent = text || "";
  }
}

/* 工具条换装：编辑态与阅读态保持一致，唯一区别是编辑态多「上一步/下一步」
   （含其前后分隔线）。翻页键编辑态收起；主题、字号、字体、纸张两态都保留。 */
/* 字号按钮在 markdown 上是「整页缩放」，标题得跟着说清楚，
   不然点了发现图片也跟着变大，会以为是 bug */
function paintSizeHints() {
  if (!root) return;
  const inc = root.querySelector('[data-act="font-inc"]');
  const dec = root.querySelector('[data-act="font-dec"]');
  const zooming = kind === "text" && isMarkdownItem(host);
  if (inc) {
    inc.title = zooming ? "放大页面" : "字号加大";
    inc.setAttribute("aria-label", inc.title);
  }
  if (dec) {
    dec.title = zooming ? "缩小页面" : "字号减小";
    dec.setAttribute("aria-label", dec.title);
  }
}

function paintEditChrome(on) {
  const pick = (name) => root?.querySelector(`[data-act="${name}"]`);
  /* edit-sep（眼睛与撤销之间那条横线）不再显示——眼睛/撤销同属编辑工具，
     中间分隔多余。HTML 里它初始 hidden，这里不再打开即可。 */
  for (const name of ["undo", "redo", "edit-sep2"]) {
    const btn = pick(name);
    if (btn) btn.hidden = !on;
  }
  const editSep = pick("edit-sep");
  if (editSep) editSep.hidden = true;
  /* 翻页键编辑态收起（阅读态是否显示另由 CSS 按文档类型决定：
     文本/markdown 连续文档本来就没有「页」的概念，PDF/电子书保留）。
     主题按钮两态都保留，保持工具条功能一致。 */
  for (const name of ["prev", "next"]) {
    const btn = pick(name);
    if (btn) btn.hidden = on;
  }
  /* 字体按钮两态都保留；只有 PDF 例外——字体内嵌在文件里，换了没用还误导。
     markdown 的字体按钮由 CSS 按 reader-kind 隐藏，这里不重复处理。 */
  const fontBtn = pick("font");
  if (fontBtn) fontBtn.hidden = kind === "pdf";
  const toggle = pick("edit");
  if (toggle) {
    toggle.hidden = !canEditItem(host);
    /* 这枚按钮是「阅读/编辑」模式切换：编辑态点一下进预览（眼睛），
       阅读态点一下进编辑（铅笔）。图标跟着状态换，语义才对得上。 */
    toggle.innerHTML = on ? ICONS.eye : ICONS.edit;
    toggle.title = on ? "预览" : "编辑";
    toggle.setAttribute("aria-label", on ? "预览" : "编辑");
    /* 编辑态的眼睛按钮做成普通按钮（和 A+ A- 一样无底色），靠图标本身
       表达「点一下预览」；主动清掉 is-on，免得旧状态残留蓝底。 */
    toggle.classList.remove("is-on");
  }
  root?.classList.toggle("is-editing", on);
  paintHistoryChrome();
  renderTextSelectionCount();
}

function paintHistoryChrome() {
  if (!root) return;
  const undo = root.querySelector('[data-act="undo"]');
  const redo = root.querySelector('[data-act="redo"]');
  if (undo) undo.disabled = !edit || edit.at <= 0;
  if (redo) redo.disabled = !edit || edit.at >= edit.history.length - 1;
}

function applyEditTypography() {
  if (!edit) return;
  const family = fontFamilyOf(root?.dataset.readerFont || DEFAULT_READER_FONT);
  /* markdown 源码栏别用纯文本那档 14px，太挤；至少 17px，用户调更大则跟随 */
  const baseSize = isMarkdownItem(host) ? Math.max(currentSize(), MD_SOURCE_FONT_MIN) : currentSize();
  edit.area.style.fontSize = `${baseSize}px`;
  if (family) edit.area.style.fontFamily = family;
  else edit.area.style.removeProperty("font-family");
  if (edit.mirror) {
    edit.mirror.style.fontSize = `${baseSize}px`;
    if (family) edit.mirror.style.fontFamily = family;
    else edit.mirror.style.removeProperty("font-family");
  }
  autoSizeTextEditor();
}

/* 纯文本编辑：让 textarea 跟着内容长高，纸内不再留一条自己的滚动条。
   滚动交给外层纸张容器，进入/退出时读的也是外层 scrollTop。 */
function autoSizeTextEditor() {
  if (!edit || edit.markdown) return;
  /* 不要先写 height:auto：那会让 textarea 重新排版并把外层 scrollTop 打回 0，
     退出时记下的阅读进度就错了。overflow:hidden 下 scrollHeight 仍是完整内容高。 */
  const desired = Math.max(1011, edit.area.scrollHeight);
  const current = parseFloat(edit.area.style.height || "");
  if (!Number.isFinite(current) || Math.abs(current - desired) > 1) {
    edit.area.style.height = `${desired}px`;
  }
}

/* ---------- markdown 编辑态右侧预览 ----------
   预览和阅读态共用 renderMarkdown / 图片解析 / mermaid 注入，保证「写出来什么样」
   和「读完什么样」是同一条渲染链路。输入很密时按帧合并，不每个字符都重排整篇。 */
function renderMarkdownPreview() {
  if (!edit?.previewEl) return;
  edit.previewEl.innerHTML = renderMarkdown(edit.area.value);
  bindMarkdownCodeBlocks(edit.previewEl, `edit:${edit.item?.id || ""}:${edit.item?.src || ""}`);
  activatePreviewTasks(edit.previewEl);
  adaptMarkdownColors(edit.previewEl);
  /* 预览随输入重渲染后重新套用已保存列宽；这里拖完列宽只改元数据，不改正文 */
  hydrateMarkdownTables(edit.previewEl, edit.item, {
    editable: true,
    onChange: () => {
      if (edit) edit.tablesChanged = true;
      ctx?.scheduleItemsSave?.();
    },
  });
  void resolveMarkdownImages(edit.previewEl, edit.canvasId, edit.item);
  void hydrateMermaidCharts(edit.previewEl);
}

/* marked 把 GFM 任务列表渲成 <input disabled type=checkbox>，只读点不动。
   编辑态预览里把 disabled 去掉、按出现顺序编号，点击时回写源码对应行的 [ ]/[x]，
   这样预览里勾一下，左边源码和保存的文件都跟着变。阅读态不调本函数，保持只读。 */
function activatePreviewTasks(container) {
  const boxes = container.querySelectorAll('li input[type="checkbox"]');
  boxes.forEach((box, index) => {
    box.disabled = false;
    box.dataset.mdTaskIndex = String(index);
    box.title = "切换完成状态";
    /* marked 生成的是裸 <li>（无 class），默认的 list marker 圆点会和复选框
       并排且基线对不齐。给任务项/列表打标记，交给 CSS 去掉圆点、让复选框
       和文字落在同一条线上。 */
    const li = box.closest("li");
    if (li) {
      li.classList.add("md-task-item");
      li.parentElement?.classList.add("md-task-list");
    }
  });
}

/* 源码里第 index 个任务行（跳过 fenced code block 里的伪任务）的 [ ]/[x] 互相切换。
   返回新源码；找不到就原样返回。 */
function toggleMarkdownTaskSource(source, index) {
  const lines = String(source ?? "").split("\n");
  let fence = "";
  let seen = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const mark = fenceMatch[1][0];
      if (!fence) fence = mark;
      else if (mark === fence) fence = "";
      continue;
    }
    if (fence) continue;
    if (!/^ {0,3}(?:[-*+]|\d+[.)])\s+\[[ xX]\]/.test(line)) continue;
    seen += 1;
    if (seen !== index) continue;
    lines[i] = line.replace(/^( {0,3}(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/, (m, a, mark, c) => a + (mark === " " ? "x" : " ") + c);
    return lines.join("\n");
  }
  return source;
}

function onPreviewTaskClick(event) {
  const box = event.target.closest?.('input[type="checkbox"][data-md-task-index]');
  if (!box || !edit?.previewEl || !edit.previewEl.contains(box)) return;
  event.preventDefault();
  const index = Number(box.dataset.mdTaskIndex) || 0;
  const next = toggleMarkdownTaskSource(edit.area.value, index);
  if (next === edit.area.value) return;
  edit.area.value = next;
  edit.mdEditor?.recordExternalEdit();
  edit.changed = true;
  bumpEditSnapshot();
  renderMarkdownPreview();
}
function scheduleMarkdownPreview() {
  if (!edit?.previewEl || edit.previewFrame) return;
  edit.previewFrame = requestAnimationFrame(() => {
    if (!edit) return;
    edit.previewFrame = 0;
    renderMarkdownPreview();
  });
}
/* Markdown 编辑态分栏拖动：中间竖线是真分隔条，左右宽度按比例存进块，
   换窗口或重开面板都接着上次的比例；窄屏下 CSS 改成上下排布，分隔条隐藏。 */
function mdSplitRatioOf(item) {
  const saved = Number(item?.mdSplitRatio);
  return Number.isFinite(saved) && saved > 0 ? clamp(saved, MD_SPLIT_MIN, MD_SPLIT_MAX) : 0.5;
}
/* 编辑态左右页默认「左预览、右编辑」：只有用户显式点过互换存成 false 才翻回去。
   老块没这个字段（undefined）走默认，新块也一样，不会被 core.js 规范化掉。 */
function mdSwappedOf(item) {
  return item?.mdSwapped !== false;
}
function applyMdSplit(columns, ratio, resizer) {
  if (!columns) return;
  const r = clamp(ratio, MD_SPLIT_MIN, MD_SPLIT_MAX);
  const gap = resizer?.getBoundingClientRect().width || 8;
  /* 左栏 = 去掉分隔条后的可用宽度 × 比例；写成 calc 让窗口缩放时自动跟着变 */
  columns.style.setProperty("--md-source-width", `calc(${(r * 100).toFixed(3)}% - ${(r * gap).toFixed(1)}px)`);
  resizer?.setAttribute("aria-valuenow", String(Math.round(r * 100)));
}
function bindMdSplit(columns, resizer, item) {
  if (!columns || !resizer || !item) return;
  let ratio = mdSplitRatioOf(item);
  applyMdSplit(columns, ratio, resizer);
  const save = () => {
    item.mdSplitRatio = ratio;
    ctx?.scheduleItemsSave?.();
  };
  const ratioAt = (clientX) => {
    const rect = columns.getBoundingClientRect();
    const gap = resizer.getBoundingClientRect().width || 8;
    const avail = rect.width - gap;
    if (avail <= 0) return null;
    const low = Math.max(MD_SPLIT_MIN, MD_SPLIT_MIN_PX / avail);
    const high = Math.min(MD_SPLIT_MAX, 1 - MD_SPLIT_MIN_PX / avail);
    if (low >= high) return null;
    const frac = (clientX - rect.left) / avail;
    /* 互换后源码栏在右：分隔条到左边的距离是预览占比，源码占比要翻过来 */
    return clamp(mdSwappedOf(item) ? 1 - frac : frac, low, high);
  };
  resizer.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    resizer.classList.add("is-dragging");
    try { resizer.setPointerCapture(e.pointerId); } catch { /* 捕获失败仍可拖 */ }
    const move = (ev) => {
      const next = ratioAt(ev.clientX);
      if (next == null) return;
      ratio = next;
      applyMdSplit(columns, ratio, resizer);
    };
    const end = (ev, commit) => {
      resizer.classList.remove("is-dragging");
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
      resizer.removeEventListener("pointercancel", cancel);
      try { if (resizer.hasPointerCapture(ev.pointerId)) resizer.releasePointerCapture(ev.pointerId); } catch { /* 已释放 */ }
      if (commit) {
        const next = ratioAt(ev.clientX);
        if (next != null) { ratio = next; applyMdSplit(columns, ratio, resizer); }
        save();
      }
    };
    const up = (ev) => end(ev, true);
    const cancel = (ev) => end(ev, false);
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
    resizer.addEventListener("pointercancel", cancel);
  });
  resizer.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    let next = null;
    if (e.key === "ArrowLeft") next = mdSwappedOf(item) ? ratio + step : ratio - step;
    else if (e.key === "ArrowRight") next = mdSwappedOf(item) ? ratio - step : ratio + step;
    if (next == null) return;
    e.preventDefault();
    e.stopPropagation();
    ratio = clamp(next, MD_SPLIT_MIN, MD_SPLIT_MAX);
    applyMdSplit(columns, ratio, resizer);
    save();
  });
}

function pushHistory(text) {
  if (!edit) return;
  if (edit.history[edit.at] === text) return;
  edit.history = edit.history.slice(0, edit.at + 1);
  edit.history.push(text);
  const cap = text.length > HISTORY_BIG_TEXT ? HISTORY_MAX_BIG : HISTORY_MAX;
  while (edit.history.length > cap) edit.history.shift();
  edit.at = edit.history.length - 1;
  paintHistoryChrome();
}

function stepHistory(dir, leaveCursor = false) {
  if (!edit) return;
  /* markdown 的历史归编辑工厂管：它和工具栏按钮共用同一份撤销栈，
     这里再维护一套会出现「点按钮和按 Ctrl+Z 结果不一样」 */
  if (edit.mdEditor) {
    if (dir < 0) edit.mdEditor.undo();
    else edit.mdEditor.redo();
    scheduleEditSave();
    if (leaveCursor) edit.area.blur();
    return;
  }
  const next = edit.at + dir;
  if (next < 0 || next >= edit.history.length) return;
  /* 赋新 value 会把光标甩到文末，接着 focus() 就把视口拽到最后——撤销/重做不该动滚动位置。
     先记下光标和滚动条位置，赋值后再恢复滚动。 */
  const sc = edit.scrollEl || edit.area;
  const scrollTop = sc.scrollTop;
  const caret = edit.area.selectionStart;
  edit.at = next;
  edit.area.value = edit.history[next];
  if (leaveCursor) {
    /* 工具栏按钮触发：正文不留光标，用户自己点正文决定位置 */
    edit.area.blur();
  } else {
    /* 键盘 Ctrl+Z/Y 触发：光标放回原处（内容变短时 clamp），方便接着打字 */
    const keep = Math.min(caret, edit.area.value.length);
    edit.area.setSelectionRange(keep, keep);
    edit.area.focus();
  }
  sc.scrollTop = scrollTop;
  paintHistoryChrome();
  scheduleEditSave();
}

/* 正文改了一下：存一份、记一个快照。
   input 事件和工具栏命令都会走到这里——命令是直接改 textarea.value，
   不会自己冒一个 input 出来。 */
function bumpEditSnapshot() {
  if (!edit) return;
  scheduleEditSave();
  /* 一拍：停顿 600ms 存一份；连续猛打时每 1.2s 也补一份，不至于整段只有一个快照。
     snapTimer 必须挂在 edit 上：本函数是模块级的，引用 enterEdit 里的局部 snapTimer
     会抛 ReferenceError，导致 pushHistory 永远不执行、撤销/重做两键一直禁用。 */
  clearTimeout(edit.snapTimer);
  if (Date.now() - edit.lastSnap > SNAP_GAP) {
    edit.lastSnap = Date.now();
    pushHistory(edit.area.value);
  }
  edit.snapTimer = window.setTimeout(() => {
    if (!edit) return;
    edit.lastSnap = Date.now();
    pushHistory(edit.area.value);
  }, SNAP_IDLE);
  if (edit && !edit.markdown) onTextEditorInput();
}

function scheduleEditSave() {
  if (!edit) return;
  clearTimeout(edit.saveTimer);
  setSaveState("保存中…", "busy");
  autoSizeTextEditor();
  scheduleMarkdownPreview();
  edit.saveTimer = window.setTimeout(() => void flushEdit(), SAVE_DELAY);
}

/* 写回源文件。force 让外部改动不挡路：实时保存的用户预期就是"我写的算数" */
async function flushEdit() {
  const cur = edit;
  if (!cur) return true;
  const text = cur.area.value;
  if (text === cur.savedText) {
    if (edit === cur) setSaveState("已保存", "ok");
    return true;
  }
  try {
    await ctx.writeFileBack(cur.canvasId, cur.item.id, text, cur.body, true);
    cur.savedText = text;
    cur.changed = true;
    if (edit === cur) setSaveState("已保存", "ok");
    return true;
  } catch {
    if (edit === cur) setSaveState("保存失败", "error");
    return false;
  }
}

async function enterEdit() {
  if (!active || edit || !canEditItem(host)) return false;
  /* 编辑时正文被换成 textarea，旧的高亮挂在要拆掉的节点上，先收掉 */
  clearPaint();
  hideNoteBubble();
  const canvasId = ctx?.canvasIdOf?.();
  if (!canvasId) return false;
  let body = null;
  try {
    body = await ctx.readFileBody(canvasId, host.id);
  } catch (error) {
    /* 后端已经写明原因（超 20MB 只读、文件不在了、编码不支持……），
       别一律吞成"被占用"——超长文本那句提示就是被这里盖掉过的。 */
    showToast(String(error?.message || error || "这份文件读不出来"));
    return false;
  }
  if (!body || typeof body.text !== "string") {
    showToast("这份文件没有可编辑的正文");
    return false;
  }
  if (!active || edit) return false;

  const md = isMarkdownItem(host);
  const area = document.createElement("textarea");
  area.className = "reader-editor";
  area.spellcheck = false;
  area.setAttribute("aria-label", "正文编辑");
  area.value = body.text;

  /* markdown 编辑态左右分栏：左边写源文件，右边实时看排版结果。
     工具栏仍来自笔记面板那套编辑器工厂，按钮/快捷键/撤销栈/贴图行为不另造。 */
  let mdEditor = null;
  let wrapEl = area;
  let scrollEl = area;
  let previewEl = null;
  let previewScroller = null;
  let editMirror = null;
  if (md) {
    const split = document.createElement("div");
    split.className = "reader-md-split";

    const mdBar = document.createElement("div");
    mdBar.className = "md-toolbar reader-md-toolbar";
    mdBar.setAttribute("role", "toolbar");
    mdBar.setAttribute("aria-label", "Markdown 工具栏");

    const columns = document.createElement("div");
    columns.className = "reader-md-columns";

    const sourcePane = document.createElement("div");
    sourcePane.className = "reader-md-source-pane";
    const sourceHead = document.createElement("div");
    sourceHead.className = "reader-md-pane-head";
    const sourceLabel = document.createElement("span");
    sourceLabel.textContent = "Markdown";
    /* 左右互换：源码栏与预览栏对调位置，比例和别的编辑状态都不变 */
    const swapBtn = document.createElement("button");
    swapBtn.type = "button";
    swapBtn.className = "reader-md-swap";
    swapBtn.setAttribute("aria-label", "左右互换源码与预览");
    swapBtn.title = "左右互换";
    swapBtn.innerHTML =
      '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 6h11l-3-3M15 12H4l3 3"/></svg>';
    swapBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      host.mdSwapped = !mdSwappedOf(host);
      columns.classList.toggle("is-swapped", mdSwappedOf(host));
      ctx?.scheduleItemsSave?.();
    });
    sourceHead.append(sourceLabel, swapBtn);
    /* 工具栏只属于 Markdown 编辑区：跟在「Markdown」标题下面，不横跨预览栏 */
    sourcePane.append(sourceHead, mdBar, area);

    const previewPane = document.createElement("div");
    previewPane.className = "reader-md-preview-pane";
    const previewHead = document.createElement("div");
    previewHead.className = "reader-md-pane-head";
    previewHead.textContent = "预览";
    const resizer = document.createElement("div");
    resizer.className = "reader-md-resizer";
    resizer.setAttribute("role", "separator");
    resizer.setAttribute("aria-orientation", "vertical");
    resizer.setAttribute("aria-label", "拖动调节编辑区与预览区宽度");
    resizer.setAttribute("aria-valuemin", String(Math.round(MD_SPLIT_MIN * 100)));
    resizer.setAttribute("aria-valuemax", String(Math.round(MD_SPLIT_MAX * 100)));
    resizer.tabIndex = 0;

    previewScroller = document.createElement("div");
    previewScroller.className = "reader-text-scroll reader-md-preview-scroll";
    /* 编辑态预览也坐在一张 A4 纸上，和阅读态/纯文本编辑态的观感一致 */
    const previewPaper = document.createElement("div");
    previewPaper.className = "reader-md-preview-paper";
    previewEl = document.createElement("div");
    previewEl.className = "reader-md-body md-body reader-md-preview";
    previewPaper.append(previewEl);
    previewScroller.append(previewPaper);
    previewPane.append(previewHead, previewScroller);

    columns.append(sourcePane, resizer, previewPane);
    columns.classList.toggle("is-swapped", mdSwappedOf(host));
    split.append(columns);
    ui.content.append(split);
    wrapEl = split;
    bindMdSplit(columns, resizer, host);

    mdEditor = createMarkdownEditor({
      textarea: area,
      toolbar: mdBar,
      /* 和画布内就地编辑共用本块自己的图床 notes/<块id>/：
         退出编辑时才能按正文引用安全清理，复制文件块时也能一起搬走。 */
      saveImage: async (data, ext) => {
        const cid = ctx?.canvasIdOf?.();
        if (!cid) throw new Error("没有画布，图片存不下来");
        return store.saveCanvasNoteImage(cid, host.id, data, ext);
      },
      onChange: () => {
        if (!edit) return;
        edit.changed = true;
        bumpEditSnapshot();
      },
      onError: (message) => showError(new Error(message)),
      currentCanvasId: canvasId,
      listCanvasImages: ctx?.listCanvasPanels,
      canvasImageThumb: ctx?.canvasPanelThumb,
      canvasImageData: ctx?.canvasPanelDataUrl,
    });
    mdEditor.setEnabled(true);
    mdEditor.setValue(body.text);
  } else {
    /* 纯文本也像公众号文章那样坐在一张居中的 A4 纸上，不再铺满整个画布。
       外层负责纸张滚动，textarea 在纸内写；保存/进度仍读 textarea 自己的 scrollTop。 */
    const paperWrap = document.createElement("div");
    paperWrap.className = "reader-text-paper-wrap";
    const paper = document.createElement("div");
    paper.className = "reader-text-paper";
    /* 查找高亮镜像层：和 textarea 同格叠放、完全同字体度量，文字由 textarea 输入，
       可见文本（含 <mark> 高亮）画在镜像层里。 */
    const shell = document.createElement("div");
    shell.className = "reader-edit-shell";
    editMirror = document.createElement("div");
    editMirror.className = "reader-edit-mirror";
    editMirror.setAttribute("aria-hidden", "true");
    shell.append(editMirror, area);
    paper.append(shell);
    paperWrap.append(paper);
    ui.content.append(paperWrap);
    wrapEl = paperWrap;
    scrollEl = paperWrap;
  }
  ui.content.classList.add("is-editing");

  editing = true;
  edit = {
    area,
    wrapEl,
    scrollEl,
    canvasId,
    item: host,
    mdEditor,
    markdown: md,
    previewEl,
    previewScroller,
    previewFrame: 0,
    body,
    savedText: body.text,
    changed: false,
    saveTimer: 0,
    history: [body.text],
    at: 0,
    lastSnap: Date.now(),
    mirror: editMirror,
  };
  paintEditChrome(true);
  applyEditTypography();
  if (md) {
    renderMarkdownPreview();
    /* 源码和预览各自独立滚动，互不干扰 */
    /* 任务列表勾选：委托在容器上，预览重渲染后不必重新绑定 */
    previewEl?.addEventListener("click", onPreviewTaskClick);
  }
  area.focus();
  /* textarea 塞进大段文字后浏览器会把滚动位置丢到末尾，看着像一片空白。
     按阅读进度把光标和视口一起摆到刚才读到的地方，改起来才接得上 */
  const startFrac = clamp(Number(host?.readFrac) || 0, 0, 1);
  requestAnimationFrame(() => {
    if (!edit || edit.area !== area) return;
    const at = Math.round(startFrac * area.value.length);
    area.setSelectionRange(at, at);
    autoSizeTextEditor();
    const sc = edit.scrollEl || area;
    const span = Math.max(0, sc.scrollHeight - sc.clientHeight);
    sc.scrollTop = span * startFrac;
  });
  setSaveState("已保存", "ok");
  if (!md) syncTextToolsForEdit(body.text);

  area.addEventListener("input", bumpEditSnapshot);
  if (!md) {
    const refreshSel = () => renderTextSelectionCount();
    area.addEventListener("select", refreshSel);
    area.addEventListener("keyup", refreshSel);
    area.addEventListener("mouseup", refreshSel);
    area.addEventListener("focus", refreshSel);
    area.addEventListener("blur", () => requestAnimationFrame(refreshSel));
  }
  return true;
}

async function exitEdit() {
  if (!edit) return false;
  const ok = await flushEdit();
  if (!ok) {
    showToast("还没写进文件，先别急着退出");
    return false;
  }
  const changed = edit.changed;
  const tablesChanged = Boolean(edit.tablesChanged);
  const closing = edit;
  const finalText = closing.area.value;
  /* 改到哪儿就记到哪儿：退出后阅读态和面板都接着这个位置往下显示 */
  autoSizeTextEditor();
  const sc = edit.scrollEl || edit.area;
  const span = Math.max(0, sc.scrollHeight - sc.clientHeight);
  if (changed && span > 0) {
    const frac = clamp(sc.scrollTop / span, 0, 1);
    if (Math.abs((Number(host?.readFrac) || 0) - frac) > 0.002) {
      host.readFrac = frac;
      ctx?.scheduleItemsSave?.();
    }
  }
  clearTimeout(edit.saveTimer);
  if (edit.previewFrame) cancelAnimationFrame(edit.previewFrame);
  edit.mdEditor?.destroy();
  (edit.wrapEl || edit.area).remove();
  /* 工具栏跟着编辑区一起撤走，否则阅读态下面会留一条空按钮 */
  ui.content.querySelector(".reader-md-toolbar")?.remove();
  ui.content.classList.remove("is-editing");
  edit = null;
  editing = false;
  /* 正文已经写回、编辑会话结束：这时再清图床里不再被引用的图片，
     编辑期间的撤销不会再把引用撤回来，避免出现裂图。 */
  if (closing.markdown) {
    void store.pruneNoteAssets(closing.canvasId, closing.item.id, finalText).catch(() => {});
  }
  paintEditChrome(false);
  setSaveState("", "ok");
  const plainText = kind === "text" && !!host && !isMarkdownItem(host);
  if (plainText && textTools) {
    textTools.fullText = finalText;
    prepareTextToolsForReadBody();
  }
  /* 正文里那份还是编辑前的文字，重建一次让它显示新内容；只改了表格列宽也重建，
     否则阅读态还是旧的自动列宽 */
  if (changed || tablesChanged) remountBody();
  else if (plainText && textState) textRender(textState);
  return true;
}

/* 重建查看层的正文（编辑完、或者外部把文件改了之后用）。
   文本类是现建的分块容器，其它类型的正文没法就地改，只能退出重进 */
function remountBody() {
  if (!active || !host) return;
  if (kind !== "text") return;
  if (textState?.scroller) textState.scroller.remove();
  textState = null;
  const frac = clamp(Number(host.readFrac) || 0, 0, 1);
  mountTextBody(host, frac);
  /* 正文重建了，批注要重新对位（改过字之后对不上的会标成「原文已变」） */
  notePaint();
}

/* 切画布时的两段式收起：先把正文搬回去、状态清干净，但保留一层不透明的空壳盖住旧画布；
   等新画布渲染完再调 finishReaderSwitch() 掀开。否则关闭到 renderAll 之间的若干 await
   会把旧画布露出来，用户看到的就是「闪一下 ebook 原来那张画布」。 */
let switchCover = false;

function hideReaderRoot() {
  root.hidden = true;
  root.classList.remove("is-editing", "is-switching");
  document.body.classList.remove("is-reading");
  ui.toc.textContent = "";
  switchCover = false;
}

export function finishReaderSwitch() {
  if (!switchCover) return;
  hideReaderRoot();
}

export function closeReader({ keepCover = false } = {}) {
  if (!active) return false;
  /* 编辑态直接关：先把没落盘的内容写出去，再拆编辑区 */
  if (edit) {
    const closing = edit;
    const finalText = closing.area.value;
    const pendingSave = flushEdit();
    if (closing.markdown) {
      void pendingSave
        .then((ok) => {
          if (!ok) return null;
          return store.pruneNoteAssets(closing.canvasId, closing.item.id, finalText);
        })
        .catch(() => {});
    }
    clearTimeout(edit.saveTimer);
    if (edit.previewFrame) cancelAnimationFrame(edit.previewFrame);
    if (edit.changed) remountBody();
    edit.mdEditor?.destroy();
    (edit.wrapEl || edit.area).remove();
    ui.content?.querySelector(".reader-md-toolbar")?.remove();
    ui.content?.classList.remove("is-editing");
    edit = null;
    editing = false;
  }
  unbindPdfActiveSync();
  if (kind === "text") {
    textRecordProgress(textState);
    if (textState?.scroller) textState.scroller.remove();
    textState = null;
    /* 字号写回了 item.fontSize，面板那份还停在旧值；重建一次让它跟上 */
    if (host && ctx?.refreshFileBlock) ctx.refreshFileBlock(host);
  } else {
    const anchor = captureAnchor();
    moveBodyBack();
    applyAnchor(anchor);
    /* PDF 的页码由自己写回：搬回面板时尺寸变一次，那一下滚动会把页码冲成第一页 */
    if (kind === "pdf" && anchor) {
      host.page = anchor.page;
      host.pageFrac = anchor.frac;
      ctx?.scheduleItemsSave?.();
    }
    /* 这一块本来就是封面态：正文已经搬回去，现在撤掉临时摊开标记、重建书封，
       顺带把 pdf.js 文档和书页 iframe 一起丢掉。view 全程没动过，仍是 cover */
    if (tempOpened && host) {
      host.__readerOpen = false;
      ctx?.refreshFileBlock?.(host);
    }
  }
  clearInterval(tocTimer);
  tocTimer = 0;
  tocPending = false;
  resetTextTools();
  setSaveState("", "ok");
  sideTabManual = false;
  sideTabDefaultDone = false;
  sideManualHidden = false;
  stopNotes();
  tempOpened = false;
  editing = false;
  active = false;
  host = null;
  hostEl = null;
  bodyEl = null;
  kind = null;
  if (keepCover) {
    switchCover = true;
    root.classList.remove("is-editing");
    root.classList.add("is-switching");
  } else {
    hideReaderRoot();
  }
  return true;
}

export function close() {
  closeReader();
}
