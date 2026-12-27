/* canvas-items/makes.js —— 从 canvas-items.js 拆出（导出名不变，入口统一 re-export）。 */

import { PLAYLIST_DEFAULT_HEIGHT, PLAYLIST_DEFAULT_WIDTH, AUDIO_DEFAULT_HEIGHT, AUDIO_DEFAULT_WIDTH, FILE_THUMB_HEIGHT, FILE_THUMB_WIDTH, BORDER_DEFAULT_WIDTH, CHART_DEFAULT_HEIGHT, CHART_DEFAULT_WIDTH, CARD_DEFAULT_BORDER_WIDTH, CARD_DEFAULT_RADIUS, DEFAULT_BORDER, ARROW_SIZE_DEFAULT, EBOOK_DEFAULT_HEIGHT, EBOOK_DEFAULT_WIDTH, EBOOK_PANEL_RADIUS, EBOOK_PANEL_STYLE_ID, FILE_DEFAULT_HEIGHT, FILE_DEFAULT_WIDTH, FILE_TEXT_EXPANDED_HEIGHT, FILE_TEXT_WIDTH, LINE_WIDTH_DEFAULT, LINK_DEFAULT_HEIGHT, LINK_DEFAULT_WIDTH, LINK_TEXT_MAX, PAGE_RATIOS, PDF_DEFAULT_HEIGHT, PDF_DEFAULT_WIDTH, PICTURE_DEFAULT_HEIGHT, PICTURE_DEFAULT_WIDTH, TEXT_DEFAULT_RADIUS, TEXT_DEFAULT_WIDTH, TEXT_LINE_HEIGHT_DEFAULT, VIDEO_DEFAULT_HEIGHT, VIDEO_DEFAULT_WIDTH } from "./constants.js";
import { FILE_PANEL_STYLE_DEFAULT, articlePanelStyleDefaultId, filePanelStyleOf } from "./file-panel-styles.js";
import { DEFAULT_CHART_STYLE } from "./mermaid-render.js";
import { isPdfExt } from "./dom-files.js";
import { accentStroke, newId, ratio } from "./util.js";
import { CHART_SAMPLE } from "../canvas/chart-types.js";

export function makeBox(type, x1, y1, x2, y2) {
  return {
    id: newId(),
    internal: true,
    type,
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.max(1, Math.abs(x2 - x1)),
    h: Math.max(1, Math.abs(y2 - y1)),
    borderColor: DEFAULT_BORDER,
    fillColor: "",
    borderWidth: BORDER_DEFAULT_WIDTH,
    radius: 0,
  };
}

export function makeLine(type, x1, y1, x2, y2) {
  return {
    id: newId(),
    internal: true,
    type,
    x: x1,
    y: y1,
    x2,
    y2,
    borderColor: accentStroke(),
    lineWidth: LINE_WIDTH_DEFAULT,
    arrowSize: ARROW_SIZE_DEFAULT,
    label: "",
  };
}

/* minH > 0 时文字块至少保持这么高（文字工具拖出来的块）；粘贴的文字不设下限。 */
export function makeText(x, y, w = TEXT_DEFAULT_WIDTH, minH = 0) {
  return {
    id: newId(),
    internal: true,
    type: "text",
    x,
    y,
    w: Math.max(40, w),
    text: "",
    /* 纯文字：字色留空跟随主题前景，底色和边框默认都透明 */
    color: "",
    fillColor: "",
    borderColor: "",
    h: 0,
    minH: Math.max(0, minH),
    fontSize: 14,
    bordered: false,
    borderWidth: BORDER_DEFAULT_WIDTH,
    radius: TEXT_DEFAULT_RADIUS,
    /* 文字块的对齐：水平左/中/右，垂直顶/中/底（垂直要块被拉高才看得出来） */
    align: "left",
    vAlign: "top",
    /* 字体样式默认都是关的；行高 1.5 与样式表一致 */
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    lineHeight: TEXT_LINE_HEIGHT_DEFAULT,
  };
}

/* 图片块两种存在方式：拷贝态 src 是画布 images/ 里的相对路径，引用态是原图绝对路径。 */
export function makeImage(x, y, w, h, src, linked = false) {
  return {
    id: newId(),
    internal: true,
    type: "image",
    x,
    y,
    w,
    h,
    src,
    linked: Boolean(linked),
    borderColor: "",
    borderWidth: BORDER_DEFAULT_WIDTH,
    radius: CARD_DEFAULT_RADIUS,
  };
}

/* 跳转面板：默认是透明底、带下划线的轻量文字链接；targetSpace 空串表示本画布。
   text 是用户自定义的显示文字，留空时由渲染层回退到 targetLabel。 */
export function makeLink(x, y, targetId = "", targetSpace = "", targetLabel = "", text = "") {
  return {
    id: newId(),
    internal: true,
    type: "link",
    x,
    y,
    w: LINK_DEFAULT_WIDTH,
    h: LINK_DEFAULT_HEIGHT,
    targetId,
    targetSpace,
    targetLabel,
    text: String(text || "").slice(0, LINK_TEXT_MAX),
    borderColor: "",
    fillColor: "",
    iconColor: "",
    borderWidth: 0,
    radius: CARD_DEFAULT_RADIUS,
    /* 默认宽度跟着文字走；只有用户手动拖过宽度才切成固定值 */
    manualWidth: false,
  };
}

/* 提案页框：一块就是一张客户要看的页，内容按「块心落在页里」归页 */
export function makePage(x, y, ratio = "a4", title = "未命名页", order = 0) {
  const preset = PAGE_RATIOS[ratio] || PAGE_RATIOS.a4;
  return {
    id: newId(),
    internal: true,
    type: "page",
    x,
    y,
    w: preset.w,
    h: preset.h,
    title,
    ratio: PAGE_RATIOS[ratio] ? ratio : "a4",
    order: Math.max(0, Math.trunc(Number(order) || 0)),
    fillColor: "#ffffff",
    /* 页框永远垫在内容底下：新建时给负层，后来的块自然盖在它上面 */
    z: -1,
  };
}

export function makePlaylist(x, y, title = "未命名歌单") {
  return {
    id: newId(),
    internal: true,
    type: "playlist",
    x,
    y,
    w: PLAYLIST_DEFAULT_WIDTH,
    h: PLAYLIST_DEFAULT_HEIGHT,
    title: String(title || "未命名歌单").slice(0, 80),
    tracks: [],
    radius: CARD_DEFAULT_RADIUS,
  };
}

export function makeAudio(x, y, name, src, linked = false) {
  return {
    id: newId(),
    internal: true,
    type: "audio",
    x,
    y,
    w: AUDIO_DEFAULT_WIDTH,
    h: AUDIO_DEFAULT_HEIGHT,
    view: "content",
    src,
    name,
    linked: Boolean(linked),
    title: String(name || "").replace(/\.[^./\\]+$/, "").trim(),
    artist: "",
    category: "",
  };
}

/* 视频块只有缩略图卡这一种形态：播放全在独立窗口里，
   块上记的是片名、封面、引用方式，没有播放器状态。
   audioRel 是历史遗留（老画布就地转过音轨），删块时后端要拿它清副本。 */
export function makeVideo(x, y, name, src, linked, size = 0) {
  return {
    id: newId(),
    internal: true,
    type: "video",
    x,
    y,
    w: FILE_THUMB_WIDTH,
    h: FILE_THUMB_HEIGHT,
    src,
    name,
    /* 文件体积：卡片副标题「视频 · MKV · 2.1 GB」用；老块进视野时会补查 */
    size: Math.max(0, Number(size) || 0),
    linked: Boolean(linked),
    sized: false,
    audioRel: "",
    title: "",
    coverKey: "",
    coverCustom: false,
    coverSrc: "",
    coverPreset: "",
    coverAuto: false,
    coverOff: false,
  };
}

/* 画面块：正文就是那份指令列表，跟着 items.json 一起走。
   坐标是块内的画面坐标，和块自身的左上角同原点，可以出现负数。 */
export function makePicture(x, y, w = PICTURE_DEFAULT_WIDTH, h = PICTURE_DEFAULT_HEIGHT) {
  return {
    id: newId(),
    internal: true,
    type: "picture",
    x,
    y,
    w,
    h,
    cmds: [],
    symbols: {},
    hidden: [],
    /* 一套光先不挂：没写 light 的块，渲染输出必须和今天逐字相同 */
    light: null,
    paperColor: "",
    borderColor: DEFAULT_BORDER,
    borderWidth: CARD_DEFAULT_BORDER_WIDTH,
    radius: CARD_DEFAULT_RADIUS,
  };
}

/* 底面那一圈点：poly 是墙、roof 是檐，写法一样，所以收点的活儿共用一份。
   不认贝塞尔边（写 c1/c2 是要弧，这儿只会按折线走，等于悄悄把弧拉直）；
   相邻重合、首尾闭合重复的点都收掉（那是零长的墙，挤出来的面片会歪）。 */

/* 图表块：内置 Mermaid，新插入时先给一段能看清效果的流程图，用户双击改成自己的。
   源码放在 chart-types.js（没有依赖的叶子模块），那边 Markdown 工具栏也要用。 */
export { CHART_SAMPLE };

export function makeChart(x, y, source = CHART_SAMPLE) {
  return {
    id: newId(),
    internal: true,
    type: "chart",
    x,
    y,
    w: CHART_DEFAULT_WIDTH,
    h: CHART_DEFAULT_HEIGHT,
    source,
    chartStyle: DEFAULT_CHART_STYLE,
    borderColor: DEFAULT_BORDER,
    fillColor: "",
    borderWidth: CARD_DEFAULT_BORDER_WIDTH,
    radius: CARD_DEFAULT_RADIUS,
  };
}

/* 文件块只存定位用的路径和卡片上要显示的名字/体积/扩展名，内容不进 items.json。
   拷贝态 src 是画布 files/ 里的相对路径，引用态是原文件绝对路径。
   文本块给一个能读几行的默认高度，PDF 块按 A4 竖排给一屏，剩下由用户自己拉。 */
export function fileBlockSize() {
  /* 新导入的文件块统一 136×211 的缩略图面板：PDF、文本、电子书、音频、视频
     都一样。以前按类型给不同尺寸（PDF 420×560、文本 420×320），
     一堆文件铺在画布上高矮不齐，读起来乱 */
  return { w: FILE_THUMB_WIDTH, h: FILE_THUMB_HEIGHT };
}

export function makeFile(x, y, info) {
  const text = info.text === true;
  const linked = Boolean(info.linked);
  const size = fileBlockSize(info);
  return {
    id: newId(),
    internal: true,
    type: "file",
    x,
    y,
    w: size.w,
    h: size.h,
    src: linked ? info.path : info.rel,
    name: info.name || "未命名文件",
    ext: info.ext || "",
    size: Math.max(0, Number(info.size) || 0),
    text,
    linked,
    borderColor: "",
    fillColor: "",
    borderWidth: CARD_DEFAULT_BORDER_WIDTH,
    /* 文件面板默认是果冻便签风格，圆角跟风格基准走；用户还能单独改风格和圆角 */
    radius: filePanelStyleOf({ panelStyle: FILE_PANEL_STYLE_DEFAULT }).radius,
    panelStyle: FILE_PANEL_STYLE_DEFAULT,
    coverPreset: "",
  };
}

/* 电子书块只记书在哪儿、读到第几章；正文每次现读，不往 items.json 里存书页。
   拷贝态 src 是画布 files/ 里的相对路径，引用态是原书绝对路径。 */
export function makeEbook(x, y, name, src, linked = false, size = 0) {
  return {
    id: newId(),
    internal: true,
    type: "ebook",
    x,
    y,
    w: EBOOK_DEFAULT_WIDTH,
    h: EBOOK_DEFAULT_HEIGHT,
    src,
    name: name || "未命名电子书",
    /* 体积要记下来：书封副标题显示「作者 · 大小」，缺了就是 0 B */
    size: Math.max(0, Number(size) || 0),
    linked: Boolean(linked),
    chapter: 0,
    coverPreset: "",
    panelStyle: EBOOK_PANEL_STYLE_ID,
    radius: EBOOK_PANEL_RADIUS,
  };
}

/* 公众号文章块：整篇文章（title + blocks）直接存在块上，跟 items.json 走，
   不像 file 那样另开正文文件。画布上只露一张封面卡，双击进专用全屏层读写。
   blocks = [{ type, source, html, safe, note }]，每条自带内联 HTML 和源数据。 */
/* 公众号文章是一份真实文件：files/ 下的 <时间戳>.wxarticle，正文是 JSON。
   块本身只记定位字段（src/size/name/ext/text/linked），跟普通文件块一套，
   所以封面卡、真实大小、重命名、删除清文件全都能复用文件机制。
   info 是后端 createCanvasFile 的返回；缺省时用 title/blocks 造一份空壳，
   兼容阶段 1 那种「还没落文件」的旧调用。 */
export function makeWxarticle(x, y, info = null) {
  const size = info ? fileBlockSize() : { w: FILE_THUMB_WIDTH, h: FILE_THUMB_HEIGHT };
  const created = info && typeof info === "object" ? info : null;
  return {
    id: newId(),
    internal: true,
    type: "wxarticle",
    x,
    y,
    w: size.w,
    h: size.h,
    src: created ? (created.linked ? created.path : created.rel) : "",
    name: created?.name || "公众号",
    ext: "wxarticle",
    size: Math.max(0, Number(created?.size) || 0),
    text: true,
    linked: Boolean(created?.linked),
    /* 阶段 1 老数据兜底：没有文件时正文还在块上；一旦落了文件就以文件为准 */
    title: created ? "" : "公众号",
    blocks: [],
    borderColor: "",
    fillColor: "",
    borderWidth: CARD_DEFAULT_BORDER_WIDTH,
    panelStyle: articlePanelStyleDefaultId("wxarticle"),
    radius: filePanelStyleOf({ panelStyle: articlePanelStyleDefaultId("wxarticle") }).radius,
  };
}

/* 头条文章块：与公众号同一套「files/ 下的 .ttarticle 真实文件 + 块只记定位字段」。
   info 是后端 createCanvasFile 的返回。 */
export function makeTtArticle(x, y, info = null) {
  const size = info ? fileBlockSize() : { w: FILE_THUMB_WIDTH, h: FILE_THUMB_HEIGHT };
  const created = info && typeof info === "object" ? info : null;
  return {
    id: newId(),
    internal: true,
    type: "ttarticle",
    x,
    y,
    w: size.w,
    h: size.h,
    src: created ? (created.linked ? created.path : created.rel) : "",
    name: created?.name || "头条文章",
    ext: "ttarticle",
    size: Math.max(0, Number(created?.size) || 0),
    text: true,
    linked: Boolean(created?.linked),
    title: created ? "" : "头条文章",
    extendLink: "",
    blocks: [],
    borderColor: "",
    fillColor: "",
    borderWidth: CARD_DEFAULT_BORDER_WIDTH,
    panelStyle: articlePanelStyleDefaultId("ttarticle"),
    radius: filePanelStyleOf({ panelStyle: articlePanelStyleDefaultId("ttarticle") }).radius,
  };
}

/* 连线的端点只记「挂在哪个块的哪条边」，坐标每次由块几何现算 */

export function makeConnector(fromId, fromSide, toId) {
  return {
    id: newId(),
    type: "connector",
    from: { item: fromId, side: fromSide || "auto" },
    to: { item: toId, side: "auto" },
    shape: "curve",
    arrow: "end",
    color: accentStroke(),
    label: "",
  };
}

/** 图元包围盒（世界坐标）；文字高度取渲染后的实际高度。 */
