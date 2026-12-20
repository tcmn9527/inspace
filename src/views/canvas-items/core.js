/* canvas-items/core.js —— 从 canvas-items.js 拆出（导出名不变，入口统一 re-export）。 */

import { AUDIO_DEFAULT_HEIGHT, AUDIO_DEFAULT_WIDTH, CHART_DEFAULT_HEIGHT, CHART_DEFAULT_WIDTH, CHART_MIN_HEIGHT, CHART_MIN_WIDTH, CHART_SOURCE_MAX, AUDIO_MIN_HEIGHT, AUDIO_MIN_WIDTH, BORDER_DEFAULT_WIDTH, BORDER_MAX_WIDTH, CARD_DEFAULT_BORDER_WIDTH, CARD_DEFAULT_RADIUS, DEFAULT_BORDER, DOCX_DEFAULT_HEIGHT, DOCX_DEFAULT_WIDTH, DOCX_MIN_HEIGHT, DOCX_MIN_WIDTH, EBOOK_DEFAULT_HEIGHT, EBOOK_DEFAULT_WIDTH, EBOOK_MIN_HEIGHT, EBOOK_MIN_WIDTH, FILE_DEFAULT_HEIGHT, FILE_DEFAULT_WIDTH, FILE_MIN_HEIGHT, FILE_MIN_WIDTH, FILE_THUMB_HEIGHT, FILE_THUMB_WIDTH, GEN_CFG_AUTO, LINK_DEFAULT_HEIGHT, LINK_DEFAULT_WIDTH, LINK_LABEL_MAX, LINK_MIN_HEIGHT, LINK_MIN_WIDTH, GEN_CFG_MAX, GEN_DEFAULT_HEIGHT, GEN_DEFAULT_WIDTH, GEN_IMAGE_DEFAULT, GEN_MIN_HEIGHT, GEN_MIN_WIDTH, GEN_MODES, GEN_MODE_DEFAULT, GEN_STEPS_AUTO, GEN_STEPS_MAX, GEN_STRENGTH_DEFAULT, GEN_STRENGTH_MAX, GEN_STRENGTH_MIN, GEN_TEXT_MAX, GEN_VIDEO_DEFAULT_HEIGHT, GEN_VIDEO_DEFAULT_WIDTH, GEN_VIDEO_MIN_HEIGHT, GEN_VIDEO_MIN_WIDTH, GEN_VIDEO_SECONDS_DEFAULT, NOTE_DEFAULT_HEIGHT, NOTE_DEFAULT_WIDTH, NOTE_MIN_HEIGHT, NOTE_MIN_WIDTH, PAGE_RATIOS, PICTURE_DEFAULT_HEIGHT, PICTURE_DEFAULT_WIDTH, PICTURE_MAX_CMDS, PICTURE_MIN_HEIGHT, PICTURE_MIN_WIDTH, PLAN_DEFAULT_HEIGHT, PLAN_DEFAULT_WIDTH, PLAN_MIN_HEIGHT, PLAN_MIN_WIDTH, PPTX_DEFAULT_HEIGHT, PPTX_DEFAULT_WIDTH, PPTX_MIN_HEIGHT, PPTX_MIN_WIDTH, PRODUCT_DEFAULT_HEIGHT, PRODUCT_DEFAULT_WIDTH, PRODUCT_MIN_HEIGHT, PRODUCT_MIN_WIDTH, QUOTE_DEFAULT_HEIGHT, QUOTE_DEFAULT_WIDTH, QUOTE_MIN_HEIGHT, QUOTE_MIN_WIDTH, TEXT_DEFAULT_RADIUS, TEXT_DEFAULT_WIDTH, VIDEO_DEFAULT_HEIGHT, VIDEO_DEFAULT_WIDTH, VIDEO_MIN_HEIGHT, VIDEO_MIN_WIDTH, XLSX_DEFAULT_HEIGHT, XLSX_DEFAULT_WIDTH, XLSX_MIN_HEIGHT, XLSX_MIN_WIDTH } from "./constants.js";
import { CHART_STYLES, DEFAULT_CHART_STYLE } from "./mermaid-render.js";
import { snapGenSize } from "./gen-makes.js";
import { sanitizeInlineHtml } from "../inline-html.js";
import { normalizeHidden, normalizeLight, normalizePictureCmds, normalizePictureSymbols } from "./picture.js";
import { normalizePlanAreas, normalizePlanCalibration, normalizePlanFootprints } from "./plan.js";
import { CONNECTOR_MAX_POINTS, SIDES, accentStroke, clamp, colorOr, num } from "./util.js";

export function normalizeConnectorPoints(raw) {
  if (!Array.isArray(raw)) return [];
  const points = [];
  for (const entry of raw) {
    const x = Number(entry?.x);
    const y = Number(entry?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({ x, y });
    if (points.length >= CONNECTOR_MAX_POINTS) break;
  }
  return points;
}

export function normalizeEnd(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.item !== "string") return null;
  return {
    item: raw.item,
    side: SIDES.includes(raw.side) ? raw.side : "auto",
  };
}

/* 块之间的叠放层级；连线不进这一套，固定在最底层 */
export const layerOf = (raw) => (Number.isFinite(raw.z) ? Math.trunc(raw.z) : null);

/* 面板内部滚动条的位置：{ 槽位: {x, y} }，x/y 是滚过的比例（0~1）。
   跟块一起落盘：关掉软件再打开，这块面板还停在上次读到的那一段。
   只认「槽位 -> 比例」这一种形状，别的丢掉。
   比例全零的不记：那就是「在顶上」，记下来是废话。 */
function normalizeScrolls(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  for (const [slot, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const x = num(value.x, 0);
    const y = num(value.y, 0);
    if (x <= 0 && y <= 0) continue;
    out[slot.slice(0, 32)] = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
  }
  return Object.keys(out).length ? out : null;
}

/* 阅读批注：锚点走 W3C 文本引用那一套（原文 + 前后各 30 字 + 字符偏移），
   换字号、改块宽、重排正文之后还能靠前后文把位置找回来。
   存的是纯文本和数字，别让外部 HTML 混进 item 里。 */
/* 四色批注。pink 是改版前的旧色键，读进来就地并成 red，
   老数据不用批量迁移，列表和第正文高亮都按红色画。 */
const NOTE_COLOR_KEYS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta", "brown", "gray"];

function noteColorKey(color) {
  if (color === "pink") return "red";
  return NOTE_COLOR_KEYS.includes(color) ? color : "yellow";
}

function normalizeNotes(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const one of raw) {
    if (!one || typeof one !== "object") continue;
    const quote = typeof one.quote === "string" ? one.quote.slice(0, 400) : "";
    if (!quote.trim()) continue;
    const anchor = one.anchor && typeof one.anchor === "object" ? one.anchor : {};
    out.push({
      id: typeof one.id === "string" && one.id ? one.id.slice(0, 40) : "",
      quote,
      anchor: {
        prefix: typeof anchor.prefix === "string" ? anchor.prefix.slice(0, 60) : "",
        suffix: typeof anchor.suffix === "string" ? anchor.suffix.slice(0, 60) : "",
        pos: Math.max(0, Math.trunc(num(anchor.pos, 0))),
        chapter: Number.isFinite(anchor.chapter) ? Math.trunc(anchor.chapter) : -1,
      },
      text: typeof one.text === "string" ? one.text.slice(0, 4000) : "",
      color: noteColorKey(one.color),
      created: Math.trunc(num(one.created, 0)),
      updated: Math.trunc(num(one.updated, 0)),
    });
  }
  return out.length ? out : null;
}

export function normalizeItem(raw) {
  const item = normalizeBlock(raw);
  /* 锁是块自己的状态，连线不参与 */
  if (item && item.type !== "connector" && raw.locked === true) item.locked = true;
  return item;
}

export function normalizeBlock(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string") return null;
  const type = raw.type;
  /* seq 是画布内的固定编号：右下角坐标条和 agent 对块说话都靠它 */
  const base = { id: raw.id, type, seq: Number.isFinite(raw.seq) ? Math.trunc(raw.seq) : 0 };
  /* 客户版隐藏：所有能出现在页面上的块都认，连线不参与 */
  if (type !== "connector") base.internal = raw.internal !== false;
  /* 归属的容器（矩形框编成的分组）：重叠的框各自认自己的子块，拖完/重开都不会串 */
  if (type !== "connector" && typeof raw.containerId === "string") {
    base.containerId = raw.containerId;
  }
  /* 面板树自定义名：只影响树显示，不动块本身的语义名字 */
  if (type !== "connector" && typeof raw.treeName === "string" && raw.treeName.trim()) {
    base.treeName = raw.treeName.trim().slice(0, 60);
  }
  /* 面板内部滚动条的位置：跟块一起落盘，重开画布还在原处 */
  const scrolls = normalizeScrolls(raw.scrolls);
  if (type !== "connector" && scrolls) base.scrolls = scrolls;
  if (type === "connector") {
    const from = normalizeEnd(raw.from);
    const to = normalizeEnd(raw.to);
    if (!from || !to) return null;
    const points = normalizeConnectorPoints(raw.points);
    /* 默认不开折点；老数据里有折点就自动算打开 */
    const bend = raw.bend === true || points.length > 0;
    return {
      ...base,
      from,
      to,
      shape: raw.shape === "curve" ? "curve" : "elbow",
      arrow: raw.arrow === "none" ? "none" : raw.arrow === "both" ? "both" : "end",
      color: typeof raw.color === "string" && raw.color ? raw.color : accentStroke(),
      label: typeof raw.label === "string" ? raw.label : "",
      ...(bend ? { bend: true } : {}),
      ...(points.length ? { points } : {}),
    };
  }
  if (type === "rect" || type === "ellipse") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(1, num(raw.w, 1)),
      h: Math.max(1, num(raw.h, 1)),
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : DEFAULT_BORDER,
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(BORDER_MAX_WIDTH, Math.max(0, Math.round(num(raw.borderWidth, BORDER_DEFAULT_WIDTH)))),
      radius: Math.max(0, Math.round(num(raw.radius))),
      /* 容器：框里那些块跟着它一起走（成员按几何算，不另存名单） */
      ...(type === "rect" && raw.container === true ? { container: true } : {}),
      z: layerOf(raw),
    };
  }
  if (type === "line" || type === "arrow") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      x2: num(raw.x2),
      y2: num(raw.y2),
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : accentStroke(),
      z: layerOf(raw),
    };
  }
  if (type === "text") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(40, num(raw.w, TEXT_DEFAULT_WIDTH)),
      text: typeof raw.text === "string" ? raw.text : "",
      color: typeof raw.color === "string" ? raw.color : "",
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      h: Math.max(0, num(raw.h)),
      minH: Math.max(0, num(raw.minH)),
      fontSize: Math.min(200, Math.max(8, num(raw.fontSize, 14))),
      bordered: raw.bordered === true,
      borderWidth: Math.min(BORDER_MAX_WIDTH, Math.max(0, Math.round(num(raw.borderWidth, BORDER_DEFAULT_WIDTH)))),
      radius: Math.max(0, Math.round(num(raw.radius, TEXT_DEFAULT_RADIUS))),
      align: ["left", "center", "right"].includes(raw.align) ? raw.align : "left",
      vAlign: ["top", "middle", "bottom"].includes(raw.vAlign) ? raw.vAlign : "top",
      z: layerOf(raw),
    };
  }
  if (type === "image") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(8, num(raw.w, 120)),
      h: Math.max(8, num(raw.h, 120)),
      src: typeof raw.src === "string" ? raw.src : "",
      /* 导入时的原文件名：拷贝进画布会改名，搜索还得按用户记得的名字找得到 */
      name: typeof raw.name === "string" ? raw.name : "",
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      borderWidth: Math.min(BORDER_MAX_WIDTH, Math.max(0, Math.round(num(raw.borderWidth, BORDER_DEFAULT_WIDTH)))),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      /* 引用态：src 是原图绝对路径，画布里没有副本 */
      linked: raw.linked === true,
      z: layerOf(raw),
    };
  }
  if (type === "audio") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(AUDIO_MIN_WIDTH, num(raw.w, AUDIO_DEFAULT_WIDTH)),
      h: Math.max(AUDIO_MIN_HEIGHT, num(raw.h, AUDIO_DEFAULT_HEIGHT)),
      src: typeof raw.src === "string" ? raw.src : "",
      name: typeof raw.name === "string" ? raw.name : "",
      linked: raw.linked === true,
      title: typeof raw.title === "string" ? raw.title : "",
      artist: typeof raw.artist === "string" ? raw.artist : "",
      category: typeof raw.category === "string" ? raw.category : "",
      /* 卡片外观：只认圆角，默认 0（直角）。边框的颜色/宽度交给样式表，
         音乐面板和视频卡长得和主题一致，不单独调 */
      radius: Math.max(0, Math.round(num(raw.radius, 0))),
      /* 老数据没有 view：那时音频块本身就是播放器，保持原样；
         新导入的块显式带 cover，收成缩略图面板 */
      view: raw.view === "cover" ? "cover" : "content",
      z: layerOf(raw),
    };
  }
  if (type === "video") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(VIDEO_MIN_WIDTH, num(raw.w, VIDEO_DEFAULT_WIDTH)),
      h: Math.max(VIDEO_MIN_HEIGHT, num(raw.h, VIDEO_DEFAULT_HEIGHT)),
      src: typeof raw.src === "string" ? raw.src : "",
      name: typeof raw.name === "string" ? raw.name : "",
      /* 文件体积：卡片副标题显示「视频 · MKV · 2.1 GB」用 */
      size: Math.max(0, num(raw.size)),
      /* 引用态：src 是原片的绝对路径，画布里不存副本 */
      linked: raw.linked === true,
      /* sized：已经按视频真实比例定过一次大小，之后尊重用户手拉的尺寸 */
      sized: raw.sized === true,
      /* 转出来的 AAC 音轨副本（画布目录里的相对路径），没有就是空串。
         老画布转过音轨的还留着这个字段，删块时后端要拿它清副本；
         新建的块一律是空串 —— 播放器挪进独立窗口后不再做就地转码。 */
      audioRel: typeof raw.audioRel === "string" ? raw.audioRel : "",
      /* 显示名：用户右键「设置名称」填的，空串表示用真实文件名 */
      title: typeof raw.title === "string" ? raw.title : "",
      /* 自定义封面：和文件块同一套（covers/ 里存缩略图，coverSrc 记着拷进 images/ 的原图） */
      coverKey: typeof raw.coverKey === "string" ? raw.coverKey : "",
      coverCustom: raw.coverCustom === true,
      coverSrc: typeof raw.coverSrc === "string" ? raw.coverSrc : "",
      /* 选了哪套预制封面（空串 = 默认封面）：和自定义封面互斥 */
      coverPreset: typeof raw.coverPreset === "string" ? raw.coverPreset : "",
      /* 封面是自动抽帧来的（用户没设过）；coverOff 表示用户点过「移除封面」，
         之后别再自动抽 */
      coverAuto: raw.coverAuto === true,
      coverOff: raw.coverOff === true,
      /* 卡片外观：只认圆角，默认 0（直角） */
      radius: Math.max(0, Math.round(num(raw.radius, 0))),
      z: layerOf(raw),
    };
  }
  if (type === "chart") {
    /* 图表块：源码就存在块上（不引外部文件），卡面是渲出来的 SVG。
       source 只在画布数据里，改它等于改这块图，不碰任何磁盘文件。 */
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(CHART_MIN_WIDTH, num(raw.w, CHART_DEFAULT_WIDTH)),
      h: Math.max(CHART_MIN_HEIGHT, num(raw.h, CHART_DEFAULT_HEIGHT)),
      source: typeof raw.source === "string" ? raw.source.slice(0, CHART_SOURCE_MAX) : "",
      /* 配色方案：块自己记一份，同一个画布上流程图和甘特图可以各用各的色 */
      chartStyle: CHART_STYLES.some(([id]) => id === raw.chartStyle)
        ? raw.chartStyle
        : DEFAULT_CHART_STYLE,
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : DEFAULT_BORDER,
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "picture") {
    /* 素材表先归一化：cmds 里的 use 要靠它才知道 ref 存不存在 */
    const symbols = normalizePictureSymbols(raw.symbols).symbols;
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(PICTURE_MIN_WIDTH, num(raw.w, PICTURE_DEFAULT_WIDTH)),
      h: Math.max(PICTURE_MIN_HEIGHT, num(raw.h, PICTURE_DEFAULT_HEIGHT)),
      cmds: normalizePictureCmds(raw.cmds, PICTURE_MAX_CMDS, { symbols }).cmds,
      symbols,
      /* 关掉的图层：盘上写歪了就当全开，别让一个坏数组把整块画判成坏数据 */
      hidden: normalizeHidden(raw.hidden).hidden || [],
      /* 光源写歪了同样当「没打光」：一块坏数据不该把已经画好的整幅判死 */
      light: normalizeLight(raw.light).light || null,
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : DEFAULT_BORDER,
      /* 画纸底色：块自己的 fillColor 会被边框样式吃掉，底色单独记一笔 */
      paperColor: colorOr(raw.paperColor, ""),
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "note") {
    const assets = {};
    if (raw.assets && typeof raw.assets === "object" && !Array.isArray(raw.assets)) {
      for (const [key, value] of Object.entries(raw.assets)) {
        if (typeof value === "string" && value) assets[key] = value;
      }
    }
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(NOTE_MIN_WIDTH, num(raw.w, NOTE_DEFAULT_WIDTH)),
      h: Math.max(NOTE_MIN_HEIGHT, num(raw.h, NOTE_DEFAULT_HEIGHT)),
      path: typeof raw.path === "string" ? raw.path : "",
      name: typeof raw.name === "string" ? raw.name : "",
      source: typeof raw.source === "string" ? raw.source : "",
      /* 引用态：path 是原 .md 的绝对路径，source 只是显示缓存；
         写回时按 sourceFormat / sourceCrlf 还原成原来那份字节 */
      linked: raw.linked === true,
      sourceFormat: typeof raw.sourceFormat === "string" ? raw.sourceFormat : "utf8",
      sourceCrlf: raw.sourceCrlf === true,
      assets,
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "link") {
    /* targetSpace 空串 = 本画布；targetId 指向目标块。targetLabel 只是显示缓存，
       目标被删、或跨画布还没打开时都靠它把「当初指向谁」说清楚。 */
    /* 图标按钮是方的：旧的横条/竖条数据按短边收成正方形，免得变成一条空胶囊 */
    const rawW = Math.max(LINK_MIN_WIDTH, num(raw.w, LINK_DEFAULT_WIDTH));
    const rawH = Math.max(LINK_MIN_HEIGHT, num(raw.h, LINK_DEFAULT_HEIGHT));
    const side = Math.max(LINK_MIN_WIDTH, Math.min(rawW, rawH));
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: side,
      h: side,
      targetSpace: typeof raw.targetSpace === "string" ? raw.targetSpace.slice(0, 200) : "",
      targetId: typeof raw.targetId === "string" ? raw.targetId.slice(0, 120) : "",
      targetLabel: typeof raw.targetLabel === "string" ? raw.targetLabel.slice(0, LINK_LABEL_MAX) : "",
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : DEFAULT_BORDER,
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      iconColor: typeof raw.iconColor === "string" ? raw.iconColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "file") {
    const fileExt = (typeof raw.ext === "string" ? raw.ext : "").toLowerCase();
    const isDocx = fileExt === "docx";
    const isXlsx = fileExt === "xlsx";
    const isPptx = fileExt === "pptx";
    const big = isDocx || isXlsx || isPptx;
    const bigW = isDocx ? DOCX_DEFAULT_WIDTH : isXlsx ? XLSX_DEFAULT_WIDTH : PPTX_DEFAULT_WIDTH;
    const bigH = isDocx ? DOCX_DEFAULT_HEIGHT : isXlsx ? XLSX_DEFAULT_HEIGHT : PPTX_DEFAULT_HEIGHT;
    const bigMinW = isDocx ? DOCX_MIN_WIDTH : isXlsx ? XLSX_MIN_WIDTH : PPTX_MIN_WIDTH;
    const bigMinH = isDocx ? DOCX_MIN_HEIGHT : isXlsx ? XLSX_MIN_HEIGHT : PPTX_MIN_HEIGHT;
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(big ? bigMinW : FILE_MIN_WIDTH, num(raw.w, big ? bigW : FILE_DEFAULT_WIDTH)),
      h: Math.max(big ? bigMinH : FILE_MIN_HEIGHT, num(raw.h, big ? bigH : FILE_DEFAULT_HEIGHT)),
      src: typeof raw.src === "string" ? raw.src : "",
      name: typeof raw.name === "string" ? raw.name : "",
      ext: typeof raw.ext === "string" ? raw.ext : "",
      size: Math.max(0, num(raw.size)),
      text: raw.text === true,
      /* 文本预览字号：只改画布里的显示，不写回源文件；老数据默认 12px */
      fontSize: Math.min(48, Math.max(9, num(raw.fontSize, 12))),
      /* PDF 页面缩放：只缩放页图，不改 PDF 版式 */
      pageScale: Math.min(3, Math.max(0.05, num(raw.pageScale, 1))),
      /* markdown 的整页缩放（60%–200%）：标题、表格、图片一起缩 */
      mdZoom: Math.min(2, Math.max(0.6, num(raw.mdZoom, 1))),
      /* 阅读态记住的字体和主题：每块单独一份，读不同书用不同观感 */
      readerFont: typeof raw.readerFont === "string" ? raw.readerFont : "",
      readerTheme: typeof raw.readerTheme === "string" ? raw.readerTheme : "",
      /* 文本阅读态的正文宽度：只有非 markdown 文本文件能切；markdown 固定 A4 */
      ...(String(raw.ext || "").toLowerCase() === "md"
        ? {}
        : { paperMode: raw.paperMode === "full" ? "full" : "a4" }),
      /* 选中文字设的字级样式只存在画布这块上，不写回 .txt / .md 源文件。
         复制块带着它一起走；落进内存前先过白名单，别让外部 HTML 混进来。 */
      ...(typeof raw.richHtml === "string" && raw.richHtml ? { richHtml: sanitizeInlineHtml(raw.richHtml) } : {}),
      /* 引用态 src 就是原文件绝对路径，画布 files/ 里没有副本 */
      linked: raw.linked === true,
      /* PDF 块读到哪儿是这块自己的状态：第几页 + 这一页滚过去几成，重开接着读 */
      page: Math.max(1, Math.trunc(num(raw.page, 1))),
      pageFrac: Math.min(1, Math.max(0, num(raw.pageFrac, 0))),
      /* 文本预览读到哪儿：滚过的比例（0~1）。存比例不存像素，块被拉宽拉窄、
         正文重新排版后位置依然对得上；重开画布、切回浏览态都接着上次读。 */
      readFrac: Math.min(1, Math.max(0, num(raw.readFrac, 0))),
      /* 画布上的文件块永远是封面态：内容只在整屏阅读层里看（双击进）。
         老数据里可能存着 content，加载时一律折回封面；阅读层临时摊开只挂
         __readerOpen 运行时标记，不改 view，也不会写进 items.json。 */
      view: "cover",
      /* 书名 / 作者：用户手填的优先，空串表示"按规则自动取"（EPUB 元数据、
         文件名里的《书名》作者、PDF 的 Author）。name 仍是真实文件名，不混用 */
      title: typeof raw.title === "string" ? raw.title : "",
      author: typeof raw.author === "string" ? raw.author : "",
      /* 从文件里解析出来、缓存在块上的元数据：省得每次重建卡片都去读一遍 EPUB */
      metaTitle: typeof raw.metaTitle === "string" ? raw.metaTitle : "",
      metaAuthor: typeof raw.metaAuthor === "string" ? raw.metaAuthor : "",
      /* PDF 页数，生成首页缩略图时顺带问到，存下来给卡片副标题用 */
      pageCount: Math.max(0, Math.trunc(num(raw.pageCount))),
      /* 封面缓存：文件名 + 生成时的源文件修改时间。时间对不上就重画一张 */
      coverKey: typeof raw.coverKey === "string" ? raw.coverKey : "",
      coverMtime: Math.max(0, Math.trunc(num(raw.coverMtime))),
      /* 用户自己设的封面：重开画布还得认它，不然 ensureCover 会按书名重新画一张。
         coverSrc 是当初拷进画布 images/ 的那张原图，导出 .inspace 时跟着走。 */
      coverCustom: raw.coverCustom === true,
      coverSrc: typeof raw.coverSrc === "string" ? raw.coverSrc : "",
      /* 选了哪套预制封面（空串 = 默认封面）：和自定义封面互斥 */
      coverPreset: typeof raw.coverPreset === "string" ? raw.coverPreset : "",
      /* 读书时划词留下的批注：只对文件类块有意义，没批注就不写这个字段 */
      ...(normalizeNotes(raw.notes) ? { notes: normalizeNotes(raw.notes) } : {}),
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      /* 文件卡默认也是直角，和视频/音乐面板对齐 */
      radius: Math.max(0, Math.round(num(raw.radius, 0))),
      z: layerOf(raw),
    };
  }
  if (type === "ebook") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(EBOOK_MIN_WIDTH, num(raw.w, EBOOK_DEFAULT_WIDTH)),
      h: Math.max(EBOOK_MIN_HEIGHT, num(raw.h, EBOOK_DEFAULT_HEIGHT)),
      src: typeof raw.src === "string" ? raw.src : "",
      name: typeof raw.name === "string" ? raw.name : "",
      /* 和 file 块一样记着体积：书封副标题要显示「作者 · 大小」 */
      size: Math.max(0, num(raw.size)),
      linked: raw.linked === true,
      /* 读到第几章是这块自己的状态，重开画布接着上次那页 */
      chapter: Math.max(0, Math.trunc(num(raw.chapter))),
      /* 正文字号：EPUB 是重排文档，改字号只影响这块的阅读显示 */
      fontSize: Math.min(32, Math.max(12, num(raw.fontSize, 17))),
      /* 阅读态的字体和主题，按块记住 */
      readerFont: typeof raw.readerFont === "string" ? raw.readerFont : "",
      readerTheme: typeof raw.readerTheme === "string" ? raw.readerTheme : "",
      /* 和文件块同一套：view 永远是 cover，阅读层摊开用 __readerOpen 临时标记 */
      view: "cover",
      title: typeof raw.title === "string" ? raw.title : "",
      author: typeof raw.author === "string" ? raw.author : "",
      metaTitle: typeof raw.metaTitle === "string" ? raw.metaTitle : "",
      metaAuthor: typeof raw.metaAuthor === "string" ? raw.metaAuthor : "",
      /* EPUB 封面从 OPF 里取，取到就当字节存成 covers/ 下的图，这里只记文件名 */
      coverKey: typeof raw.coverKey === "string" ? raw.coverKey : "",
      coverMtime: Math.max(0, Math.trunc(num(raw.coverMtime))),
      /* 用户自己设的封面：重开画布还得认它，不然 ensureCover 会按书名重新画一张。
         coverSrc 是当初拷进画布 images/ 的那张原图，导出 .inspace 时跟着走。 */
      coverCustom: raw.coverCustom === true,
      coverSrc: typeof raw.coverSrc === "string" ? raw.coverSrc : "",
      /* 选了哪套预制封面（空串 = 默认封面）：和自定义封面互斥 */
      coverPreset: typeof raw.coverPreset === "string" ? raw.coverPreset : "",
      /* 和 file 块一样：读书时的标记/批注必须跟着块一起重开，
         漏了这一条，启动 normalizeItem 就会把批注从内存抹掉，下一次保存覆盖文件。 */
      ...(normalizeNotes(raw.notes) ? { notes: normalizeNotes(raw.notes) } : {}),
      z: layerOf(raw),
    };
  }
  if (type === "gen") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(GEN_MIN_WIDTH, num(raw.w, GEN_DEFAULT_WIDTH)),
      h: Math.max(GEN_MIN_HEIGHT, num(raw.h, GEN_DEFAULT_HEIGHT)),
      prompt: typeof raw.prompt === "string" ? raw.prompt.slice(0, GEN_TEXT_MAX) : "",
      negative: typeof raw.negative === "string" ? raw.negative.slice(0, GEN_TEXT_MAX) : "",
      imageW: snapGenSize(num(raw.imageW, GEN_IMAGE_DEFAULT)),
      imageH: snapGenSize(num(raw.imageH, GEN_IMAGE_DEFAULT)),
      steps: Math.round(clamp(num(raw.steps, GEN_STEPS_AUTO), 0, GEN_STEPS_MAX)),
      cfg: clamp(num(raw.cfg, GEN_CFG_AUTO), 0, GEN_CFG_MAX),
      /* 用哪一族出图：空串 = 跟设置里的当前模型走 */
      model: raw.model === "qwen21" || raw.model === "h3image" ? raw.model : "",
      /* -1 在引擎里是「每张换一个」的哨兵；认不出别的数一律退回它 */
      seed: Number.isFinite(raw.seed) && raw.seed >= 0 ? Math.trunc(raw.seed) : -1,
      /* 取景窗自己的高度：提示词框变高时块跟着长，这一截不动 */
      stageH: Number.isFinite(raw.stageH) ? Math.max(0, Math.round(raw.stageH)) : 0,
      /* 手动拖过尺寸的面板，重开画布也不按提示词自动改高 */
      manualSize: raw.manualSize === true,
      mode: GEN_MODES.includes(raw.mode) ? raw.mode : GEN_MODE_DEFAULT,
      strength: clamp(num(raw.strength, GEN_STRENGTH_DEFAULT), GEN_STRENGTH_MIN, GEN_STRENGTH_MAX),
      /* 高清放大后要不要再补一遍低强度重绘（长出纹理） */
      refine: raw.refine === true,
      /* 最近那一张，记的是 <画布>/images/ 里的相对路径；还没出过图是空串 */
      src: typeof raw.src === "string" ? raw.src : "",
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : DEFAULT_BORDER,
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "genvideo") {
    const seconds = Math.round(num(raw.seconds, GEN_VIDEO_SECONDS_DEFAULT));
    /* 老块只有 ratio；新块直接存像素宽高。视频编码要偶数边。 */
    const legacy =
      raw.ratio === "9:16" ? [720, 1280] : raw.ratio === "1:1" ? [1024, 1024] : [1280, 720];
    const width = Math.max(64, Math.min(4096, Math.round(num(raw.width, legacy[0]))));
    const height = Math.max(64, Math.min(4096, Math.round(num(raw.height, legacy[1]))));
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(GEN_VIDEO_MIN_WIDTH, num(raw.w, GEN_VIDEO_DEFAULT_WIDTH)),
      h: Math.max(GEN_VIDEO_MIN_HEIGHT, num(raw.h, GEN_VIDEO_DEFAULT_HEIGHT)),
      prompt: typeof raw.prompt === "string" ? raw.prompt.slice(0, GEN_TEXT_MAX) : "",
      seconds: Math.max(1, Math.min(60, seconds)),
      width: width - (width % 2),
      height: height - (height % 2),
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : DEFAULT_BORDER,
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "product") {
    const dims = raw.dims && typeof raw.dims === "object" ? raw.dims : {};    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(PRODUCT_MIN_WIDTH, num(raw.w, PRODUCT_DEFAULT_WIDTH)),
      h: Math.max(PRODUCT_MIN_HEIGHT, num(raw.h, PRODUCT_DEFAULT_HEIGHT)),
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name : "未命名产品",
      brand: typeof raw.brand === "string" ? raw.brand : "",
      sku: typeof raw.sku === "string" ? raw.sku : "",
      spec: typeof raw.spec === "string" ? raw.spec : "",
      price: Math.max(0, num(raw.price, 0)),
      qty: Math.max(1, Math.trunc(num(raw.qty, 1))),
      source: typeof raw.source === "string" ? raw.source : "",
      note: typeof raw.note === "string" ? raw.note : "",
      /* 产品图是画布 images/ 里的副本，不是引用态 */
      src: typeof raw.src === "string" ? raw.src : "",
      dims: {
        w: Math.max(0, num(dims.w, 0)),
        d: Math.max(0, num(dims.d, 0)),
        h: Math.max(0, num(dims.h, 0)),
      },
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "quote") {
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(QUOTE_MIN_WIDTH, num(raw.w, QUOTE_DEFAULT_WIDTH)),
      h: Math.max(QUOTE_MIN_HEIGHT, num(raw.h, QUOTE_DEFAULT_HEIGHT)),
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "家具清单",
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "plan") {
    const w = Math.max(PLAN_MIN_WIDTH, num(raw.w, PLAN_DEFAULT_WIDTH));
    const h = Math.max(PLAN_MIN_HEIGHT, num(raw.h, PLAN_DEFAULT_HEIGHT));
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w,
      h,
      /* 户型图是画布 images/ 里的副本 */
      src: typeof raw.src === "string" ? raw.src : "",
      imageW: Math.max(0, num(raw.imageW, 0)),
      imageH: Math.max(0, num(raw.imageH, 0)),
      calibration: normalizePlanCalibration(raw.calibration),
      footprints: normalizePlanFootprints(raw.footprints),
      areas: normalizePlanAreas(raw.areas),
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, CARD_DEFAULT_RADIUS))),
      z: layerOf(raw),
    };
  }
  if (type === "wxarticle") {
    /* 公众号文章是一份真实文件：files/ 下的 .wxarticle，正文是 JSON。
       块本身只记定位字段（跟 file 块一套），所以封面卡/真实大小/重命名/删除
       清文件都复用文件机制。尺寸也跟其他文件面板统一到 FILE_THUMB（136×211）。 */
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(FILE_MIN_WIDTH, num(raw.w, FILE_THUMB_WIDTH)),
      h: Math.max(FILE_MIN_HEIGHT, num(raw.h, FILE_THUMB_HEIGHT)),
      src: typeof raw.src === "string" ? raw.src : "",
      name: typeof raw.name === "string" ? raw.name : "公众号",
      /* 右键「设置名称」改的是 title。这里不收进白名单，切一次画布后
         normalizeItem 就会把它丢掉，封面和面板树又回落到 name「公众号」。 */
      title: typeof raw.title === "string" ? raw.title : "",
      ext: "wxarticle",
      size: Math.max(0, num(raw.size)),
      text: true,
      linked: raw.linked === true,
      view: "cover",
      coverKey: typeof raw.coverKey === "string" ? raw.coverKey : "",
      coverCustom: raw.coverCustom === true,
      coverSrc: typeof raw.coverSrc === "string" ? raw.coverSrc : "",
      coverOff: raw.coverOff === true,
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, 0))),
      z: layerOf(raw),
    };
  }
  if (type === "ttarticle") {
    /* 头条文章：与公众号文章同一套「真实文件 + 封面卡」机制，
       正文存在 files/ 下的 .ttarticle JSON 里，块只记定位字段。 */
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(FILE_MIN_WIDTH, num(raw.w, FILE_THUMB_WIDTH)),
      h: Math.max(FILE_MIN_HEIGHT, num(raw.h, FILE_THUMB_HEIGHT)),
      src: typeof raw.src === "string" ? raw.src : "",
      name: typeof raw.name === "string" ? raw.name : "头条文章",
      title: typeof raw.title === "string" ? raw.title : "",
      extendLink: typeof raw.extendLink === "string" ? raw.extendLink : "",
      ext: "ttarticle",
      size: Math.max(0, num(raw.size)),
      text: true,
      linked: raw.linked === true,
      view: "cover",
      coverKey: typeof raw.coverKey === "string" ? raw.coverKey : "",
      coverCustom: raw.coverCustom === true,
      coverSrc: typeof raw.coverSrc === "string" ? raw.coverSrc : "",
      coverOff: raw.coverOff === true,
      borderColor: typeof raw.borderColor === "string" ? raw.borderColor : "",
      fillColor: typeof raw.fillColor === "string" ? raw.fillColor : "",
      borderWidth: Math.min(
        BORDER_MAX_WIDTH,
        Math.max(0, Math.round(num(raw.borderWidth, CARD_DEFAULT_BORDER_WIDTH))),
      ),
      radius: Math.max(0, Math.round(num(raw.radius, 0))),
      z: layerOf(raw),
    };
  }
  if (type === "page") {
    const ratio = PAGE_RATIOS[raw.ratio] ? raw.ratio : "a4";
    const preset = PAGE_RATIOS[ratio];
    return {
      ...base,
      x: num(raw.x),
      y: num(raw.y),
      w: Math.max(200, num(raw.w, preset.w)),
      h: Math.max(200, num(raw.h, preset.h)),
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "未命名页",
      ratio,
      order: Math.max(0, Math.trunc(num(raw.order, 0))),
      fillColor: typeof raw.fillColor === "string" && raw.fillColor ? raw.fillColor : "#ffffff",
      z: layerOf(raw),
    };
  }
  return null;
}

/* 笔记和画面的正文不归 items.json 管：一篇笔记是 <画布>/notes/<块id>.md，
   一幅画面是 <画布>/pictures/<块id>.json。
   运行时对象上那些字段只是从文件里读回来的缓存，
   存回去就成一份数据两处摆，改一处漏一处。 */
export function toPersisted(item) {
  if (item.type === "note") {
    const { source, ...rest } = item;
    return rest;
  }
  if (item.type === "picture") {
    /* 手绘一笔就上百个点，整幅塞进 items.json 会把这个画布的读写一起拖慢 */
    const { cmds, ...rest } = item;
    return rest;
  }
  if (item.type === "gen") {
    /* 同理：提示词和参数只认 genpanels/<块id>.json。
       出的那张图不在里面——它和 img 块一样是 images/ 里的真文件，路径记在块上，
       删块、复制才有个统一的按引用清的办法 */
    const { prompt, negative, imageW, imageH, steps, cfg, seed, ...rest } = item;
    return rest;
  }
  if (item.type === "file" || item.type === "ebook") {
    /* 阅读层临时摊开的标记不能落盘：文件面板在 items.json 里永远是封面态，
       哪怕用户在阅读态中途触发了保存也不会把内容态写回去 */
    const { __readerOpen, ...rest } = item;
    return rest;
  }
  if (item.type === "wxarticle" && item.src) {
    /* 公众号正文的真源是 files/*.wxarticle（图片另在 wx-assets/），
       item.blocks 只是打开时读进内存的工作副本；写进 items.json 就是一份数据两处存，
       还会把几十 MB 展开后的 html 一起写进去。无 src 的老块才需要留在块上。 */
    const { blocks, ...rest } = item;
    return rest;
  }
  if (item.type === "ttarticle" && item.src) {
    /* 头条正文真源是 files/*.ttarticle（图片另在 tt-assets/），块上只留定位字段 */
    const { blocks, ...rest } = item;
    return rest;
  }
  return item;
}
