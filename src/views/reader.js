/* 全屏阅读模式。
 *
 * 把阅读面板的正文节点「搬」进一层覆盖整个窗口的阅读壳，退出时搬回原位。
 * 同一份 DOM、同一块 item 数据，所以字号、章节、页码、滚动进度天然和面板模式共享。
 * 只有两类例外在项目里显式处理：PDF 靠 pageScale 重排，纯文本靠 readFrac 复位。 */

import { showToast } from "./canvas/export.js";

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

const TEXT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 48];
const EBOOK_SIZES = [12, 14, 16, 17, 18, 20, 22, 24, 28, 32];
const PDF_SCALES = [0.75, 1, 1.25, 1.5, 2];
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
/* [id, 名称, 字体栈] —— 前两档用系统既有字体，其余靠 Windows/macOS 常见中文字体兜底 */
const READER_FONTS = [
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
  pre.textContent = st.parts.map((p) => p.text).join("");
  if (!st.done) st.scroller.classList.add("has-more");
  else st.scroller.classList.remove("has-more");
}

function textEnsureAhead(st) {
  if (!st.scroller || st.done || st.loading) return;
  const sc = st.scroller;
  const nearEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - sc.clientHeight * 1.5;
  if (nearEnd) void textLoadChunk(st, st.offset);
}

function textRecordProgress(st) {
  if (!st?.scroller || !st.size) return;
  const sc = st.scroller;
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

function buildTextReader(item) {
  const sc = document.createElement("div");
  sc.className = "reader-text-scroll";
  const body = document.createElement("pre");
  body.className = "reader-text-body";
  sc.append(body);
  let timer = 0;
  sc.addEventListener("scroll", () => {
    textEnsureAhead(textState);
    clearTimeout(timer);
    timer = window.setTimeout(() => textRecordProgress(textState), 240);
  }, { passive: true });
  textState = textNewState(item);
  textState.scroller = sc;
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
  if (kind === "pdf") pdfSilent(bodyEl.querySelector(".canvas-file-pdf-stage"));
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
/* 没有目录的正文（比如纯文本）就别留一条空栏：整条目录收掉，
   连左上角唤回的图标也不给（唤回来也是空的）。 */
function setTocAvailable(has) {
  if (!root) return;
  root.classList.toggle("no-toc", !has);
  if (!has) {
    root.classList.add("is-side-hidden");
    ui?.sideOpen?.classList.remove("is-on");
  } else {
    root.classList.remove("is-side-hidden");
    ui?.sideOpen?.classList.remove("is-on");
  }
  ui.tocEmpty.hidden = true;
}

async function buildToc() {
  if (!ui?.toc) return;
  ui.toc.textContent = "";
  ui.tocEmpty.hidden = true;
  if (!host) return;
  if (kind === "text") {
    setTocAvailable(false);
    return;
  }
  if (kind === "ebook") {
    const ctl = agentOf("ebook");
    const chapters = ctl?.state?.chapters || [];
    if (!chapters.length) { setTocAvailable(false); return; }
    setTocAvailable(true);
    chapters.forEach((name, i) => {
      ui.toc.append(tocItem(`${i + 1}. ${name || `第 ${i + 1} 章`}`, () => {
        ctl?.goto(i).catch(() => {});
        markTocActive(i);
      }, i));
    });
    markTocActive(ctl?.state?.chapter || 0);
    return;
  }
  if (kind === "pdf") {
    const ctl = agentOf("pdf");
    const total = ctl?.state?.total || 0;
    if (!total) { setTocAvailable(false); return; }
    setTocAvailable(true);
    for (let p = 1; p <= total; p += 1) {
      ui.toc.append(tocItem(`第 ${p} 页`, () => {
        ctl?.goto(p);
        markTocActive(p - 1);
      }, p - 1));
    }
    markTocActive((ctl?.state?.page || 1) - 1);
    bindPdfActiveSync(ctl);
    return;
  }
  /* Markdown / DOCX：从渲染后的标题抽目录 */
  const heads = collectHeadings();
  if (!heads.length) { setTocAvailable(false); return; }
  setTocAvailable(true);
  heads.forEach((h, i) => {
    ui.toc.append(tocItem(h.text, () => {
      h.el.scrollIntoView({ block: "start", behavior: "smooth" });
      markTocActive(i);
    }, i));
  });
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

function markTocActive(index) {
  if (!ui?.toc) return;
  for (const b of ui.toc.querySelectorAll(".reader-toc-item")) {
    b.classList.toggle("is-active", Number(b.dataset.index) === index);
  }
}

/* ---------- 字号 / 主题 / 字体 ---------- */
function currentSize() {
  if (!host) return 16;
  if (kind === "pdf") return Math.min(3, Math.max(0.5, Number(host.pageScale) || 1));
  if (kind === "ebook") return Number(host.fontSize) || 17;
  return Number(host.fontSize) || 14;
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
  const sizes = kind === "ebook" ? EBOOK_SIZES : TEXT_SIZES;
  const cur = currentSize();
  let idx = sizes.indexOf(cur);
  if (idx < 0) idx = sizes.reduce((best, s, i) => Math.abs(s - cur) < Math.abs(sizes[best] - cur) ? i : best, 0);
  idx = clamp(idx + delta, 0, sizes.length - 1);
  host.fontSize = sizes[idx];
  applyReaderStyle();
  if (kind === "ebook") {
    const frame = bodyEl?.querySelector("iframe.canvas-ebook-page");
    frame?.contentWindow?.postMessage({ type: "workbench:ebook-font", px: host.fontSize }, "*");
  }
  ctx.scheduleItemsSave?.();
  showToast(`字号 ${host.fontSize}px`);
}

function applyReaderStyle() {
  if (!root) return;
  const theme = root.dataset.readerTheme || "follow";
  const font = root.dataset.readerFont || "system";
  root.dataset.readerTheme = theme;
  root.dataset.readerFont = font;
  const family = fontFamilyOf(font);
  if (family) root.style.setProperty("--reader-font", family);
  else root.style.removeProperty("--reader-font");
  if (kind === "pdf") {
    root.style.removeProperty("--reader-text-size");
  } else {
    root.style.setProperty("--reader-text-size", `${currentSize()}px`);
  }
}

function setReaderTheme(id) {
  if (!root) return;
  root.dataset.readerTheme = id;
  if (ui?.pop?.dataset.kind === "theme") {
    for (const b of ui.pop.querySelectorAll("button")) {
      b.classList.toggle("is-active", b.textContent === (READER_THEMES.find((t) => t[0] === id) || [])[1]);
    }
  }
  /* EPUB 正文在 iframe 里，主题变量进不去，得把颜色发过去 */
  syncEbookTheme();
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
  /* --reader-font 立刻落到正文和目录上 */
  applyReaderStyle();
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
function turnPage(delta) {
  if (!host) return;
  const sc = kind === "text" ? textState?.scroller : scrollOf(bodyEl, kind);
  if (!sc) return;
  if (kind === "ebook") {
    const ctl = agentOf("ebook");
    const state = ctl?.state;
    if (!state?.ready) return;
    const at = clamp(state.chapter + delta, 0, state.total - 1);
    ctl.goto(at).catch(() => {});
    markTocActive(at);
    return;
  }
  if (kind === "pdf") {
    const ctl = agentOf("pdf");
    const state = ctl?.state;
    if (!state?.ready) return;
    const at = clamp(state.page + delta, 1, state.total);
    ctl.goto(at);
    markTocActive(at - 1);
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
  close:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.4 5.4 14.6 14.6M14.6 5.4 5.4 14.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  side: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.4" y="3.4" width="15.2" height="13.2" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M7 3.4v13.2" stroke="currentColor" stroke-width="1.3"/></svg>',
};

/* 目录显隐：收起时左栏整条让出来，左上浮一个图标把它叫回来 */
function toggleSide() {
  if (!root || root.classList.contains("no-toc")) return;
  const collapsed = root.classList.toggle("is-side-hidden");
  if (ui?.sideOpen) ui.sideOpen.classList.toggle("is-on", collapsed);
  const label = collapsed ? "显示目录" : "隐藏目录";
  for (const btn of root.querySelectorAll(".reader-side-toggle")) btn.title = label;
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
          <span>目录</span>
          <button type="button" class="reader-side-toggle" data-act="side" title="隐藏目录" aria-label="隐藏目录">${ICONS.side}</button>
        </div>
        <div class="reader-toc"></div>
        <div class="reader-toc-empty" hidden>本文无目录</div>
        <div class="reader-side-resize" title="拖动调节目录宽度" aria-hidden="true"></div>
      </aside>
      <div class="reader-content"></div>
      <div class="reader-tools" role="toolbar" aria-label="阅读工具">
        <button type="button" class="reader-tool" data-act="prev" title="上一页" aria-label="上一页">${ICONS.prev}</button>
        <button type="button" class="reader-tool" data-act="next" title="下一页" aria-label="下一页">${ICONS.next}</button>
        <span class="reader-tool-sep" aria-hidden="true"></span>
        <button type="button" class="reader-tool" data-act="font-inc" title="字号加大" aria-label="字号加大">${ICONS.fontInc}</button>
        <button type="button" class="reader-tool" data-act="font-dec" title="字号减小" aria-label="字号减小">${ICONS.fontDec}</button>
        <span class="reader-tool-sep" aria-hidden="true"></span>
        <button type="button" class="reader-tool" data-act="theme" title="主题" aria-label="主题">${ICONS.theme}</button>
        <button type="button" class="reader-tool" data-act="font" title="字体" aria-label="字体">${ICONS.font}</button>
        <div class="reader-pop" hidden></div>
      </div>
    </div>
    <button type="button" class="reader-side-open" data-act="side" title="显示目录" aria-label="显示目录">${ICONS.side}</button>
    <button type="button" class="reader-exit" title="退出阅读" aria-label="退出阅读">${ICONS.close}</button>`;
  /* 挂在画布区里：只盖住标题栏以下的那块，左侧画布树保持露在外面 */
  const host = document.querySelector(".canvas-content") || document.querySelector(".canvas-main") || document.body;
  host.append(root);

  ui = {
    toc: root.querySelector(".reader-toc"),
    tocEmpty: root.querySelector(".reader-toc-empty"),
    content: root.querySelector(".reader-content"),
    tools: root.querySelector(".reader-tools"),
    pop: root.querySelector(".reader-pop"),
    side: root.querySelector(".reader-side"),
    sideOpen: root.querySelector(".reader-side-open"),
  };

  root.querySelector(".reader-exit").addEventListener("click", () => close());
  for (const btn of root.querySelectorAll('[data-act="side"]')) {
    btn.addEventListener("click", () => toggleSide());
  }
  root.querySelector('[data-act="prev"]').addEventListener("click", () => turnPage(-1));
  root.querySelector('[data-act="next"]').addEventListener("click", () => turnPage(1));
  root.querySelector('[data-act="font-inc"]').addEventListener("click", () => stepSize(1));
  root.querySelector('[data-act="font-dec"]').addEventListener("click", () => stepSize(-1));
  root.querySelector('[data-act="theme"]').addEventListener("click", () => togglePop("theme"));
  root.querySelector('[data-act="font"]').addEventListener("click", () => togglePop("font"));

  /* 点工具栏和弹层以外的地方收起选项 */
  document.addEventListener("pointerdown", (e) => {
    if (!ui?.pop || ui.pop.hidden) return;
    if (ui.tools.contains(e.target)) return;
    ui.pop.hidden = true;
  }, true);

  bindSideResize();
  setReaderTheme("follow");
  setReaderFont("system");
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

/* 主题 / 字体的选项，点图标后在工具栏左侧弹出 */
function togglePop(kind) {
  if (!ui?.pop) return;
  const same = ui.pop.dataset.kind === kind && !ui.pop.hidden;
  ui.pop.textContent = "";
  ui.pop.hidden = same;
  if (same) return;
  ui.pop.dataset.kind = kind;
  const list = kind === "theme" ? READER_THEMES : READER_FONTS;
  const current = kind === "theme" ? root.dataset.readerTheme || "follow" : root.dataset.readerFont || "system";
  for (const [id, label] of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.classList.toggle("is-active", id === current);
    b.addEventListener("click", () => {
      if (kind === "theme") setReaderTheme(id);
      else setReaderFont(id);
      ui.pop.hidden = true;
    });
    ui.pop.append(b);
  }
}

/* ---------- 对外 ---------- */
export function initReader(deps) {
  ctx = deps || {};
  ensureRoot();
  /* 阅读模式下吞掉所有按键：只能点右上角退出，Esc 不生效 */
  document.addEventListener("keydown", (e) => {
    if (!active) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  document.addEventListener("keyup", (e) => {
    if (!active) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}

export function readerActive() {
  return active;
}

export function canRead(item) {
  return Boolean(kindOf(item));
}

export function openReader(item, itemEl) {
  if (active || !item || !ensureRoot()) return false;
  const k = kindOf(item);
  if (!k) return false;
  /* 文本类另起分块容器（面板那份只截了开头），其余类型搬原有的正文 */
  const isVirtual = k === "text";
  const el = isVirtual ? null : bodyOf(itemEl, k);
  if (!isVirtual && !el) {
    showToast("正文还没加载好，稍等一下再试");
    return false;
  }
  const anchor = captureAnchor();
  active = true;
  host = item;
  hostEl = itemEl;
  bodyEl = el;
  kind = k;

  /* 每次进来目录都先展开，上次收起的状态不带着走；
     纯文本这类没有目录的，buildToc 会立刻把整条栏收掉 */
  root.classList.remove("is-side-hidden", "no-toc");
  ui.sideOpen?.classList.remove("is-on");
  ui.pop.hidden = true;
  root.hidden = false;
  document.body.classList.add("is-reading");

  if (isVirtual) {
    const sc = buildTextReader(item);
    ui.content.append(sc);
    /* readFrac 是「全文字节比例」：先按它算出该从哪一块读起，
       再把「块内偏移」还原成滚动位置（不是把全文比例直接乘上去） */
    const g = clamp(Number(item.readFrac) || 0, 0, 1);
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
  } else {
    moveBodyIntoReader();
    applyAnchor(anchor);
  }
  applyReaderStyle();
  /* EPUB 正文在 iframe 里：等它装载完把主题色和字体补进去（字号由原有的 load 钩子发） */
  if (kind === "ebook") {
    bindEbookFrame();
  }
  void buildToc();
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
    frame.contentWindow?.postMessage({ type: "workbench:ebook-font-family", family: fontFamilyOf(root?.dataset.readerFont || "system") }, "*");
  };
  if (frame.__readerThemeHandler) frame.removeEventListener("load", frame.__readerThemeHandler);
  frame.__readerThemeHandler = apply;
  frame.addEventListener("load", apply);
  apply();
}

export function closeReader() {
  if (!active) return false;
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
  }
  active = false;
  host = null;
  hostEl = null;
  bodyEl = null;
  kind = null;
  root.hidden = true;
  document.body.classList.remove("is-reading");
  ui.toc.textContent = "";
  return true;
}

export function close() {
  closeReader();
}
