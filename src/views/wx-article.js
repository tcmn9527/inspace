/* wx-article.js —— 公众号文章的全屏读写层（阶段 1）。
 *
 * 形态沿用阶段 0 demo：阅读态本身就是「粘贴到公众号后读者看到的样子」——
 * 正文走 wechatFilter() 渲染（剥 class/style 标签/SVG、去复杂布局），只留内联样式；
 * 编辑态左侧是「公众号安全」的元素选区，右侧所见即所得。
 *
 * 为什么不用 reader.js：那是为文件/EPUB/PDF 设计的 3200 行框架（目录、批注、
 * 翻页、字体），文章不需要这些，硬塞会到处加分支。这里独立轻量层，z-index 与
 * reader-root 同级（80），两者互斥不会同时打开。
 *
 * 数据：整篇存在块的 item.title + item.blocks 上，跟 items.json 走；
 * 编辑后经 deps.scheduleItemsSave() 落盘。样式常量 import 自 export/assets.js，
 * 与「公众号导出」同源，避免两处漂移（R6 一致性的技术保证）。 */

import { CARD_FILL, FONT_STACK_ATTR as FONT, WECHAT_WIDTH } from "./export/assets.js";
import { openColorPicker, closeColorPicker, parseGradient, buildGradient } from "./color-picker.js";

/* 右侧工具栏图标：跟 reader.js 的 ICONS 同一套线性 SVG 语气，viewBox 20×20。
   公众号粘到微信后字号/主题/字体/纸张底色都不保留，所以不放那几个按钮，
   只留本层用得上的：退出、阅读/编辑切换、存模板、复制全文。 */
const T_ICONS = {
  /* 返回画布：和 reader.js 的 ICONS.back 同一枚（用户四方案里选的 A·简洁箭头），
     工具条顶部语义是「返回」而非「关闭」。 */
  exit:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4.5m0 0 4.2-4.2M4.5 10l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  edit:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 16.6l.9-3.5 9.1-9.1 2.7 2.7-9.1 9.1-3.6.8Z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M12.1 5.3l2.6 2.6" stroke="currentColor" stroke-width="1.35"/></svg>',
  read:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10C4 6.8 6.8 5 10 5s6 1.8 7.8 5c-1.8 3.2-4.6 5-7.8 5s-6-1.8-7.8-5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  tpl:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.4" y="3.2" width="13.2" height="13.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6.6 7.4h6.8M6.6 10h6.8M6.6 12.6h4.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  copy:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.6" height="9.6" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M13 7V5.1c0-.9-.7-1.6-1.6-1.6H5.1C4.2 3.5 3.5 4.2 3.5 5.1v6.3c0 .9.7 1.6 1.6 1.6H7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  /* 块格式条的删除：垃圾桶线性图标，和其余工具同一套 1.3 笔画 */
  trash:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.4 6h11.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M8 6V4.6c0-.6.4-1 1-1h2c.6 0 1 .4 1 1V6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M6.2 6l.7 8.9c.1.8.7 1.4 1.5 1.4h3.2c.8 0 1.4-.6 1.5-1.4L13.8 6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M8.7 9.1v4.3M11.3 9.1v4.3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  /* 从公众号链接导入：用链环图标表达「贴链接」，不再用向下箭头 + 托盘
     （那个看着像把当前文章下载下来）。和其余工具按钮同一套 1.3 线性笔画。 */
  import:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.6 15H6.8a4.4 4.4 0 0 1 0-8.8h1.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M11.4 6.2h1.8a4.4 4.4 0 0 1 0 8.8h-1.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M7.1 10.6h5.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  /* 元素选区左右互换：点一下把选区移到右侧、正文移到左侧 */
  flip:
    '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 6h11l-3-3M15 12H4l3 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};


let deps = {};
let root = null;
let ui = null;
let host = null; // 当前 item
let hostEl = null;
let mode = "edit"; // 'edit' | 'read'
let editorHtmlBackup = null; // 进阅读态前的原始可编辑 DOM
let active = false;
let toastTimer = 0;
/* 资源选择：画布面板走弹层、本地图片走隐藏 file input；两条路径都在插入前转成内联 base64 */
let pickItems = [];
let pickFilter = "all";
let pickIndex = 0;
let pickBusy = false;
let localImageBusy = false;
let pickerOpenSeq = 0;
let pickRenderSeq = 0;      /* 每次重渲染 +1，作废上一轮尚未回填的缩略图 */
let pickThumbQ = [];        /* 缩略图生成队列：串行跑，避免几十张图表同时渲染卡住 */
let pickThumbBusy = false;
let wxImgUrls = new Map(); // images/ 相对路径 → 可显示 URL
let wxImportBusy = false;
let wxImportSeq = 0;
/* 当前选中块（正文格式条改已有块）；元素选区已无全局配色/字号控件，新插入块走默认 */
let selBlockId = null;
/* 格式条「复制」按钮复制的整块数据：走内存传递，粘贴时一次性消费。
   WebView2 里 execCommand(copy) 写进剪贴板的自定义 MIME 在 paste 时读不回来，
   所以本工具内复制→粘贴只认这份内存数据；系统剪贴板仅作贴到外部编辑器的兜底。 */
let wxaCopyBlocks = null;
/* 正文落在真实 .wxarticle 文件里：articleBody 保存后端给的写回基线
   （format/crlf/stamp），每次编辑防抖写回，退出时强制落一次。 */
let articleBody = null;
let saveTimer = 0;

/* 全文模板列表存 localStorage（阶段 1 简化；阶段 2 接 article-templates.js 画布分组，
   后者目前提取的是样式骨架，与「含示例文案的全文模板」语义不同，故先独立）。 */
const LS_TPL = "inspace.wxarticle.templates";
function loadTemplates() {
  try { return JSON.parse(localStorage.getItem(LS_TPL)) || []; } catch { return []; }
}
function saveTemplates(list) {
  try { localStorage.setItem(LS_TPL, JSON.stringify(list)); } catch { /* 满了就算了 */ }
}

/* 元素选区宽度：可拖右边界调整，记住上次宽度。默认 264px，与 CSS 保持一致。 */
const PALETTE_W_MIN = 180;
const PALETTE_W_MAX = 480;
const PALETTE_W_DEFAULT = 264;
const LS_PAL_W = "inspace.wxarticle.paletteWidth";
/* 元素选区是否翻到右侧：和宽度一样记住上次选择 */
const LS_PAL_FLIP = "inspace.wxarticle.paletteFlipped";
let paletteFlipped = false;
function loadPaletteFlipped() {
  return localStorage.getItem(LS_PAL_FLIP) === "1";
}
function savePaletteFlipped(flipped) {
  try { localStorage.setItem(LS_PAL_FLIP, flipped ? "1" : "0"); } catch { /* 满了就算了 */ }
}
/* 把翻转状态落到 DOM：grid 列对调 + palette/resize 的边框与位置由 CSS 的
   .is-flipped 规则处理；按钮 title 跟着语义走。 */
function applyPaletteFlipped(flipped) {
  paletteFlipped = flipped;
  ui?.workspace?.classList.toggle("is-flipped", flipped);
  /* 工具条本来浮在 root 右侧；选区翻到右侧后它会压在选区上，
     _ROOT 上加同名 class 让 CSS 把工具条挪到左侧（正文那边）。 */
  root?.classList.toggle("is-flipped", flipped);
  if (ui?.flipBtn) {
    ui.flipBtn.title = flipped ? "把元素选区移回左侧" : "把元素选区移到右侧";
    ui.flipBtn.setAttribute("aria-label", ui.flipBtn.title);
  }
  /* 正文区左右位置变了，浮在块上的格式条要跟着重贴 */
  if (active) positionFmt();
}
function loadPaletteWidth() {
  const n = Number(localStorage.getItem(LS_PAL_W));
  return Number.isFinite(n) && n >= PALETTE_W_MIN && n <= PALETTE_W_MAX ? n : PALETTE_W_DEFAULT;
}
function savePaletteWidth(w) {
  try { localStorage.setItem(LS_PAL_W, String(w)); } catch { /* 满了就算了 */ }
}

/* ---------------- 元素选区：持久状态 ----------------
   分类是一行扁平标签（全部 / 各元素组 / ★收藏 / 我的模板），没有二级树。
   收藏存 localStorage 跨文章保留，key 用 elKey（有 id 用 id，否则用 name），改名不丢收藏。
   元素再多分类标签数不变（取决于 group 数），靠搜索 + 虚拟滚动承载。 */
const LS_PAL_FAV = "inspace.wxarticle.paletteFavorites";
const PAL_SEARCH_LIMIT = 50;        // 搜索结果首批显示条数，其余点「显示更多」再展开
const DEFAULT_PAL_FAV = ["居中大标题", "竖线二级标题", "正文段落", "金句高亮", "分隔线", "引用段"];
let palFav = new Set();
let palFilter = "all";              // all | g:<分组名> | fav | tpl
let palSearch = "";
let palSearchShowAll = false;       // 搜索结果是否已点「显示更多」展开全部
let palSearchTimer = 0;             // 搜索防抖定时器

/* 元素稳定 key：优先显式 id，缺省回退 name（内置元素都没 id，等价旧行为） */
function elKey(el) { return String(el?.id || el?.name || ""); }
function elementRefByKey(key) {
  for (let gi = 0; gi < ELEMENTS.length; gi++) {
    const ei = ELEMENTS[gi].items.findIndex((it) => elKey(it) === key);
    if (ei >= 0) return { gi, ei, el: ELEMENTS[gi].items[ei], group: ELEMENTS[gi] };
  }
  return null;
}
/* 读取旧数据时把 key 迁移成稳定的 elKey：直接命中则保留，否则按旧 name 找回元素再取新 key */
function migratePalKey(k) {
  if (typeof k !== "string" || !k) return null;
  if (elementRefByKey(k)) return k;
  for (const g of ELEMENTS) for (const it of g.items) if (it.name === k) return elKey(it);
  return null;
}
function loadPalettePrefs() {
  let f;
  try { f = JSON.parse(localStorage.getItem(LS_PAL_FAV)); } catch { /* 读不到用默认 */ }
  const favRaw = Array.isArray(f) ? f : DEFAULT_PAL_FAV;
  const favMigrated = favRaw.map(migratePalKey).filter(Boolean);
  palFav = new Set(favMigrated);
  /* 旧 name 数据迁移成稳定 key 后回写一次（仅内容有变化时），避免每次启动重复迁移 */
  if (JSON.stringify(favMigrated) !== JSON.stringify(favRaw)) savePalettePrefs();
}
function savePalettePrefs() {
  try {
    localStorage.setItem(LS_PAL_FAV, JSON.stringify([...palFav]));
  } catch { /* 满了就算了 */ }
}

/* ---------------- 公众号内联样式（与 export/assets.js 同源） ---------------- */
const S = {
  p: `margin:0 0 16px;font-size:17px;line-height:1.9;color:#2b2622;letter-spacing:.4px;text-align:justify;font-family:${FONT};`,
  pInd: `text-indent:2em;`,
  h1: `margin:0 0 20px;font-size:30px;line-height:1.35;color:#9c3b1f;font-weight:700;letter-spacing:1px;text-align:center;font-family:${FONT};`,
  h2: `margin:34px 0 14px;font-size:21px;line-height:1.45;color:#2b2622;font-weight:700;letter-spacing:.5px;border-left:4px solid #9c3b1f;padding-left:12px;font-family:${FONT};`,
  h3: `display:inline-block;margin:24px 0 12px;font-size:18px;line-height:1.5;color:#9c3b1f;font-weight:700;background:#f7ece6;padding:4px 12px;border-radius:4px;font-family:${FONT};`,
  quote: `margin:18px 0;padding:14px 16px;background:${CARD_FILL};border-left:3px solid #e6d8c4;border-radius:0 6px 6px 0;font-size:16px;line-height:1.8;color:#5b5248;font-family:${FONT};`,
  gold: `margin:22px 0;padding:18px 16px;text-align:center;background:#fbf7ef;border:1px solid #e6d8c4;border-radius:10px;font-size:19px;line-height:1.7;color:#9c3b1f;font-weight:700;letter-spacing:1px;font-family:${FONT};`,
  rule: `height:0;border-top:1px solid #9c3b1f;margin:26px 0;font-size:0;line-height:0;`,
  follow: `margin:28px 0 0;padding:16px;text-align:center;background:#f7ece6;border-radius:10px;font-size:15px;line-height:1.8;color:#9c3b1f;font-weight:600;font-family:${FONT};`,
  img: `margin:18px 0;text-align:center;font-size:14px;line-height:1.7;color:#8a7f70;font-family:${FONT};`,
  imgBox: `margin:0 auto 8px;width:100%;max-width:560px;height:180px;background:#f0e9dc;border:1px dashed #c9bba4;border-radius:8px;display:flex;align-items:center;justify-content:center;color:#a89b89;font-size:14px`,
  /* 新增标题/段落 demo：仍是纯内联样式，不用 class / style 标签 / CSS 变量 / 渐变 */
  sub: `margin:0 0 24px;text-align:center;font-size:15px;line-height:1.7;color:#8a7f70;letter-spacing:.5px;font-family:${FONT};`,
  lineTitle: `margin:30px 0;text-align:center;font-size:21px;line-height:1.5;color:#9c3b1f;font-weight:700;letter-spacing:2px;font-family:${FONT};`,
  line: `display:inline-block;width:42px;height:0;border-top:1px solid #e6d8c4;vertical-align:middle;margin:0 12px;`,
  numTitle: `margin:30px 0 14px;font-size:20px;line-height:1.5;color:#2b2622;font-weight:700;font-family:${FONT};`,
  numBadge: `display:inline-block;background:#9c3b1f;color:#ffffff;font-size:15px;padding:3px 9px;border-radius:4px;margin-right:10px;`,
  centerLineTitle: `margin:32px 0 20px;text-align:center;font-size:26px;line-height:1.4;color:#9c3b1f;font-weight:700;letter-spacing:2px;font-family:${FONT};`,
  shortLine: `display:inline-block;width:40px;height:0;border-top:2px solid #9c3b1f;margin-top:12px;`,
  bubbleL: `max-width:82%;margin:0 0 12px;padding:10px 14px;background:#f7ece6;border-radius:10px 10px 10px 2px;font-size:16px;line-height:1.8;color:#2b2622;font-family:${FONT};`,
  bubbleR: `max-width:82%;margin:0 0 12px 18%;padding:10px 14px;background:#fbf7ef;border-radius:10px 10px 2px 10px;font-size:16px;line-height:1.8;color:#2b2622;font-family:${FONT};`,
  step: `margin:0 0 12px;font-size:17px;line-height:1.9;color:#2b2622;font-family:${FONT};`,
  stepNo: `display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;background:#f7ece6;color:#9c3b1f;border-radius:50%;font-size:14px;margin-right:8px;`,
  check: `margin:0 0 10px;font-size:17px;line-height:1.8;color:#2b2622;font-family:${FONT};`,
  checkMark: `color:#9c3b1f;font-weight:700;margin-right:8px;`,
  note: `margin:18px 0;padding:12px 14px;background:#f5f2ec;border-radius:6px;font-size:14px;line-height:1.65;color:#8a7f70;font-family:${FONT};`,
};
/* ---------- 配色 / 字号：8 组预设 + 自定义（色盘） ----------
   公众号只保留内联样式，所以颜色/字号最终都写进每个块的 style。
   S 里的红棕是「基准色」，套用目标色板时把基准色替换成目标语义色即可，
   不必改 ELEMENTS 里的任何 build()。 */
const PALETTES = {
  red:    { name: "红棕", accent: "#9c3b1f", ink: "#2b2622", soft: "#f7ece6", soft2: "#fbf7ef", line: "#e6d8c4", muted: "#8a7f70" },
  black:  { name: "墨黑", accent: "#2b2622", ink: "#242424", soft: "#f2f0ed", soft2: "#faf8f5", line: "#d9d5cf", muted: "#7a746d" },
  navy:   { name: "藏蓝", accent: "#2f5597", ink: "#1b3668", soft: "#ecf1fa", soft2: "#f5f8fd", line: "#ccd8ec", muted: "#6b7891" },
  green:  { name: "墨绿", accent: "#2f6b4f", ink: "#1b3f2c", soft: "#ebf3ee", soft2: "#f5faf7", line: "#cfe0d5", muted: "#6d8175" },
  orange: { name: "暖橙", accent: "#c4641f", ink: "#4a2a10", soft: "#fdf0e2", soft2: "#fff8f0", line: "#eddcc4", muted: "#8a7965" },
  purple: { name: "紫调", accent: "#6b4c8a", ink: "#3b234f", soft: "#f2ecf7", soft2: "#faf6fd", line: "#ddd0e8", muted: "#857792" },
  teal:   { name: "青灰", accent: "#2f6f76", ink: "#16383d", soft: "#e9f2f3", soft2: "#f4fafa", line: "#c9dfe1", muted: "#6d8285" },
  rose:   { name: "玫红", accent: "#b23a63", ink: "#521c36", soft: "#faeaf0", soft2: "#fdf4f7", line: "#eccbd8", muted: "#957383" },
};
const PALETTE_IDS = Object.keys(PALETTES);
const COLOR_KEYS = ["accent", "ink", "soft", "soft2", "line", "muted"];
const SIZE_STEPS = [
  { id: "compact", label: "紧凑", scale: 0.88 },
  { id: "normal", label: "标准", scale: 1 },
  { id: "loose", label: "宽松", scale: 1.18 },
];
const DEFAULT_PAL = "red";
const DEFAULT_SIZE = "normal";
/* CSSOM 在改颜色时会把 style 重排成 `font-size: 17px`（冒号后带空格）；
   字号档缩放必须同时认紧凑写法和这种序列化写法，否则换一次配色后字号就再也匹配不到。 */
const FONT_SIZE_RE = /font-size:\s*(\d+(?:\.\d+)?)px/g;
const hexToRgb = (h) => {
  const s = String(h || "").replace("#", "");
  const v = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  const n = parseInt(v, 16);
  return Number.isFinite(n) ? { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 } : null;
};
const rgbToHex = (r, g, b) => "#" + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("");
function mixWhite(hex, ratio) {
  const c = hexToRgb(hex);
  if (!c) return hex;
  return rgbToHex(c.r * (1 - ratio) + 255 * ratio, c.g * (1 - ratio) + 255 * ratio, c.b * (1 - ratio) + 255 * ratio);
}
/* 往黑色混：从自定义色派生正文墨色 / 次要文字色，保证它们也跟随色相变化 */
function mixBlack(hex, ratio) {
  const c = hexToRgb(hex);
  if (!c) return hex;
  return rgbToHex(c.r * (1 - ratio), c.g * (1 - ratio), c.b * (1 - ratio));
}
/* 渐变配色 spec：grad:<angle>:<hexA>:<hexB>（hex 不带 #）。
   解析出渐变 CSS 串 + 代表色；代表色取起点，供 border / 文字这类
   不吃渐变的属性继续用，保证换了渐变后这些地方也跟着变。 */
const GRAD_SPEC_RE = /^grad:(-?\d+):([0-9a-f]{6}):([0-9a-f]{6})$/i;
export function parseGradSpec(spec) {
  const m = typeof spec === "string" ? GRAD_SPEC_RE.exec(spec) : null;
  if (!m) return null;
  const angle = Number(m[1]) || 0;
  const from = `#${m[2].toLowerCase()}`;
  const to = `#${m[3].toLowerCase()}`;
  return { angle, from, to, css: `linear-gradient(${angle}deg, ${from}, ${to})` };
}
function paletteOf(spec) {
  const gradSpec = parseGradSpec(spec);
  if (gradSpec) {
    /* 渐变只落在「背景」类槽位（微信支持 background-image 的线性渐变）；
       文字色/边框继续用起点代表色派生单色——微信对 background-clip:text 支持很差，
       强行文字渐变粘过去会透明看不见。soft/soft2 也各自派生浅色渐变，效果更明显。 */
    const softA = mixWhite(gradSpec.from, 0.9);
    const softB = mixWhite(gradSpec.to, 0.9);
    const soft2A = mixWhite(gradSpec.from, 0.95);
    const soft2B = mixWhite(gradSpec.to, 0.95);
    return {
      name: "渐变",
      accent: gradSpec.from,
      gradient: gradSpec.css,
      softGradient: `linear-gradient(${gradSpec.angle}deg, ${softA}, ${softB})`,
      soft2Gradient: `linear-gradient(${gradSpec.angle}deg, ${soft2A}, ${soft2B})`,
      ink: mixBlack(gradSpec.from, 0.56),
      soft: softA,
      soft2: soft2A,
      line: mixWhite(gradSpec.from, 0.78),
      muted: mixBlack(gradSpec.from, 0.3),
    };
  }
  if (typeof spec === "string" && spec.startsWith("custom:")) {
    const hex = "#" + spec.slice(7).replace("#", "");
    const base = PALETTES[DEFAULT_PAL];
    const valid = !!hexToRgb(hex);
    return {
      name: "自定义",
      accent: valid ? hex : base.accent,
      /* 正文 ink / 次要 muted 也必须跟着自定义色派生：
         否则只有 ink 色的正文段落换色时看不到任何变化（切到别的预设色才生效）。 */
      ink: valid ? mixBlack(hex, 0.56) : base.ink,
      soft: valid ? mixWhite(hex, 0.9) : base.soft,
      soft2: valid ? mixWhite(hex, 0.95) : base.soft2,
      line: valid ? mixWhite(hex, 0.78) : base.line,
      muted: valid ? mixBlack(hex, 0.3) : base.muted,
    };
  }
  return PALETTES[spec] || PALETTES[DEFAULT_PAL];
}
const BASE_COLORS = COLOR_KEYS.map((k) => PALETTES[DEFAULT_PAL][k]);
function colorPairs(fromPal, toPal) {
  return COLOR_KEYS.map((k, i) => [fromPal[k] || BASE_COLORS[i], toPal[k] || BASE_COLORS[i]]);
}

/* ---------- 按元素类型的配色策略 ----------
   不同元素对「配色」的响应不一样，统一由这张表控制，避免一刀切：
     大标题(h1)      → 改文字色
     竖线二标题(h2)  → 只改竖线色，文字保持 ink
     底色小标题(h3)  → 改背景 + 文字，文字按对比度自动加深（比背景深）
     正文(p)         → 文字走 ink，段内关键词走 accent
     ……其余类型各自声明自己的颜色槽位。
   slot: { sel, prop, role }
     sel  —— 块内选择器；'' 表示块根本身
     prop —— 写入的 CSS 属性（驼峰）
     role —— 语义色键，见 resolveRole（含"浅底自动加深"等派生色）
*/
const COLOR_STRATEGY = {
  h1: [{ sel: "", prop: "color", role: "accent" }],
  sub: [{ sel: "", prop: "color", role: "muted" }],
  h2: [{ sel: "", prop: "borderLeftColor", role: "accent" }],
  h3: [
    { sel: "", prop: "backgroundColor", role: "soft" },
    { sel: "", prop: "color", role: "onSoftAccent" },
  ],
  p: [
    { sel: "", prop: "color", role: "ink" },
    { sel: "strong,b", prop: "color", role: "accent" },
  ],
  text: [
    { sel: "", prop: "color", role: "ink" },
    { sel: "strong,b", prop: "color", role: "accent" },
  ],
  quote: [
    { sel: "", prop: "borderLeftColor", role: "line" },
    { sel: "", prop: "backgroundColor", role: "soft2" },
    { sel: "", prop: "color", role: "onSoft2Ink" },
  ],
  gold: [
    { sel: "", prop: "backgroundColor", role: "soft2" },
    { sel: "", prop: "borderColor", role: "line" },
    { sel: "", prop: "color", role: "onSoft2Accent" },
  ],
  rule: [{ sel: "", prop: "borderTopColor", role: "accent" }],
  follow: [
    { sel: "", prop: "backgroundColor", role: "soft" },
    { sel: "", prop: "color", role: "onSoftAccent" },
  ],
  lineTitle: [
    { sel: "", prop: "color", role: "accent" },
    { sel: "span", prop: "borderTopColor", role: "line" },
  ],
  numTitle: [
    { sel: "", prop: "color", role: "ink" },
    { sel: "span", prop: "backgroundColor", role: "accent" },
  ],
  centerLineTitle: [
    { sel: "", prop: "color", role: "accent" },
    { sel: "span", prop: "borderTopColor", role: "accent" },
  ],
  bubbleL: [
    { sel: "", prop: "backgroundColor", role: "soft" },
    { sel: "", prop: "color", role: "onSoftInk" },
  ],
  bubbleR: [
    { sel: "", prop: "backgroundColor", role: "soft2" },
    { sel: "", prop: "color", role: "onSoft2Ink" },
  ],
  step: [
    { sel: "", prop: "color", role: "ink" },
    { sel: "span", prop: "backgroundColor", role: "soft" },
    { sel: "span", prop: "color", role: "accent" },
  ],
  check: [
    { sel: "", prop: "color", role: "ink" },
    { sel: "span", prop: "color", role: "accent" },
  ],
  note: [
    { sel: "", prop: "backgroundColor", role: "soft2" },
    { sel: "", prop: "color", role: "muted" },
  ],
  img: [{ sel: "", prop: "color", role: "muted" }],
  image: [{ sel: "", prop: "color", role: "muted" }],
};
/* WCAG 相对亮度与对比度，用于"文字必须比背景深且可读"的自动适配 */
function relLuminance(hex) {
  const c = hexToRgb(hex);
  if (!c) return 0;
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}
function contrastRatio(a, b) {
  const la = relLuminance(a), lb = relLuminance(b);
  const hi = Math.max(la, lb), lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
/* 前景色不够深就逐步往黑色混，直到在背景上达到最低对比度（默认 4.5:1） */
function readableOn(fg, bg, min = 4.5) {
  let out = fg;
  for (let i = 0; i < 10 && contrastRatio(out, bg) < min; i++) out = mixBlack(out, 0.12);
  return out;
}
function resolveRole(role, pal) {
  switch (role) {
    case "onSoftAccent": return readableOn(pal.accent, pal.soft);
    case "onSoft2Accent": return readableOn(pal.accent, pal.soft2);
    case "onSoftInk": return readableOn(pal.ink, pal.soft);
    case "onSoft2Ink": return readableOn(pal.ink, pal.soft2);
    default: return pal[role] || pal.accent;
  }
}
function scaleOf(sizeId) {
  return SIZE_STEPS.find((s) => s.id === sizeId)?.scale ?? 1;
}
/* 把 build() 产出的基准 html 套上目标配色与字号 */
function applyStyle(html, palSpec, sizeId) {
  let out = String(html || "");
  colorPairs(PALETTES[DEFAULT_PAL], paletteOf(palSpec)).forEach(([a, b]) => {
    if (String(a).toLowerCase() !== String(b).toLowerCase()) out = out.split(a).join(b);
  });
  const r = scaleOf(sizeId);
  if (r !== 1) out = out.replace(FONT_SIZE_RE, (m, n) => `font-size:${Math.round(parseFloat(n) * r)}px`);
  return out;
}
/* 就地改一个已渲染块的配色/字号（当前色由 data-wxpal 指定，改完由 syncFromPaper 写回文件） */
function restyleNode(node, palSpec, sizeId) {
  const pal = paletteOf(palSpec);
  const type = node.getAttribute("data-wxblock") || "p";
  const slots = COLOR_STRATEGY[type] || COLOR_STRATEGY.text;
  /* 块根 <section wxa-blk> 自身无样式，承载内联样式的是它的顶层子元素。
     sel:"" 就指这个顶层元素；其余选择器在整块范围内找。 */
  const top = node.firstElementChild || node;
  const targetsOf = (sel) => sel ? [...node.querySelectorAll(sel)] : [top];
  slots.forEach(({ sel, prop, role }) => {
    const color = resolveRole(role, pal);
    const cssProp = prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()); /* 驼峰 → background-color */
    /* 渐变配色：accent 类槽位吃渐变——背景用 background-image，文字用
       background-clip:text（微信 X5 内核支持，公众号渐变标题就是这么做）。
       soft/soft2 背景用各自的浅色渐变。派生可读色（onSoft*）保持单色。 */
    const bgGrad = prop === "backgroundColor" && pal.gradient
      ? (role === "soft" ? pal.softGradient : role === "soft2" ? pal.soft2Gradient : role === "accent" ? pal.gradient : "")
      : "";
    const textGrad = prop === "color" && role === "accent" && pal.gradient ? pal.gradient : "";
    targetsOf(sel).forEach((el) => {
      if (!el?.style) return;
      if (bgGrad) {
        el.dataset.wxGradBg = "1";
        el.style.setProperty("background-image", bgGrad);
        el.style.setProperty("background-color", "transparent");
      } else if (textGrad) {
        el.dataset.wxGradText = "1";
        el.style.setProperty("background-image", textGrad);
        el.style.setProperty("background-clip", "text");
        el.style.setProperty("-webkit-background-clip", "text");
        el.style.setProperty("-webkit-text-fill-color", "transparent");
      } else {
        el.style.setProperty(cssProp, color);
        /* 从渐变切回单色：只清我们自己打标加的样式，不碰 baseline 自带背景 */
        if (el.dataset.wxGradBg) {
          delete el.dataset.wxGradBg;
          el.style.removeProperty("background-image");
        }
        if (el.dataset.wxGradText) {
          delete el.dataset.wxGradText;
          el.style.removeProperty("background-image");
          el.style.removeProperty("background-clip");
          el.style.removeProperty("-webkit-background-clip");
          el.style.removeProperty("-webkit-text-fill-color");
        }
      }
    });
  });
  /* 字号：按目标档 / 当前档的比例缩放块内所有 font-size（与配色解耦） */
  const r = scaleOf(sizeId) / scaleOf(node.getAttribute("data-wxsize") || DEFAULT_SIZE);
  if (Math.abs(r - 1) > 1e-6) {
    node.querySelectorAll("[style]").forEach((el) => {
      const st = el.getAttribute("style") || "";
      el.setAttribute("style", st.replace(FONT_SIZE_RE, (m, n) => `font-size:${Math.round(parseFloat(n) * r)}px`));
    });
  }
  node.setAttribute("data-wxpal", palSpec);
  node.setAttribute("data-wxsize", sizeId);
}
const P = (style, text) => `<p style="${style}">${text}</p>`;
/* 一条块数据 = {id, group, type, source, html, safe, note, pal, size}
   id/group 用于组合块一起改样式；pal/size 记录该块当前配色与字号档。 */
let blockSeq = 0;
/* 打开已有文章时把计数器抬到现有块 id/group 之上：
   build() 用 wbN 生成 id，而模块级 blockSeq 从 0 起，重开文章后新插入块会和旧块重号。
   重号后 querySelector('[data-wxblock-id=...]') 永远命中第一个旧块，
   点新段落时选区与配色工具条会落到旧块上，表现为「点了没弹出来」。 */
function bumpBlockSeq(blocks) {
  (Array.isArray(blocks) ? blocks : []).forEach((b) => {
    const m = /^wb(\d+)$/.exec(String(b?.id || ""));
    if (m) blockSeq = Math.max(blockSeq, Number(m[1]));
    const g = /^wg(\d+)$/.exec(String(b?.group || ""));
    if (g) blockSeq = Math.max(blockSeq, Number(g[1]));
  });
}
const block = (type, source, html, safe = "ok", note = "") => ({
  id: "wb" + (++blockSeq), group: "", type, source, html, safe, note,
  pal: DEFAULT_PAL, size: DEFAULT_SIZE,
});

/* ---------------- 元素选区（一批公众号安全样例，验证交互 + 兼容边界） ---------------- */
const ELEMENTS = [
  { group: "整篇模板", icon: "📚", items: [
    { name: "温暖的来信", thumb: "✉️", safe: "ok", why: "标题+导语+金句+关注引导", type: "tpl", build: () => [
      block("h1", "", P(S.h1, "写给许久未见的你")),
      block("p", "", P(S.p, "见字如面。窗外的桂花又开了，忽然就很想给你写点什么。")),
      block("quote", "", `<blockquote style="${S.quote}">有些关系，不常用联系，却从未真正走远。</blockquote>`),
      block("p", "", P(S.p, "日子照常往前走，愿你在自己的节奏里，慢慢变好。")),
      block("follow", "", P(S.follow, "👇 喜欢这篇文章，记得点个「在看」")),
    ] },
    { name: "清单干货", thumb: "📋", safe: "ok", why: "编号列表+分隔+关注", type: "tpl", build: () => [
      block("h1", "", P(S.h1, "3 个让效率翻倍的小习惯")),
      block("p", "", P(S.p, "不谈大道理，只说今天就能用起来的三件小事。")),
      block("h2", "", P(S.h2, "01 · 先做最难的那件")),
      block("p", "", P(S.p + S.pInd, "把一天里最耗心神的活儿放在精力最好的时段，剩下的都会顺起来。")),
      block("h2", "", P(S.h2, "02 · 给消息定个时间")),
      block("p", "", P(S.p + S.pInd, "集中两三次回复消息，比随时被打断省下更多心力。")),
      block("rule", "", `<div style="${S.rule}"></div>`),
      block("follow", "", P(S.follow, "觉得有用？分享给需要的朋友吧")),
    ] },
  ] },
  { group: "标题", icon: "🔠", items: [
    { name: "居中大标题", thumb: "大", safe: "ok", why: "30px 加粗 · 红棕", build: () => [block("h1", "", P(S.h1, "在这里写下大标题"))] },
    { name: "竖线二级标题", thumb: "二", safe: "ok", why: "左边框 · 21px", build: () => [block("h2", "", P(S.h2, "二级小标题"))] },
    { name: "底色小标题", thumb: "小", safe: "ok", why: "底色块 · 18px", build: () => [block("h3", "", P(S.h3, "小节标题"))] },
    { name: "主副标题组合", thumb: "主副", safe: "ok", why: "大标题 + 灰色副标", build: () => [
      block("h1", "", P(S.h1, "在这里写下大标题")),
      block("sub", "", P(S.sub, "一行灰色小字，把主题说得更清楚")),
    ] },
    { name: "夹线标题", thumb: "夹线", safe: "ok", why: "两侧细线 · 文艺感", build: () => [
      block("lineTitle", "", `<div style="${S.lineTitle}"><span style="${S.line}"></span>在这里写标题<span style="${S.line}"></span></div>`),
    ] },
    { name: "编号标题", thumb: "01", safe: "ok", why: "色块编号 · 清单感", build: () => [
      block("numTitle", "", `<div style="${S.numTitle}"><span style="${S.numBadge}">01</span>清单式小标题</div>`),
    ] },
    { name: "居中细线标题", thumb: "中线", safe: "ok", why: "居中大字 + 短横线", build: () => [
      block("centerLineTitle", "", `<div style="${S.centerLineTitle}">居中细线标题<br><span style="${S.shortLine}"></span></div>`),
    ] },
  ] },
  { group: "段落", icon: "¶", items: [
    { name: "正文段落", thumb: "文", safe: "ok", why: "17px / 1.9 两端对齐", build: () => [block("p", "", P(S.p, "在这里写下正文。公众号正文建议每行不宜过长，行高 1.9 读起来更舒服，段落之间留出呼吸感。"))] },
    { name: "首行缩进段", thumb: "缩进", safe: "ok", why: "text-indent 2em", build: () => [block("p", "", P(S.p + S.pInd, "这是一段首行缩进的正文，适合叙事和长段落阅读。"))] },
    { name: "引用段", thumb: "❝", safe: "ok", why: "浅底 + 左竖线", build: () => [block("quote", "", `<blockquote style="${S.quote}">引用一句耐人寻味的话，会让文章更有层次。</blockquote>`)] },
    { name: "金句高亮", thumb: "★", safe: "ok", why: "居中强调块", build: () => [block("gold", "", `<section style="${S.gold}">把最想说的那句话，放在这里。</section>`)] },
    { name: "对话气泡", thumb: "💬", safe: "ok", why: "左右交替圆角色块", build: () => [
      block("bubbleL", "", `<div style="${S.bubbleL}">左边说：这段对话用圆角气泡呈现。</div>`),
      block("bubbleR", "", `<div style="${S.bubbleR}">右边答：纯色块 + 圆角，粘过去照样保留。</div>`),
    ] },
    { name: "重点强调段", thumb: "强调", safe: "ok", why: "段内加粗 + 变色", build: () => [
      block("p", "", `<p style="${S.p}">普通文字里把 <strong style="color:#9c3b1f;font-weight:700;">关键词</strong> 加粗变色，重点一眼就能看到。</p>`),
    ] },
    { name: "步骤编号段", thumb: "①②③", safe: "ok", why: "彩色序号 + 说明", build: () => [
      block("step", "", `<p style="${S.step}"><span style="${S.stepNo}">①</span>第一步：先做最关键的那一件。</p>`),
      block("step", "", `<p style="${S.step}"><span style="${S.stepNo}">②</span>第二步：给后续动作排个顺序。</p>`),
      block("step", "", `<p style="${S.step}"><span style="${S.stepNo}">③</span>第三步：回头检查是否闭环。</p>`),
    ] },
    { name: "勾选清单段", thumb: "✓", safe: "ok", why: "逐行勾选要点", build: () => [
      block("check", "", `<p style="${S.check}"><span style="${S.checkMark}">✓</span>清单第一项，说完就打勾。</p>`),
      block("check", "", `<p style="${S.check}"><span style="${S.checkMark}">✓</span>清单第二项，节奏保持一致。</p>`),
      block("check", "", `<p style="${S.check}"><span style="${S.checkMark}">✓</span>清单第三项，收尾也别落下。</p>`),
    ] },
    { name: "说明小字", thumb: "注", safe: "ok", why: "灰底小字 · 注释/图注", build: () => [
      block("note", "", `<div style="${S.note}">注：这里是补充说明、图注或脚注，灰底小字不抢正文。</div>`),
    ] },
  ] },
  { group: "小图标 / 装饰", icon: "✨", items: [
    { name: "分隔线", thumb: "—", safe: "ok", why: "纯 border 分隔", build: () => [block("rule", "", `<div style="${S.rule}"></div>`)] },
    { name: "关注引导", thumb: "👇", safe: "ok", why: "emoji + 底色块", build: () => [block("follow", "", P(S.follow, "👇 喜欢就点个「在看」再走呀"))] },
  ] },
  { group: "选择资源", icon: "🧩", items: [
    { name: "从画布选择…", thumb: "🔎", safe: "ok", why: "搜索图片 / 图表", pick: true },
    { name: "从本地选择", thumb: "🖼️", safe: "ok", why: "本地图片 · base64", local: true },
  ] },
];

/* 元素检索/归类元数据：按 name 注入拼音（全拼首字母，空格分隔）与二级子组。
   放在 ELEMENTS 之后单独维护，扩充元素时只在这里补一行即可，不动元素定义本体。 */
const ELEMENT_META = {
  "温暖的来信":   { py: "wndlx wen nuan de lai xin", sub: "整篇样稿" },
  "清单干货":     { py: "qdgh qing dan gan huo", sub: "整篇样稿" },
  "居中大标题":   { py: "jzdbt ju zhong da biao ti", sub: "基础标题" },
  "竖线二级标题": { py: "sxejbt shu xian er ji biao ti", sub: "基础标题" },
  "底色小标题":   { py: "dsxbt di se xiao biao ti", sub: "基础标题" },
  "主副标题组合": { py: "zfbtzh zhu fu biao ti zu he", sub: "组合标题" },
  "夹线标题":     { py: "jxbt jia xian biao ti", sub: "组合标题" },
  "编号标题":     { py: "bhbt bian hao biao ti", sub: "组合标题" },
  "居中细线标题": { py: "jzxxbt ju zhong xi xian biao ti", sub: "组合标题" },
  "正文段落":     { py: "zwdl zheng wen duan luo", sub: "基础正文" },
  "首行缩进段":   { py: "sxsd shou hang suo jin duan", sub: "基础正文" },
  "引用段":       { py: "yyd yin yong duan", sub: "引用强调" },
  "金句高亮":     { py: "jjgl jin ju gao liang", sub: "引用强调" },
  "重点强调段":   { py: "zdqtd zhong dian qiang tiao duan", sub: "引用强调" },
  "对话气泡":     { py: "dhqp dui hua qi pao", sub: "特殊段落" },
  "步骤编号段":   { py: "bzbhd bu zhou bian hao duan", sub: "特殊段落" },
  "勾选清单段":   { py: "gxqdd gou xuan qing dan duan", sub: "特殊段落" },
  "说明小字":     { py: "smxz shuo ming xiao zi", sub: "特殊段落" },
  "分隔线":       { py: "fgx fen ge xian", sub: "装饰" },
  "关注引导":     { py: "gzyd guan zhu yin dao", sub: "装饰" },
  "从画布选择…": { py: "chbxz cong hua bu xuan ze", sub: "资源" },
  "从本地选择":   { py: "cbdxz cong ben di xuan ze", sub: "资源" },
};
ELEMENTS.forEach((g) => g.items.forEach((el) => {
  const m = ELEMENT_META[el.name];
  if (m) { el.py = m.py; el.sub = m.sub; }
}));

loadPalettePrefs(); // ELEMENTS 就绪后再读本地偏好，key 迁移需要查元素表

/* 新建一篇公众号文章时写进 .wxarticle 文件的初始正文（JSON）。
   默认空白：内容由用户从左侧元素选区点选、或套用模板插入，不再塞示例文章。 */
export function defaultArticle() {
  return {
    version: 1,
    title: "公众号",
    blocks: [],
  };
}

/* ---------------- 构建全屏层 DOM ---------------- */
function ensureRoot() {
  if (root) return true;
  root = document.createElement("div");
  root.id = "wxa-root";
  root.className = "wxa-root";
  root.hidden = true;
  root.innerHTML = `
    <div class="wxa-workspace">
      <aside class="wxa-palette">
        <div class="wxa-palette-head">
          <span>元素</span>
          <button type="button" class="wxa-flip" data-act="flip" title="把元素选区移到右侧" aria-label="把元素选区移到右侧">${T_ICONS.flip}</button>
        </div>
        <div class="wxa-pal-search">
          <span class="wxa-pal-search-ic">⌕</span>
          <input type="text" data-role="pal-search" placeholder="搜索元素，支持拼音…" aria-label="搜索元素">
          <button type="button" class="wxa-pal-search-clear" data-act="pal-search-clear" title="清除搜索" aria-label="清除搜索" hidden>×</button>
        </div>
        <div class="wxa-pal-tabs" data-role="pal-tabs" role="tablist" aria-label="元素分类"></div>
        <div class="wxa-palette-body" data-role="palette"></div>
        <div class="wxa-resize" data-role="resize" title="拖动调整元素选区宽度" role="separator" aria-orientation="vertical"></div>
      </aside>
      <div class="wxa-stage">
        <div class="wxa-scroll"><div class="wxa-paper" data-role="paper" contenteditable="true" spellcheck="false"></div></div>
      </div>
    </div>
    <div class="wxa-tools" role="toolbar" aria-label="文章工具">
      <button type="button" class="wxa-tool wxa-tool-exit" data-act="exit" title="返回画布" aria-label="返回画布">${T_ICONS.exit}</button>
      <span class="wxa-tool-sep" aria-hidden="true"></span>
      <button type="button" class="wxa-tool" data-act="mode" title="阅读态" aria-label="阅读态">${T_ICONS.read}</button>
      <span class="wxa-tool-sep" aria-hidden="true"></span>
      <button type="button" class="wxa-tool" data-act="tpl" title="存为模板" aria-label="存为模板">${T_ICONS.tpl}</button>
      <button type="button" class="wxa-tool" data-act="copy" title="复制全文" aria-label="复制全文">${T_ICONS.copy}</button>
      <button type="button" class="wxa-tool" data-act="import" title="从公众号链接导入" aria-label="从公众号链接导入">${T_ICONS.import}</button>
    </div>
    <div class="wxa-fmt" data-role="fmt">
      <span class="wxa-fmt-textctl" data-role="fmt-textctl">
        <span class="wxa-style-lab">配色</span><span class="wxa-dots" data-role="fmt-dots"></span>
        <span class="wxa-fmt-sep wxa-rule-hide"></span>
        <span class="wxa-style-lab wxa-rule-hide">字号</span><span class="wxa-sizes wxa-rule-hide" data-role="fmt-sizes"></span>
        <span class="wxa-fmt-sep wxa-rule-hide"></span>
        <span class="wxa-style-lab wxa-rule-hide">对齐</span><span class="wxa-text-aligns wxa-rule-hide" data-role="fmt-textaligns"></span>
      </span>
      <span class="wxa-fmt-imgctl" data-role="fmt-imgctl">
        <span class="wxa-style-lab">尺寸</span>
        <span class="wxa-img-size"><input type="number" class="wxa-img-size-input" data-role="fmt-imgsize" min="20" max="100" step="1" aria-label="图片宽度百分比"><span class="wxa-img-size-unit">%</span></span>
        <span class="wxa-fmt-sep"></span>
        <span class="wxa-style-lab">对齐</span><span class="wxa-img-aligns" data-role="fmt-imgaligns"></span>
      </span>
      <span class="wxa-fmt-sep"></span>
      <button type="button" class="wxa-fmt-copy" data-act="fmt-copy" title="复制这个元素（含配色/字号/对齐）" aria-label="复制这个元素">${T_ICONS.copy}</button>
      <button type="button" class="wxa-fmt-del" data-act="fmt-del" title="删除选中元素" aria-label="删除选中元素">${T_ICONS.trash}</button>
    </div>
    <div class="wxa-toast" data-role="toast"></div>
    <input type="file" data-role="local-image" accept="image/*" hidden aria-label="选择本地图片">
    <div class="wxa-modal" data-role="modal">
      <div class="wxa-modal-box">
        <h3>存为我的模板</h3>
        <p>把当前文章（含示例文案）存入「我的模板」，下次一键套用再编辑。</p>
        <input type="text" data-role="tplname" placeholder="模板名称" aria-label="模板名称">
        <div class="wxa-modal-acts">
          <button type="button" class="wxa-btn" data-act="tpl-cancel">取消</button>
          <button type="button" class="wxa-btn wxa-primary" data-act="tpl-ok">保存模板</button>
        </div>
      </div>
    </div>
    <div class="wxa-modal" data-role="linkimport">
      <div class="wxa-modal-box wxa-import-box">
        <h3>从公众号链接导入</h3>
        <p>粘贴一篇公众号文章链接，正文和图片会抓回来写进这篇；导入后仍可逐块编辑。图片会转成内联数据，文章自包含。</p>
        <input type="url" data-role="wxlink" placeholder="https://mp.weixin.qq.com/s/..." aria-label="公众号文章链接">
        <div class="wxa-import-mode">
          <label><input type="radio" name="wxa-import-mode" value="replace" checked> 替换当前正文</label>
          <label><input type="radio" name="wxa-import-mode" value="append"> 追加到末尾</label>
        </div>
        <div class="wxa-import-status" data-role="wxlinkstatus" hidden></div>
        <div class="wxa-modal-acts">
          <button type="button" class="wxa-btn" data-act="wxlink-cancel">取消</button>
          <button type="button" class="wxa-btn wxa-primary" data-act="wxlink-ok">导入</button>
        </div>
      </div>
    </div>
    <div class="wxa-modal" data-role="picker">
      <div class="wxa-modal-box wxa-picker-box">
        <h3>从画布插入面板</h3>
        <p>搜索全部画布里的图片和图表，先看预览再选中插入正文。</p>
        <input type="text" data-role="picksearch" placeholder="搜索面板名称 / 正文 / 图表代码" aria-label="搜索画布面板">
        <div class="wxa-picker-filters" data-role="pickfilters">
          <button type="button" class="is-on" data-filter="all">全部</button>
          <button type="button" data-filter="image">图片</button>
          <button type="button" data-filter="chart">图表</button>
        </div>
        <div class="wxa-picker-list" data-role="picklist"></div>
        <div class="wxa-modal-acts">
          <button type="button" class="wxa-btn" data-act="pick-cancel">取消</button>
        </div>
      </div>
    </div>`;
  /* 和 reader 一样挂在画布区里：只盖标题栏以下那块，左侧画布树露在外面 */
  (document.querySelector(".canvas-content") || document.querySelector(".canvas-main") || document.body).append(root);
  ui = {
    workspace: root.querySelector(".wxa-workspace"),
    palette: root.querySelector('[data-role="palette"]'),
    palSearch: root.querySelector('[data-role="pal-search"]'),
    palSearchClear: root.querySelector('[data-act="pal-search-clear"]'),
    palTabs: root.querySelector('[data-role="pal-tabs"]'),
    flipBtn: root.querySelector('[data-act="flip"]'),
    resize: root.querySelector('[data-role="resize"]'),
    paper: root.querySelector('[data-role="paper"]'),
    scroller: root.querySelector(".wxa-scroll"),
    toast: root.querySelector('[data-role="toast"]'),
    localImage: root.querySelector('[data-role="local-image"]'),
    modal: root.querySelector('[data-role="modal"]'),
    tplname: root.querySelector('[data-role="tplname"]'),
    linkModal: root.querySelector('[data-role="linkimport"]'),
    wxlink: root.querySelector('[data-role="wxlink"]'),
    wxlinkStatus: root.querySelector('[data-role="wxlinkstatus"]'),
    picker: root.querySelector('[data-role="picker"]'),
    picksearch: root.querySelector('[data-role="picksearch"]'),
    pickfilters: root.querySelector('[data-role="pickfilters"]'),
    picklist: root.querySelector('[data-role="picklist"]'),
    modeBtn: root.querySelector('[data-act="mode"]'),
    fmt: root.querySelector('[data-role="fmt"]'),
    fmtTextCtl: root.querySelector('[data-role="fmt-textctl"]'),
    fmtImgCtl: root.querySelector('[data-role="fmt-imgctl"]'),
    fmtDots: root.querySelector('[data-role="fmt-dots"]'),
    fmtSizes: root.querySelector('[data-role="fmt-sizes"]'),
    fmtTextAligns: root.querySelector('[data-role="fmt-textaligns"]'),
    fmtImgSize: root.querySelector('[data-role="fmt-imgsize"]'),
    fmtImgAligns: root.querySelector('[data-role="fmt-imgaligns"]'),
  };
  bindEvents();
  return true;
}

function bindEvents() {
  /* 元素选区右边界可左右拖动控制宽度：和左侧树分隔条同一套
     setPointerCapture 交互。只在编辑态生效（阅读态选区整块隐藏）。 */
  ui.workspace.style.setProperty("--wxa-palette-w", `${loadPaletteWidth()}px`);
  /* 滚动正文时格式条跟着选中块走；窗口缩放同理 */
  ui.scroller?.addEventListener("scroll", positionFmt, { passive: true });
  window.addEventListener("resize", () => { if (active) positionFmt(); });
  applyPaletteFlipped(loadPaletteFlipped());
  ui.flipBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const next = !paletteFlipped;
    applyPaletteFlipped(next);
    savePaletteFlipped(next);
  });
  ui.resize.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || mode !== "edit") return;
    e.preventDefault();
    const handle = ui.resize;
    handle.classList.add("is-active");
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = ui.palette.offsetWidth;
    const move = (ev) => {
      /* 翻转后选区在右、分隔条在其左边界：右拖应让选区变窄，方向取反 */
      const delta = ev.clientX - startX;
      const w = Math.min(PALETTE_W_MAX, Math.max(PALETTE_W_MIN, startW + (paletteFlipped ? -delta : delta)));
      ui.workspace.style.setProperty("--wxa-palette-w", `${w}px`);
      positionFmt();
    };
    const up = () => {
      handle.classList.remove("is-active");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      savePaletteWidth(ui.palette.offsetWidth);
      /* pointerup 后浏览器补发的 click 别让分隔条触发别的操作 */
      setTimeout(() => handle.classList.remove("is-active"), 0);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  ui.resize.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });

  root.addEventListener("click", (e) => {
    /* 正文格式条的配色圆点 */
    const dot = e.target.closest("[data-pal]");
    if (dot) {
      e.preventDefault();
      const spec = dot.dataset.pal;
      const b = host?.blocks?.find((x) => x.id === selBlockId);
      if (spec === "custom") openColorPick(dot);
      else restyleSelected(spec, b?.size || DEFAULT_SIZE);
      return;
    }
    /* 字号按钮 */
    const sz = e.target.closest("[data-size]");
    if (sz) {
      e.preventDefault();
      const b = host?.blocks?.find((x) => x.id === selBlockId);
      restyleSelected(b?.pal || DEFAULT_PAL, sz.dataset.size);
      return;
    }
    /* 文字对齐：left/center/right（默认居中） */
    const txtal = e.target.closest("[data-textalign]");
    if (txtal) {
      e.preventDefault();
      applyTextAlign(txtal.dataset.textalign);
      return;
    }
    /* 图片对齐：left/center/right */
    const imgal = e.target.closest("[data-imgalign]");
    if (imgal) {
      e.preventDefault();
      applyImgAlign(imgal.dataset.imgalign);
      return;
    }
    const flt = e.target.closest("[data-filter]");
    if (flt && ui.picker.contains(flt)) {
      pickFilter = flt.dataset.filter;
      pickIndex = 0;
      [...ui.pickfilters.querySelectorAll("button")].forEach((b) => b.classList.toggle("is-on", b === flt));
      renderPanelResults();
      return;
    }
    const t = e.target.closest("[data-act]");
    const act = t?.dataset.act;
    if (!act) return;
    if (act === "back" || act === "exit") closeWxArticle();
    else if (act === "mode") setMode(mode === "edit" ? "read" : "edit");
    else if (act === "tpl") openTemplateModal();
    else if (act === "tpl-cancel") ui.modal.classList.remove("is-on");
    else if (act === "tpl-ok") commitTemplate();
    else if (act === "copy") copyArticle();
    else if (act === "import") openWxLinkModal();
    else if (act === "wxlink-cancel") closeWxLinkModal();
    else if (act === "wxlink-ok") void commitWxLinkImport();
    else if (act === "pick-cancel") closePanelPicker();
    else if (act === "fmt-copy") copySelectedBlock();
    else if (act === "fmt-del") {
      const n = deleteBlocksById(selBlockId);
      if (n) toast(`已删除 ${n} 个元素`);
    }
    /* 元素选区：分类标签、搜索清除、就地收藏、插入 */
    else if (act === "pal-tab") {
      const f = t.dataset.filter || "all";
      if (palFilter === f) return;
      palFilter = f;
      clearTimeout(palSearchTimer);
      palSearch = "";
      palSearchShowAll = false;
      ui.palSearch.value = "";
      ui.palSearchClear.hidden = true;
      renderPalTabs();
      renderPalette();
      ui.palette.scrollTop = 0;
    }
    else if (act === "pal-search-clear") {
      clearTimeout(palSearchTimer);
      palSearch = "";
      palSearchShowAll = false;
      ui.palSearch.value = "";
      ui.palSearchClear.hidden = true;
      ui.palSearch.focus();
      renderPalette();
      ui.palette.scrollTop = 0;
    }
    else if (act === "pal-showmore") {
      palSearchShowAll = true;
      renderPalette();
    }
    else if (act === "pal-fav") {
      const name = t.dataset.wxname;
      const key = elKey(elementIndexByName(name)?.el || { name });
      if (palFav.has(key)) palFav.delete(key); else palFav.add(key);
      savePalettePrefs();
      renderPalTabs();
      renderPalette();
      toast(palFav.has(key) ? "已收藏" : "已取消收藏");
    }
    else if (act === "pal-insert") onPalInsert(t.dataset.wxname);
  });
  /* 常驻搜索框：输入即过滤，只重绘 body（搜索框是固定 DOM，不参与重绘，光标不会丢）。
     120ms 防抖：元素扩到上百个时，避免每敲一个字就全量重建上百张卡。
     清除按钮的显隐立即更新，只有列表重绘走防抖。 */
  ui.palSearch.addEventListener("input", () => {
    palSearch = ui.palSearch.value;
    ui.palSearchClear.hidden = !palSearch;
    clearTimeout(palSearchTimer);
    palSearchTimer = setTimeout(() => {
      palSearchShowAll = false;
      const caret = ui.palSearch.selectionStart;
      renderPalette();
      ui.palette.scrollTop = 0;
      if (document.activeElement === ui.palSearch && caret != null) {
        try { ui.palSearch.setSelectionRange(caret, caret); } catch { /* 非文本输入态忽略 */ }
      }
    }, 120);
  });
  /* 选区滚动：虚拟列表只渲染视口附近的行，rAF 节流避免滚动卡顿 */
  let vlRaf = 0;
  ui.palette.addEventListener("scroll", () => {
    if (vlRaf) return;
    vlRaf = requestAnimationFrame(() => { vlRaf = 0; paintVisible(); });
  }, { passive: true });

  ui.paper.addEventListener("click", (e) => {
    if (mode !== "edit") return;
    const node = e.target.closest("[data-wxblock-id]");
    if (node && ui.paper.contains(node)) selectBlock(node.getAttribute("data-wxblock-id"));
    else clearBlockSelection();
  });
  /* 图片尺寸输入框：手动填 20~100 的百分比，边输边生效（input 实时）。
     live 模式只改图片、不重渲控件，避免输入途中被重设 value 打断光标。
     空串/非数字等中间态跳过，等用户填出有效数字立即应用到图片。 */
  ui.fmtImgSize.addEventListener("input", () => {
    if (mode !== "edit") return;
    const raw = ui.fmtImgSize.value.trim();
    if (!raw) return;
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    applyImgWidth(Math.min(100, Math.max(20, Math.round(n))), true);
  });
  /* 失焦时把输入框显示值规范化到 clamp 后的整数，和图片实际宽度对齐 */
  ui.fmtImgSize.addEventListener("blur", () => {
    if (mode !== "edit") return;
    renderFmtControls();
  });
  /* 正文只允许在元素块内部编辑文字：末尾光标锚点、元素之间的空隙都不接受裸文字。
     beforeinput 覆盖键盘打字、输入法组合、回车、删除等所有改动意图；
     粘贴元素块走下面的 paste 监听（转成正规块），不在这里拦。
     注意：只在"确实是往正文里插入/删除文字"时拦，快捷键复制/撤销等不拦。 */
  ui.paper.addEventListener("beforeinput", (e) => {
    if (mode !== "edit" || selectionInBlock()) return;
    const t = e.inputType || "";
    if (t.startsWith("insert") || t.startsWith("delete")) {
      e.preventDefault();
      toast("请从左侧「元素选区」点选元素来添加内容");
    }
  });
  /* 拖放文字进正文不触发 beforeinput，单独拦：元素外的落点不接受裸文字 */
  ui.paper.addEventListener("drop", (e) => {
    if (mode === "edit" && !selectionInBlock()) {
      e.preventDefault();
      toast("请从左侧「元素选区」点选元素来添加内容");
    }
  });
  ui.paper.addEventListener("input", () => {
    /* 结果兜底：中文输入法 composition 会绕过 beforeinput 把裸字塞进 DOM，
       这里在每次输入后清掉元素外的裸文字（元素内部编辑不受影响）。 */
    if (mode === "edit" && stripLooseText()) toast("文字只能在元素中编辑，请从左侧「元素选区」插入");
    /* 任何编辑（打字、删除、粘贴）后都保证末尾有一个可落光标的空行。 */
    if (mode === "edit") ensureCaretAnchor();
    syncFromPaper(); schedulePersist();
  });
  /* 粘贴策略（用户约定）：
     1) 刚点过格式条「复制」按钮 → 消费内存里的整块数据 wxaCopyBlocks，原样还原整块
        （配色/字号/对齐都在 html 里），不管光标在块内还是末尾空行，都作为新块插入。
        走内存而非系统剪贴板：WebView2 里 execCommand(copy) 的自定义 MIME 在粘贴时读不回来，
        内存传递是本工具内复制→粘贴唯一可靠的通道。
     2) 光标在元素块内部 → 交给浏览器默认粘贴，文字继承所在元素的对齐/配色/字号，
        这正是「元素内部可以单独粘贴文字」。
     3) 光标在空行/元素外 → 禁止裸文字/外部富文本单独粘贴（那样必然丢块级排版），
        拦下来并提示用「复制」按钮复制整个元素。 */
  ui.paper.addEventListener("paste", (e) => {
    if (mode !== "edit") return;
    if (wxaCopyBlocks && wxaCopyBlocks.length) {
      e.preventDefault();
      const n = pasteFromMemory();
      if (n) toast(`已粘贴 ${n} 个元素`);
      return;
    }
    if (selectionInBlock()) return; /* 元素内部：默认粘贴，继承所在块样式 */
    e.preventDefault();
    toast("请点选一个元素后再粘贴文字，或用工具条「复制」按钮粘贴整个元素");
  });
  /* 阅读态（公众号预览）：正文可选中文字，Ctrl+C 复制成纯文字，不带排版 HTML。
     copy 事件里 preventDefault 掐掉浏览器默认的富文本拷贝，只写 text/plain。
     编辑态的「整块复制」走格式条「复制」按钮（copySelectedBlock），这里不管；
     块内纯文字复制仍走浏览器默认，粘贴时由目标元素提供对齐/配色/字号。 */
  ui.paper.addEventListener("copy", (e) => {
    if (!active || mode !== "read") return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    if (!ui.paper.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
    const text = sel.toString();
    if (!text) return;
    e.preventDefault();
    e.clipboardData?.clearData();
    e.clipboardData?.setData("text/plain", text);
  });
  /* 画布有一套全局 Ctrl+C（复制选中的块）。文章阅读态正文里有选区时，
     用捕获阶段先截住、只 stopPropagation 不 preventDefault：既不让画布那套
     把「复制正文」劫持成「复制面板」，又保留浏览器默认动作去触发上面的 copy 监听。 */
  document.addEventListener("keydown", (e) => {
    if (!active || mode !== "read") return;
    if (!(e.ctrlKey || e.metaKey) || (e.key !== "c" && e.key !== "C")) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    if (!ui.paper.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
    e.stopPropagation();
  }, true);
  document.addEventListener("selectionchange", rememberRange);
  document.addEventListener("keydown", (e) => {
    if (!active) return;
    if (e.key !== "Escape") return;
    if (ui.picker.classList.contains("is-on")) { e.preventDefault(); closePanelPicker(); return; }
    if (ui.linkModal.classList.contains("is-on")) { e.preventDefault(); closeWxLinkModal(); return; }
    if (!ui.modal.classList.contains("is-on")) { e.preventDefault(); closeWxArticle(); }
  });
  /* 点遮罩关闭：必须「按下」和「松开」都落在遮罩本身才算点空白。
     WebView2 里在输入框按住左键拖到遮罩外松手，click 的 target 会变成共同祖先
     （即遮罩），若只看 click.target 会把「拖选文字」误判成点遮罩、弹窗莫名消失。 */
  let modalDownOnMask = false;
  ui.modal.addEventListener("mousedown", (e) => { modalDownOnMask = e.target === ui.modal; });
  ui.modal.addEventListener("click", (e) => {
    if (e.target === ui.modal && modalDownOnMask) ui.modal.classList.remove("is-on");
  });
  let pickerDownOnMask = false;
  ui.picker.addEventListener("mousedown", (e) => { pickerDownOnMask = e.target === ui.picker; });
  ui.picker.addEventListener("click", (e) => {
    if (e.target === ui.picker && pickerDownOnMask) closePanelPicker();
  });
  let linkDownOnMask = false;
  ui.linkModal.addEventListener("mousedown", (e) => { linkDownOnMask = e.target === ui.linkModal; });
  ui.linkModal.addEventListener("click", (e) => {
    if (e.target === ui.linkModal && linkDownOnMask) closeWxLinkModal();
  });
  ui.wxlink.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); closeWxLinkModal(); }
    else if (e.key === "Enter") { e.preventDefault(); void commitWxLinkImport(); }
  });
  ui.picksearch.addEventListener("input", () => { pickIndex = 0; renderPanelResults(); });
  ui.picksearch.addEventListener("keydown", (e) => {
    const list = filteredPanels();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (list.length) pickIndex = (pickIndex + 1) % list.length;
      markPickSel(pickIndex);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (list.length) pickIndex = (pickIndex - 1 + list.length) % list.length;
      markPickSel(pickIndex);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (list[pickIndex]) void insertPickedPanel(list[pickIndex]);
    } else if (e.key === "Escape") {
      e.preventDefault(); closePanelPicker();
    }
  });
  /* 本地图片：隐藏 file input 只做选文件，真正读取/插入走 readLocalImage() */
  ui.localImage.addEventListener("change", () => {
    const file = ui.localImage.files?.[0];
    ui.localImage.value = ""; /* 允许连续选同一个文件 */
    if (file) void readLocalImage(file);
  });
}

/* ---------------- 数据 <-> DOM ---------------- */
/* 光标锚点：一个不带 data-wxblock 的空段落，始终垫在正文最后。
   分隔线这种 height:0 / font-size:0 的块后面没有可落光标的文字行，
   靠它接住光标；用户真在里面打字才由 syncFromPaper() 收编为正文块，空着不落盘。 */
const CARET_CLS = "wxa-caret";
/* 光标是否落在某个正规元素块（data-wxblock）内部。
   正文只允许在元素里编辑文字；末尾的 .wxa-caret 只是"下一个元素插这里"的定位锚点，
   不允许在里面敲裸文字。输入法组合、回车、纯文本粘贴都会走 beforeinput，统一在这里拦。 */
function selectionInBlock() {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!ui.paper.contains(range.startContainer)) return false;
  let n = range.startContainer;
  if (n.nodeType !== 1) n = n.parentElement;
  return !!(n && n.closest("[data-wxblock]") && ui.paper.contains(n.closest("[data-wxblock]")));
}
/* 结果兜底：清掉所有落在元素块之外的裸文字。
   beforeinput 拦得住普通键盘，但中文输入法 composition 在 WebView2 里 preventDefault 常常无效，
   文字会绕过拦截直接进 DOM。这里在 input 之后扫一遍，任何元素外的裸字都删掉——
   正规元素（data-wxblock）内部随便编辑，末尾锚点只留 <br> 占位。 */
function stripLooseText() {
  if (mode !== "edit") return false;
  let changed = false;
  [...ui.paper.childNodes].forEach((n) => {
    if (n.nodeType === 3) { if (n.textContent) { n.remove(); changed = true; } return; }
    if (n.nodeType !== 1) return;
    if (n.hasAttribute("data-wxblock")) return;              // 正规元素，内部可编辑
    if (n.classList?.contains(CARET_CLS)) {                   // 锚点只允许空 <br>
      if (n.innerHTML !== "<br>" && n.textContent.trim()) { n.innerHTML = "<br>"; changed = true; }
      return;
    }
    if (n.textContent.trim()) { n.remove(); changed = true; } // 元素外裸元素（回车产生的空 div 等）有字就删
  });
  return changed;
}
function ensureCaretAnchor() {
  let a = [...ui.paper.children].find((n) => n.classList?.contains(CARET_CLS));
  if (!a) {
    a = document.createElement("p");
    a.className = CARET_CLS;
    a.setAttribute("style", S.p);
    a.innerHTML = "<br>";
    ui.paper.appendChild(a);
  } else if (ui.paper.lastElementChild !== a) {
    /* 已存在但被别的内容顶到非末尾（例如粘贴的裸块插到了它后面）：挪回末尾。
       只有真不在末尾时才动，避免每次 input 都重插导致末尾输入的光标被打断。 */
    ui.paper.appendChild(a);
  }
  return a;
}
function setCaretAtStart(el) {
  const r = document.createRange();
  r.setStart(el, 0);
  r.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  lastRange = r.cloneRange();
}
function setCaretInAnchor(a) {
  const r = document.createRange();
  r.selectNodeContents(a);
  r.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  lastRange = r.cloneRange();
}

/* 装饰性 span（夹线横线、圆点序号、编号徽标、✓ 勾）不接文字：
   光标若落进这些零宽/零高的装饰节点里打字，字会被塞成竖排/挤成一坨。
   统一标记 contenteditable=false，让光标只能落在真正的文字区。 */
const DECOR_TEXT = /^[\s①②③④⑤⑥⑦⑧⑨⑩✓✔0-9]*$/;
function lockDecorations(root) {
  root.querySelectorAll("span").forEach((s) => {
    const txt = (s.textContent || "").trim();
    const st = s.getAttribute("style") || "";
    const zeroBox = /(?:^|;)\s*height:0\s*(?:;|$)/.test(st) && /(?:^|;)\s*width:/.test(st);
    /* 零高装饰线（含被历史脏数据塞进去的文字）一律清空文字 + 锁不可编辑；
       固定序号/徽标/勾这类装饰符号也锁住，但不删其内容。 */
    if (zeroBox) {
      if (txt) s.textContent = "";
      s.setAttribute("contenteditable", "false"); s.setAttribute("data-wx-deco", "1");
      return;
    }
    if (!txt || (DECOR_TEXT.test(txt) && /\d|✓|✔/.test(txt))) {
      s.setAttribute("contenteditable", "false"); s.setAttribute("data-wx-deco", "1");
    }
  });
}
/* 内联图片（data:image/...）：src 自带像素，不走 images/ 相对路径映射。
   用 data-wx-src 判定而非 src——src 可能被运行期换成 asset URL，data-wx-src 才是持久值。 */
function isInlineImage(src) {
  return /^data:image\//i.test(String(src || "").trim());
}
function nodeOf(b) {
  const div = document.createElement("section");
  div.className = "wxa-blk";
  div.setAttribute("data-wxblock", b.type || "p");
  div.setAttribute("data-wxblock-id", b.id || "");
  div.setAttribute("data-wxsource", b.source || "");
  div.setAttribute("data-wxsafe", b.safe || "ok");
  if (b.pal) div.setAttribute("data-wxpal", b.pal);
  if (b.size) div.setAttribute("data-wxsize", b.size);
  div.innerHTML = b.html;
  normalizeImgAlign(div); /* 老图片块补 margin，让 text-align 真正生效 */
  lockDecorations(div);
  /* 内容被删空的块（标题/段落文字全删光，只剩空 div）高度会变成 0，
     鼠标没有命中区 → 点不中 → 选不中 → 格式条弹不出 → 删不掉。
     编辑态给它打标记，由 CSS 显示占位提示并保证可点击命中区；
     提示用伪元素实现，不进 innerHTML，不会污染文章数据。 */
  const bType = div.getAttribute("data-wxblock") || "";
  if (bType !== "rule" && !div.querySelector("img") && !(div.textContent || "").trim()) {
    div.classList.add("wxa-blank");
  }
  /* 文章里只存 images/ 相对路径；显示时换成应用能加载的 URL */
  const img = div.querySelector("img[data-wx-src]");
  if (img) {
    const rel = img.getAttribute("data-wx-src");
    /* base64 内联图 src 已经是完整像素，直接显示；只有老的相对路径才需要换 URL */
    if (!isInlineImage(rel)) {
      const hit = wxImgUrls.get(rel);
      if (hit) img.setAttribute("src", hit);
      else if (deps.resolveImageSrc) {
        void Promise.resolve(deps.resolveImageSrc(rel)).then((url) => {
          if (!url) return;
          wxImgUrls.set(rel, url);
          if (img.isConnected) img.setAttribute("src", url);
        });
      }
    }
  }
  return div;
}
function serializeBlockHtml(el) {
  const box = document.createElement("div");
  box.innerHTML = el.innerHTML;
  /* 回写文件时把可显示 URL 还原成 images/ 相对路径，别把 asset:// 这类地址存进文章 */
  box.querySelectorAll("img[data-wx-src]").forEach((img) => {
    img.setAttribute("src", img.getAttribute("data-wx-src"));
  });
  /* 剥掉运行期给装饰 span 加的不可编辑标记，不污染文章数据 */
  box.querySelectorAll("[data-wx-deco]").forEach((s) => {
    s.removeAttribute("contenteditable"); s.removeAttribute("data-wx-deco");
  });
  return box.innerHTML;
}
async function warmImageUrls(blocks) {
  wxImgUrls = new Map();
  if (!deps.resolveImageSrc || !Array.isArray(blocks)) return;
  const rels = new Set();
  blocks.forEach((b) => {
    const box = document.createElement("div");
    box.innerHTML = String(b?.html || "");
    box.querySelectorAll("img[data-wx-src]").forEach((img) => {
      const rel = img.getAttribute("data-wx-src");
      if (!isInlineImage(rel)) rels.add(rel); /* 内联图不必预热 URL */
    });
  });
  await Promise.all([...rels].map(async (rel) => {
    try {
      const url = await deps.resolveImageSrc(rel);
      if (url) wxImgUrls.set(rel, url);
    } catch { /* 图丢了就先空着，渲染时再兜底 */ }
  }));
}
function renderPaper() {
  ui.paper.innerHTML = "";
  const blocks = Array.isArray(host?.blocks) ? host.blocks : [];
  if (!blocks.length) {
    ui.paper.innerHTML = `<div class="wxa-placeholder">从左侧「元素选区」点选元素，搭出你的文章 ✨</div>`;
  } else {
    blocks.forEach((b) => ui.paper.append(nodeOf(b)));
  }
  ensureCaretAnchor();
}
function syncFromPaper() {
  if (!host || mode !== "edit") return;
  const nodes = [...ui.paper.children].filter((n) => n.hasAttribute("data-wxblock"));
  const prev = new Map((host.blocks || []).map((b) => [b.id, b]));
  const blocks = nodes.map((n) => {
    const id = n.getAttribute("data-wxblock-id") || "";
    const old = prev.get(id);
    return {
      id, group: old?.group || "",
      type: n.getAttribute("data-wxblock") || "p",
      source: n.getAttribute("data-wxsource") || "",
      html: serializeBlockHtml(n),
      safe: n.getAttribute("data-wxsafe") || "ok",
      note: old?.note || "",
      pal: n.getAttribute("data-wxpal") || old?.pal || DEFAULT_PAL,
      size: n.getAttribute("data-wxsize") || old?.size || DEFAULT_SIZE,
    };
  });
  const anchor = [...ui.paper.children].find((n) => n.classList?.contains(CARET_CLS));
  if (anchor) {
    const typed = anchor.innerHTML.replace(/<br\s*\/?>$/i, "").trim();
    if (typed) blocks.push({ type: "p", source: "", html: `<p style="${S.p}">${typed}</p>`, safe: "ok", note: "" });
  }
  if (blocks.length) {
    host.blocks = blocks;
  } else if (ui.paper.innerText.trim() && !ui.paper.querySelector(".wxa-placeholder")) {
    host.blocks = [{ type: "text", source: "", html: `<p style="${S.p}">${ui.paper.innerHTML}</p>`, safe: "ok", note: "" }];
  }
}

/* ---------- 真实文件读写：.wxarticle 里存 {version,title,blocks} 的 JSON ---------- */
function articleData(item = host) {
  return { version: 1, title: (item?.title || "").trim() || "公众号", blocks: Array.isArray(item?.blocks) ? item.blocks : [] };
}
function schedulePersist() {
  if (!host || mode !== "edit" || !deps.writeFileBack) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void persistArticle(false), 500);
}
/* force=false 时带 stamp 走冲突检测；调用方传 force=true 用于退出时强制落盘 */
async function persistArticle(force = false) {
  /* 防抖写回可能在 close 之后才落回来：先抓住 item 本体，别在 await 后读 host */
  const item = host;
  if (!item || !deps.writeFileBack) return;
  clearTimeout(saveTimer);
  const canvasId = deps.canvasIdOf?.();
  if (!canvasId) return;
  const text = JSON.stringify(articleData(item));
  try {
    const res = await deps.writeFileBack(canvasId, item.id, text, articleBody || { format: "utf8", crlf: false, stamp: "" }, force);
    if (!res) return;
    if (res.conflict && !force) {
      /* 文件被外部改过：拿新 stamp 再强写一次，保证画布里的正文是最终版 */
      articleBody = articleBody || {};
      articleBody.stamp = res.stamp;
      const retry = await deps.writeFileBack(canvasId, item.id, text, articleBody, true);
      if (!retry) return;
      res.size = retry.size;
      res.stamp = retry.stamp;
    }
    if (Number.isFinite(res.size)) item.size = res.size;
    if (res.stamp && articleBody) articleBody.stamp = res.stamp;
    deps.scheduleItemsSave?.();
    deps.refreshWxArticleBlock?.(item);
  } catch (err) {
    console.warn("[wx-article] 写回文件失败", err);
  }
}
/* 打开时读文件：解析 JSON 拿回 title / blocks；空文件或老数据用 defaultArticle */
async function loadArticle(item) {
  const canvasId = deps.canvasIdOf?.();
  if (!canvasId || !deps.readFileBody || !item.src) {
    return defaultArticle();
  }
  try {
    const body = await deps.readFileBody(canvasId, item.id);
    articleBody = { format: body.format, crlf: body.crlf, stamp: body.stamp };
    const text = String(body.text || "").trim();
    if (!text) return defaultArticle();
    const data = JSON.parse(text);
    return {
      version: data.version || 1,
      title: typeof data.title === "string" && data.title.trim() ? data.title : "公众号",
      blocks: Array.isArray(data.blocks) ? data.blocks : [],
    };
  } catch {
    articleBody = null;
    return defaultArticle();
  }
}
let lastRange = null;
function rememberRange() {
  const sel = window.getSelection();
  if (active && sel && sel.rangeCount && ui.paper.contains(sel.anchorNode)) {
    lastRange = sel.getRangeAt(0).cloneRange();
  }
}
function insertBlocks(blocks, opts = {}) {
  if (!blocks || !blocks.length) return;
  if (mode === "read") setMode("edit");
  /* 兜底唯一化：build() 在 insertBlocks 之前就生成了 id，若某些路径下计数器落后，
     这里按当前文章已有 id 再校准一次，杜绝重号（重号会让选中/配色落到旧块上）。 */
  bumpBlockSeq(host?.blocks);
  const taken = new Set((host?.blocks || []).map((b) => String(b?.id || "")));
  blocks.forEach((b) => {
    if (!b.id || taken.has(String(b.id))) {
      do { b.id = "wb" + (++blockSeq); } while (taken.has(String(b.id)));
    }
    taken.add(String(b.id));
  });
  /* 同一批插入的块属于一组（组合块一起改样式）。
     默认（从元素选区/纯文本插入）统一套默认配色字号；keepStyle=true 用于
     「复制元素」整块粘贴——原块的配色/字号/对齐都在 html 里，必须原样保留。 */
  const group = "wg" + (++blockSeq);
  blocks.forEach((b) => {
    b.group = group;
    if (!opts.keepStyle) {
      b.pal = DEFAULT_PAL;
      b.size = DEFAULT_SIZE;
      b.html = applyStyle(b.html, DEFAULT_PAL, DEFAULT_SIZE);
    }
  });
  const ph = ui.paper.querySelector(".wxa-placeholder");
  if (ph) ph.remove();
  const anchor = ensureCaretAnchor();

  /* 块级元素必须插在两个 data-wxblock 之间，不能按字符偏移塞进上一个块内部：
     否则分隔线会嵌进上一段的 div 里，光标掉进 height:0 的空 div 就看不见了。 */
  let ref = null;
  const range = lastRange;
  if (range && ui.paper.contains(range.commonAncestorContainer)) {
    let n = range.commonAncestorContainer;
    if (n.nodeType !== 1) n = n.parentNode;
    while (n && n !== ui.paper && !n.hasAttribute?.("data-wxblock") && !n.classList?.contains(CARET_CLS)) n = n.parentNode;
    if (n && n !== ui.paper && n.parentNode === ui.paper) ref = n;
  }

  const frag = document.createDocumentFragment();
  blocks.forEach((b) => frag.append(nodeOf(b)));
  const last = frag.lastChild;
  if (ref === anchor) {
    anchor.parentNode.insertBefore(frag, anchor);
  } else if (ref) {
    const next = ref.nextSibling;
    if (next) ref.parentNode.insertBefore(frag, next);
    else anchor.parentNode.insertBefore(frag, anchor);
  } else {
    anchor.parentNode.insertBefore(frag, anchor);
  }

  /* 落光标：后面有可见块就进它的开头；否则把唯一的空段落锚点挪到刚插入的块后面 */
  let next = last.nextSibling;
  while (next && next.nodeType === 3 && !next.textContent) next = next.nextSibling;
  const visible = next && next.nodeType === 1 && next !== anchor &&
    next.hasAttribute("data-wxblock") && next.offsetHeight > 0;
  if (visible) {
    setCaretAtStart(next);
  } else {
    if (last.nextSibling !== anchor) ui.paper.insertBefore(anchor, last.nextSibling);
    setCaretInAnchor(anchor);
  }
  syncFromPaper();
  schedulePersist();
  ui.paper.focus();
  /* 插入/粘贴后把选中态移到最后插入的块，让配色工具条跟着新块走。
     否则 selBlockId 还指向插入前选中的旧块（或为 null 但工具条残留旧位置），
     表现为「粘贴后配色工具条还在原来那个元素上」。 */
  if (last?.getAttribute?.("data-wxblock-id")) selectBlock(last.getAttribute("data-wxblock-id"));
}

/* ---------------- 公众号过滤：阅读态 = 真实公众号呈现 ---------------- */
function wechatFilter(html) {
  const box = document.createElement("div");
  box.innerHTML = html;
  box.querySelectorAll("style,script").forEach((n) => n.remove());
  box.querySelectorAll("*").forEach((el) => {
    [...el.attributes].forEach((a) => {
      const n = a.name.toLowerCase();
      if (n === "class" || n.startsWith("data-") || n === "contenteditable") el.removeAttribute(a.name);
    });
    const st = el.getAttribute("style") || "";
    if (/flex|absolute|position:|linear-gradient/i.test(st)) {
      el.setAttribute("style", st.replace(/(display:\s*(flex|inline-flex|grid);?|position:\s*absolute;?)/gi, ""));
    }
  });
  box.querySelectorAll("svg").forEach((svg) => {
    const p = document.createElement("p");
    p.className = "wxa-filter-note";
    p.textContent = "⚠️ 这里的 SVG 图标被公众号过滤，粘过去后消失了（兼容边界）";
    svg.replaceWith(p);
  });
  return box.innerHTML;
}
function cleanForWechat() {
  const box = document.createElement("div");
  if (!host || !Array.isArray(host.blocks) || !host.blocks.length) {
    /* 空文章的编辑引导语不是正文，别带进阅读态（公众号预览）——空文章粘过去就是白纸。
       注意不能靠 children.length===1 判断：renderPaper() 末尾还会 append 一个 .wxa-caret
       光标锚点，空文章实际有 2 个子元素，旧判断失效、引导语就被带进预览。这里改为
       复制后直接摘掉这两个编辑辅助节点，与子元素个数无关。 */
    box.innerHTML = ui.paper.innerHTML;
    box.querySelectorAll(".wxa-placeholder, ." + CARET_CLS).forEach((n) => n.remove());
    return box;
  }
  host.blocks.forEach((b) => {
    const c = nodeOf(b);
    [...c.attributes].forEach((a) => c.removeAttribute(a.name));
    box.append(c);
  });
  return box;
}
/* 把粘贴进来的富文本 HTML 拆成正文块。剪贴板里的 HTML 通常是一层包裹 div/section，
   里面是一串块级元素（p / h1 / blockquote / section …）；每个有内容的顶层元素算一块。
   insertBlocks 会重新分配 id / 套默认样式 / 补末尾光标锚点，这里只负责产出原始 html。 */
function htmlToBlocks(html) {
  const box = document.createElement("div");
  box.innerHTML = String(html || "");
  const out = [];
  [...box.children].forEach((el) => {
    const tag = el.tagName?.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "meta") return;
    /* 这些标签本身承载内容/语义（图片、标题、列表、表格），只取 innerHTML 会丢掉整块，
       导入公众号正文时尤其明显：顶层 <img> 会被当成空元素跳过。 */
    const keepOuter = ["img", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "table"].includes(tag);
    const inner = (keepOuter ? el.outerHTML : el.innerHTML).trim();
    if (!inner || /^<br\s*\/?>$/i.test(inner)) return;
    /* 保留元素自身的 style（颜色 / 字号 / 对齐等排版），外层统一用 section 承载。
       去掉 class / data-* / contenteditable，避免把外部编辑器的私有状态带进来；
       data-wx-src 是图片内联数据的锚点，必须留下。 */
    const keep = el.getAttribute("style") || "";
    const wrap = document.createElement("div");
    wrap.innerHTML = inner;
    wrap.querySelectorAll("*").forEach((n) => {
      [...n.attributes].forEach((a) => {
        const k = a.name.toLowerCase();
        if (k === "class" || k === "contenteditable" || (k.startsWith("data-") && k !== "data-wx-src")) n.removeAttribute(a.name);
      });
    });
    /* 必须用 DOM API 写 style，不能拼 `style="${keep}"`：
       浏览器复制的 style 里 font-family 含 &quot;，字符串拼接解码后会提前闭合属性，
       导致 font-size 等后续样式全部丢失（粘贴后字号变小）。setAttribute 由浏览器正确转义。 */
    const host = document.createElement("div");
    if (keep) host.setAttribute("style", keep);
    host.innerHTML = wrap.innerHTML;
    out.push(block("text", "", host.outerHTML, "ok"));
  });
  return out;
}

/* ---------------- 模式切换 ---------------- */
function setMode(m) {
  if (mode === m) return;
  mode = m;
  const reading = m === "read";
  if (reading) {
    syncFromPaper();
    schedulePersist();
    editorHtmlBackup = ui.paper.innerHTML;
    ui.paper.innerHTML = wechatFilter(cleanForWechat().innerHTML);
  } else {
    /* 绝不 syncFromPaper()：过滤版已剥掉 data-wxblock，同步会把 blocks 污染成裸 text */
    if (editorHtmlBackup !== null) { ui.paper.innerHTML = editorHtmlBackup; editorHtmlBackup = null; }
    else renderPaper();
  }
  root.classList.toggle("is-reading", reading);
  if (reading) { clearBlockSelection(); closeEditorOverlays(); }
  ui.paper.setAttribute("contenteditable", reading ? "false" : "true");
  /* 工具栏按钮：图标随状态换（阅读态显示铅笔=点它回编辑，编辑态显示眼睛=点它进阅读） */
  ui.modeBtn.innerHTML = reading ? T_ICONS.edit : T_ICONS.read;
  ui.modeBtn.title = reading ? "编辑态" : "阅读态";
  ui.modeBtn.setAttribute("aria-label", ui.modeBtn.title);
}

/* ---------------- 配色 / 字号控件 ---------------- */
function dotHtml(id, cur) {
  const pal = paletteOf(id);
  const on = id === cur ? " is-on" : "";
  return `<button type="button" class="wxa-dot${on}" data-pal="${id}" title="${pal.name}" style="background:${pal.accent}"></button>`;
}
/* 自定义色圆点：data-pal 固定为 "custom"（点击弹色盘），背景显示当前自定义色 */
function customDotHtml(cur) {
  const on = cur.startsWith("custom:") ? " is-on" : "";
  const hex = cur.startsWith("custom:") ? "#" + cur.slice(7) : "#9c3b1f";
  return `<button type="button" class="wxa-dot wxa-dot-custom${on}" data-pal="custom" title="自定义颜色（点开色盘）" style="background:conic-gradient(${hex},#ffffff,${hex})"></button>`;
}
function sizesHtml(cur) {
  return SIZE_STEPS.map((s) => `<button type="button" class="wxa-size${s.id === cur ? " is-on" : ""}" data-size="${s.id}">${s.label}<small>${Math.round(17 * s.scale)}px</small></button>`).join("");
}
/* 图片宽度用手动输入框，范围 20~100%，由 HTML input 的 min/max 与 applyImgWidth 双重约束。
   对齐三态：图标用极简线性对齐符号，跟整体图标语气一致 */
const IMG_ALIGN_ICONS = {
  left: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h9M3 15h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  center: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M5.5 10h9M3 15h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  right: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M8 10h9M3 15h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
};
function imgAlignHtml(curAlign) {
  return ["left", "center", "right"].map((a) =>
    `<button type="button" class="wxa-img-align${a === curAlign ? " is-on" : ""}" data-imgalign="${a}" title="${a === "left" ? "居左" : a === "center" ? "居中" : "居右"}">${IMG_ALIGN_ICONS[a]}</button>`
  ).join("");
}
/* 文字块对齐三态和图片共用一套图标；缺省按居中算（居中大标题等默认就是居中） */
function textAlignHtml(curAlign) {
  return ["left", "center", "right"].map((a) =>
    `<button type="button" class="wxa-text-align${a === curAlign ? " is-on" : ""}" data-textalign="${a}" title="${a === "left" ? "左对齐" : a === "center" ? "居中" : "右对齐"}">${IMG_ALIGN_ICONS[a]}</button>`
  ).join("");
}
function selectedTextTarget() {
  const node = ui.paper.querySelector(`[data-wxblock-id="${selBlockId}"]`);
  return node ? node.firstElementChild || node : null;
}
function textAlignOf(node) {
  const wrap = node || selectedTextTarget();
  /* 样式写在 section 里的顶层段落/标题上，section 自身没有 text-align；
     直接读 section 会一直是空值，回显就永远落到默认居中。 */
  const target = wrap?.firstElementChild || wrap;
  const value = (target?.style?.textAlign || "").trim().toLowerCase();
  if (["left", "center", "right"].includes(value)) return value;
  /* 正文默认 justify，视觉上归到左对齐；没有明确对齐的块按「默认居中」显示 */
  return value === "justify" ? "left" : "center";
}
function applyTextAlign(align) {
  const target = selectedTextTarget();
  const a = String(align || "").trim().toLowerCase();
  if (!target || !["left", "center", "right"].includes(a)) return false;
  target.style.textAlign = a;
  syncFromPaper();
  schedulePersist();
  renderFmtControls();
  selectBlock(selBlockId);
  return true;
}
/* 取当前选中块里的图片节点（含真图，data-wx-src 或普通 img） */
function selectedImg() {
  const node = ui.paper.querySelector(`[data-wxblock-id="${selBlockId}"]`);
  return node?.querySelector("img") || null;
}
/* 改选中图片块的宽度百分比：格式条输入框和 MCP agent 共用同一条路径，
   避免用户手点和 agent 调用写出两种状态。返回是否改成功。
   live=true 时只改 DOM 与写回，不重渲控件——供 input 实时输入用：
   renderFmtControls 会重设输入框的 value，输入途中重渲会把光标打断、值被覆盖。 */
function applyImgWidth(pct, live = false) {
  const img = selectedImg();
  if (!img) return false;
  const n = Number(pct);
  if (!Number.isFinite(n) || n < 20 || n > 100) return false;
  img.style.width = Math.round(n) + "%";
  syncFromPaper(); schedulePersist();
  if (!live) renderFmtControls();
  return true;
}
/* 图片对齐的真实落点。图片是 display:block 的块级元素，父级 text-align 对它
   根本不生效（浏览器只在 inline 内容上应用 text-align），这就是「点了没效果」的根因。
   块级水平对齐只能靠 margin：居中 auto/auto，居左 0/auto，居右 auto/0。
   同时把父级 text-align 也设上——粘到微信后内联文本语义保留，两处一致。 */
function imgAlignOf(img) {
  const ml = (img.style.marginLeft || "").trim().toLowerCase();
  const mr = (img.style.marginRight || "").trim().toLowerCase();
  if (ml === "auto" && mr === "auto") return "center";
  if (ml === "0" || ml === "0px" || (!ml && mr === "auto")) return "left";
  if (mr === "0" || mr === "0px" || (ml === "auto" && !mr)) return "right";
  /* 老数据没有 margin，退回父级 text-align（并兜底 center） */
  const t = (img.parentElement?.style?.textAlign || "").trim().toLowerCase();
  return ["left", "center", "right"].includes(t) ? t : "center";
}
function applyImgAlign(align) {
  const img = selectedImg();
  const a = String(align || "").trim().toLowerCase();
  if (!img || !["left", "center", "right"].includes(a)) return false;
  const wrap = img.parentElement;
  if (!wrap) return false;
  /* 块级图片靠 margin 真正移动 */
  if (a === "left") { img.style.marginLeft = "0"; img.style.marginRight = "auto"; }
  else if (a === "right") { img.style.marginLeft = "auto"; img.style.marginRight = "0"; }
  else { img.style.marginLeft = "auto"; img.style.marginRight = "auto"; }
  wrap.style.textAlign = a; /* 微信内联文本语义 */
  syncFromPaper(); schedulePersist();
  renderFmtControls(); selectBlock(selBlockId);
  return true;
}
/* 老文章里的图片块当初只写了父级 text-align、没有 margin，导致对齐一直没生效。
   渲染时按 text-align 补一次 margin，让历史数据不用手动重设也显示正确。 */
function normalizeImgAlign(div) {
  const img = div.querySelector("img");
  if (!img) return;
  const ml = (img.style.marginLeft || "").trim();
  const mr = (img.style.marginRight || "").trim();
  if (ml || mr) return; /* 已有 margin（含历史手动设置）就不动 */
  const t = (img.parentElement?.style?.textAlign || "").trim().toLowerCase();
  const a = ["left", "center", "right"].includes(t) ? t : "center";
  if (a === "left") { img.style.marginLeft = "0"; img.style.marginRight = "auto"; }
  else if (a === "right") { img.style.marginLeft = "auto"; img.style.marginRight = "0"; }
  else { img.style.marginLeft = "auto"; img.style.marginRight = "auto"; }
}
function renderFmtControls() {
  const img = selectedImg();
  if (img) {
    /* 图片块：只显示尺寸/对齐，隐藏配色/字号（对图片无意义） */
    ui.fmtTextCtl.style.display = "none";
    ui.fmtImgCtl.style.display = "inline-flex";
    ui.fmt.classList.remove("rule-mode");
    const pct = Math.min(100, Math.max(20, Math.round(parseFloat(img.style.width) || 100)));
    ui.fmtImgSize.value = String(pct);
    const align = imgAlignOf(img);
    ui.fmtImgAligns.innerHTML = imgAlignHtml(["left", "center", "right"].includes(align) ? align : "center");
    return;
  }
  /* 文字块：配色/字号/对齐，隐藏图片控件 */
  ui.fmtTextCtl.style.display = "inline-flex";
  ui.fmtImgCtl.style.display = "none";
  const b = host?.blocks?.find((x) => x.id === selBlockId);
  /* 分隔线没有文字，字号对它无意义：整组（标签+按钮+尾部分隔）隐藏 */
  ui.fmt.classList.toggle("rule-mode", b?.type === "rule");
  const pal = b?.pal || DEFAULT_PAL;
  const size = b?.size || DEFAULT_SIZE;
  const node = ui.paper.querySelector(`[data-wxblock-id="${selBlockId}"]`);
  ui.fmtDots.innerHTML = PALETTE_IDS.map((id) => dotHtml(id, pal)).join("") + customDotHtml(pal);
  ui.fmtSizes.innerHTML = sizesHtml(size);
  ui.fmtTextAligns.innerHTML = textAlignHtml(textAlignOf(node));
}
/* 格式条跟着选中块走：滚动正文、改选区分栏宽度、翻转选区、窗口尺寸变化都要重贴。
   先让 .is-on 生效再量高度（display:none 时 offsetHeight=0）。 */
function positionFmt() {
  if (mode !== "edit" || !selBlockId || !ui?.fmt?.classList.contains("is-on")) return;
  const node = ui.paper.querySelector(`[data-wxblock-id="${selBlockId}"]`);
  if (!node) { ui.fmt.classList.remove("is-on"); return; }
  const r = node.getBoundingClientRect();
  const rr = root.getBoundingClientRect();
  const sr = ui.scroller?.getBoundingClientRect() || rr;
  const fh = ui.fmt.offsetHeight || 34;
  const gap = 8;
  /* 块彻底滚出正文可视区就先隐藏，滚回来再贴回；别让工具条挂在空白页上 */
  const outside = r.bottom < sr.top + 2 || r.top > sr.bottom - 2;
  ui.fmt.classList.toggle("is-offscreen", outside);
  if (outside) return;
  let top = r.top - rr.top - fh - gap;
  if (top < 4) top = r.bottom - rr.top + gap; /* 上方没空间就落到块下方 */
  const maxTop = sr.bottom - rr.top - fh - 4;
  if (top > maxTop) top = Math.max(4, sr.top - rr.top + 4);
  ui.fmt.style.top = Math.round(top) + "px";
  ui.fmt.style.left = Math.round(r.left - rr.left + r.width / 2) + "px";
}

function selectBlock(id) {
  if (mode !== "edit") return;
  selBlockId = id;
  ui.paper.querySelectorAll(".wxa-blk.is-sel").forEach((n) => n.classList.remove("is-sel"));
  const node = ui.paper.querySelector(`[data-wxblock-id="${id}"]`);
  if (!node) { ui.fmt.classList.remove("is-on"); return; }
  node.classList.add("is-sel");
  renderFmtControls();
  ui.fmt.classList.add("is-on");
  positionFmt();
}
function clearBlockSelection() {
  selBlockId = null;
  ui.fmt.classList.remove("is-on");
  ui.paper.querySelectorAll(".wxa-blk.is-sel").forEach((n) => n.classList.remove("is-sel"));
}
/* 改已有块（同一次插入的组合块 id 相同，一起改） */
function restyleSelected(palSpec, sizeId) {
  if (!selBlockId) return;
  const b = host?.blocks?.find((x) => x.id === selBlockId);
  if (!b) return;
  const ids = new Set(host.blocks.filter((x) => x.id === selBlockId || (b.group && x.group === b.group)).map((x) => x.id));
  ui.paper.querySelectorAll("[data-wxblock-id]").forEach((node) => {
    if (!ids.has(node.getAttribute("data-wxblock-id"))) return;
    restyleNode(node, palSpec, sizeId);
    const bb = host.blocks.find((x) => x.id === node.getAttribute("data-wxblock-id"));
    if (bb) { bb.pal = palSpec; bb.size = sizeId; }
  });
  syncFromPaper();
  schedulePersist();
  ui.paper.focus();
  selectBlock(selBlockId);
}
/* ---------- 自定义色盘 ----------
   直接复用画布上那套取色盘（color-picker.js）：SV 方块 + 色相条 + 预设色 + hex 输入。
   位置贴着被点的色点；拖动实时预览，关掉时还原，确认时应用。 */
const CP_SWATCHES = [
  "#9c3b1f", "#c0392b", "#d35400", "#b8860b", "#8a6d1f", "#3f7d52",
  "#2f6b4f", "#1f6f78", "#2f5597", "#3b4a8c", "#6a3f8c", "#a03c6c",
  "#2b2622", "#5a524a", "#8a7f70", "#c9bba4", "#e6d8c4", "#f7ece6",
  "#ffffff", "#d9d2c9", "#7fa8c9", "#8fbf9f", "#e0a86e", "#c98ab5",
];
function openColorPick(dot) {
  const cur = host?.blocks?.find((x) => x.id === selBlockId)?.pal || DEFAULT_PAL;
  const gradSpec = parseGradSpec(cur);
  /* 打开时的 value：渐变 spec 转成渐变串让色盘停在渐变模式；其余仍是单色 hex */
  const value = gradSpec
    ? buildGradient(gradSpec.angle, gradSpec.from, gradSpec.to)
    : cur.startsWith("custom:") ? "#" + cur.slice(7) : paletteOf(cur).accent;
  const startSpec = cur; // 取消时还原
  const apply = (color) => {
    const b = host?.blocks?.find((x) => x.id === selBlockId);
    const size = b?.size || DEFAULT_SIZE;
    if (!color) { restyleSelected(startSpec, size); return; }
    const g = parseGradient(color);
    const spec = g
      ? `grad:${Math.round(g.angle)}:${g.from.replace("#", "")}:${g.to.replace("#", "")}`
      : "custom:" + color.replace("#", "").slice(0, 6);
    restyleSelected(spec, size);
  };
  const r = dot?.getBoundingClientRect();
  openColorPicker({
    x: r ? r.left - 8 : 200,
    y: r ? r.bottom + 8 : 120,
    value,
    seed: "#9c3b1f",
    presets: CP_SWATCHES,
    allowGradient: true,
    onChange: (color) => { if (color) apply(color); },
    /* 取消就是还原到打开前的 spec（原来是误把 spec 当 color 传，这次一并修正） */
    onClose: (commit) => { if (!commit) restyleSelected(startSpec, host?.blocks?.find((x) => x.id === selBlockId)?.size || DEFAULT_SIZE); },
  });
}

/* ---------------- 元素选区 ---------------- */
/* 缩略字号测量：canvas 上下文全局单例 + 按「文本|字号|字体」缓存结果。
   扩容到上百个元素时，避免每张卡都建 canvas、读 computedStyle、量一次文本。 */
let _thumbCtx = null;
const _thumbFontCache = new Map();
function thumbFontSize(text, base, thumb) {
  const fam = getComputedStyle(thumb).fontFamily || getComputedStyle(document.body).fontFamily || "sans-serif";
  const cacheKey = text + "|" + base + "|" + fam;
  if (_thumbFontCache.has(cacheKey)) return _thumbFontCache.get(cacheKey);
  let size = base;
  try {
    if (!_thumbCtx) _thumbCtx = document.createElement("canvas").getContext("2d");
    _thumbCtx.font = `${base}px ${fam}`;
    const w = _thumbCtx.measureText(text).width;
    /* 缩略方块 34px，内区留 ~28px，多字/宽字缩到刚好放得下 */
    if (w > 28) size = Math.max(8, Math.floor(base * 28 / w));
  } catch { /* 量不到就保留默认字号 */ }
  _thumbFontCache.set(cacheKey, size);
  return size;
}
/* 卡片缩略固定用默认强调色/字号（元素选区已去掉配色/字号控件）。
   缩略字用默认强调色、说明里的 px 数值按默认字号档换算。 */
function styleCard(card) {
  const el = card._el;
  if (!el) return;
  const accent = paletteOf(DEFAULT_PAL).accent;
  const r = scaleOf(DEFAULT_SIZE);
  const thumb = card.querySelector(".wxa-el-thumb");
  const why = card.querySelector(".wxa-el-why");
  if (thumb) {
    const t = String(el.thumb ?? "");
    thumb.textContent = t;
    thumb.style.color = accent;
    const base = Math.round(18 * r);
    thumb.style.fontSize = thumbFontSize(t, base, thumb) + "px";
  }
  if (why) {
    why.textContent = String(el.why || "").replace(/(\d+)px/g, (m, n) => Math.round(parseFloat(n) * r) + "px");
  }
}
/* 按名字找元素：收藏/最近插入用元素名做 key，拖拽仍用 gi:ei */
function elementIndexByName(name) {
  for (let gi = 0; gi < ELEMENTS.length; gi++) {
    const ei = ELEMENTS[gi].items.findIndex((it) => it.name === name);
    if (ei >= 0) return { gi, ei, el: ELEMENTS[gi].items[ei], group: ELEMENTS[gi] };
  }
  return null;
}
function allElements() {
  const out = [];
  ELEMENTS.forEach((g, gi) => g.items.forEach((el, ei) => out.push({ gi, ei, el, group: g.group, icon: g.icon })));
  return out;
}
/* 元素行：单列、整行可点/可拖；右侧星按钮就地切换收藏。
   用 div 而非 button，避免「按钮里嵌按钮」的非法 DOM（星按钮是真 button）。 */
function makePalCard(gi, ei, el, opts = {}) {
  const row = document.createElement("div");
  row.className = "wxa-el" + (opts.compact ? " is-compact" : "");
  row.setAttribute("role", "button");
  row.tabIndex = 0;
  row._el = el;
  row.dataset.act = "pal-insert";
  row.dataset.wxname = el.name;
  const on = palFav.has(elKey(el));
  const noFav = opts.noFav === true;
  row.innerHTML =
    (opts.index ? `<span class="wxa-el-idx">${opts.index}</span>` : "") +
    `<span class="wxa-el-thumb"></span>` +
    `<span class="wxa-el-body"><span class="wxa-el-name"></span><span class="wxa-el-why"></span></span>` +
    (noFav ? "" : `<button type="button" class="wxa-el-fav ${on ? "is-on" : ""}" data-act="pal-fav" data-wxname="${escapeAttr(el.name)}" title="${on ? "取消收藏" : "收藏"}">${on ? "★" : "☆"}</button>`);
  row.querySelector(".wxa-el-name").textContent = el.name;
  row.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPalInsert(el.name); }
  });
  row.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData("application/x-wx-el", `${gi}:${ei}`);
    e.dataTransfer.effectAllowed = "copy";
  });
  row.draggable = !el.local;
  styleCard(row);
  return row;
}
function palSecTitle(label, rightHtml = "") {
  const d = document.createElement("div");
  d.className = "wxa-sec-title";
  d.innerHTML = `<span class="wxa-sec-label">${label}</span>` + (rightHtml ? `<span class="wxa-sec-right">${rightHtml}</span>` : "");
  return d;
}
function onPalInsert(name) {
  const ref = elementIndexByName(name);
  if (!ref) return;
  if (ref.el.local) { chooseLocalImage(); return; }
  if (ref.el.pick) { openPanelPicker(); return; }
  const r = insertElementByName(name);
  toast(`已插入「${r.name}」`);
  renderPalette();
}
function filteredElements() {
  const q = palSearch.trim().toLowerCase();
  if (!q) return null;
  return allElements().filter((r) =>
    r.el.name.toLowerCase().includes(q) ||
    String(r.el.why || "").toLowerCase().includes(q) ||
    r.group.toLowerCase().includes(q) ||
    String(r.el.py || "").toLowerCase().includes(q) ||   // 拼音全拼/首字母，如 jzdbt / ju zhong
    String(r.el.sub || "").toLowerCase().includes(q));   // 二级子组名
}
/* ---------------- 虚拟列表 ----------------
   把选区内容建成「行模型」：每行 { y, h, build() }，build 延迟到行进入视口才执行。
   CSS 行高与下面常量严格对应（见 .wxa-vrow），滚动时只渲染视口±缓冲区的行。
   元素扩到几百上千也只有视口内少数行在 DOM 里，插入/拖拽/收藏/折叠链路不变。 */
const VH = { sec: 37, group: 32, sub: 26, el: 54, more: 48, empty: 56, tpl: 36 };
const VBUF = 240; // 视口上下缓冲像素，滚动时提前准备好行，减少闪烁

function vRow(y, h, build) { return { y, h, build }; }
/* 把一行 descriptor 包成绝对定位的 .wxa-vrow */
function mountVRow(row) {
  const wrap = document.createElement("div");
  wrap.className = "wxa-vrow" + (row.cls ? " " + row.cls : "");
  wrap.style.transform = `translateY(${row.y}px)`;
  wrap.style.height = row.h + "px";
  wrap.append(row.build());
  return wrap;
}
/* 生成一行「单元素卡片」descriptor（含折叠判断由调用方做） */
function vElRow(y, ref, opts) {
  return vRow(y, VH.el, () => makePalCard(ref.gi, ref.ei, ref.el, opts));
}
/* 分区标题行 */
function vSecRow(y, label, rightHtml) {
  return vRow(y, VH.sec, () => palSecTitle(label, rightHtml));
}
/* 空状态行 */
function vEmptyRow(y, text, slim) {
  return vRow(y, VH.empty, () => {
    const d = document.createElement("div");
    d.className = "wxa-pal-empty" + (slim ? " is-slim" : "");
    d.textContent = text;
    return d;
  });
}

/* 常驻扁平标签栏：全部 / 各元素组 / ★收藏 / 我的模板。
   标签数取决于 group 数，不随元素数量增长——这是「分类简洁、扛得住扩容」的关键。 */
function renderPalTabs() {
  if (!ui?.palTabs) return;
  const tabs = [{ f: "all", label: "全部" }];
  ELEMENTS.forEach((g) => tabs.push({ f: "g:" + g.group, label: g.group }));
  tabs.push({ f: "fav", label: "★ 收藏" });
  tabs.push({ f: "tpl", label: "我的模板" });
  ui.palTabs.replaceChildren(...tabs.map(({ f, label }) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wxa-pal-tab" + (palFilter === f ? " is-on" : "");
    b.dataset.act = "pal-tab";
    b.dataset.filter = f;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", palFilter === f ? "true" : "false");
    b.textContent = label;
    if (f === "fav") b.title = `${palFav.size} 个收藏`;
    return b;
  }));
}

/* 构建整个选区的行模型（不建 DOM，也不渲染视口外内容） */
function buildPaletteRows() {
  const rows = [];
  let y = 0;
  const push = (h, build, cls) => { rows.push(vRow(y, h, build)); if (cls) rows[rows.length - 1].cls = cls; y += h; };

  /* 搜索态 */
  const found = filteredElements();
  if (found) {
    push(VH.sec, () => palSecTitle(`找到 ${found.length} 个元素`));
    if (!found.length) {
      push(VH.empty, () => { const d = document.createElement("div"); d.className = "wxa-pal-empty"; d.textContent = "没有匹配的元素，换个词试试"; return d; });
    } else {
      const shown = palSearchShowAll ? found : found.slice(0, PAL_SEARCH_LIMIT);
      shown.forEach((r) => push(VH.el, () => makePalCard(r.gi, r.ei, r.el)));
      if (!palSearchShowAll && found.length > PAL_SEARCH_LIMIT) {
        push(VH.more, () => {
          const b = document.createElement("button");
          b.type = "button"; b.className = "wxa-show-more"; b.dataset.act = "pal-showmore";
          b.textContent = `显示更多 · 还有 ${found.length - PAL_SEARCH_LIMIT} 个`;
          return b;
        }, "wxa-vrow-more");
      }
    }
    return { rows, total: y };
  }

  /* 非搜索态：按当前扁平标签平铺，无分组头/二级子组/折叠。
     分类靠上方标签切换，树结构彻底去掉，元素再多这一屏也不变长。 */
  const all = allElements();

  if (palFilter === "tpl") {
    /* 我的模板 */
    const tpls = loadTemplates();
    push(VH.sec, () => palSecTitle(`我的模板 · ${tpls.length}`));
    if (!tpls.length) {
      push(VH.empty, () => { const d = document.createElement("div"); d.className = "wxa-empty-tpl"; d.textContent = "还没有模板，用工具栏「存为模板」保存一篇"; return d; });
    } else {
      tpls.forEach((t) => push(VH.tpl, () => {
        const it = document.createElement("div");
        it.className = "wxa-tpl-item";
        it.innerHTML = `<span>📄</span><span class="wxa-tpl-name"></span>`;
        it.querySelector(".wxa-tpl-name").textContent = t.name;
        const del = document.createElement("button");
        del.type = "button"; del.className = "wxa-tpl-del"; del.title = "删除模板"; del.textContent = "×";
        del.addEventListener("click", (e) => { e.stopPropagation(); deleteTemplateById(t.id); toast("模板已删除"); });
        it.append(del);
        it.addEventListener("click", () => { const r = applyTemplateById(t.id); toast(`已套用模板「${r.name}」，可继续编辑`); });
        return it;
      }));
    }
    return { rows, total: y };
  }

  let list;
  let title;
  if (palFilter === "fav") {
    list = all.filter((r) => palFav.has(elKey(r.el)));
    title = `★ 我的收藏 · ${list.length}`;
  } else if (palFilter.startsWith("g:")) {
    const gName = palFilter.slice(2);
    list = all.filter((r) => r.group === gName);
    title = `${gName} · ${list.length}`;
  } else {
    list = all;
    title = `全部元素 · ${list.length}`;
  }
  push(VH.sec, () => palSecTitle(title));
  if (!list.length) {
    push(VH.empty, () => {
      const d = document.createElement("div");
      d.className = "wxa-pal-empty";
      d.textContent = palFilter === "fav" ? "还没有收藏。点任意元素右侧的 ☆ 就能收藏。" : "这里还没有元素";
      return d;
    });
  } else {
    list.forEach((r) => push(VH.el, () => makePalCard(r.gi, r.ei, r.el)));
  }
  return { rows, total: y };
}

/* 只把视口±缓冲内的行渲染进 DOM（滚动时由 paintVisible 调用） */
let _vlModel = null;
function paintVisible() {
  if (!_vlModel || !ui?.palette) return;
  const host = ui.palette.querySelector(".wxa-vlist");
  if (!host) return;
  const top = ui.palette.scrollTop;
  const bottom = top + ui.palette.clientHeight;
  const lo = top - VBUF, hi = bottom + VBUF;
  const visible = _vlModel.rows.filter((r) => r.y + r.h >= lo && r.y <= hi);
  /* 用签名判断可见集合是否变化，避免每次滚动都重建 DOM */
  const sig = visible.map((r) => r.y).join(",");
  if (host._sig === sig) return;
  host._sig = sig;
  host.replaceChildren(...visible.map(mountVRow));
}

function renderPalette() {
  if (!ui?.palette) return;
  _vlModel = buildPaletteRows();
  const host = document.createElement("div");
  host.className = "wxa-vlist";
  host.style.height = _vlModel.total + "px";
  host._sig = null;
  ui.palette.replaceChildren(host);
  paintVisible();
}
/* 模板增删后：整表重绘（模板行可能不在视口，找不到固定容器） */
function refreshTemplateItems() {
  if (ui?.palette && active) renderPalette();
}
/* ---------------- 选择画布面板 ---------------- */
function escapeAttr(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
/* 纯文本粘贴：转义成可安全放进 innerHTML 的文本（引号在文本节点里无需转义） */
function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function filteredPanels() {
  const q = ui.picksearch.value.trim().toLowerCase();
  const list = pickItems.filter((p) =>
    (pickFilter === "all" || p.type === pickFilter) && (!q || String(p.search || "").includes(q)));
  if (!q) return list;
  return list.slice().sort((a, b) => {
    const rank = (p) => String(p.label || "").toLowerCase().startsWith(q) ? 0 : 1;
    return rank(a) - rank(b);
  });
}
/* 缩略图串行队列：一次只生成一张，生成好填回对应卡片，避免几十张图表同时渲染卡住 UI。
   每轮渲染有独立 seq，过期的回填直接丢弃（搜索词一变就作废上一轮）。 */
function drainPickThumbs() {
  if (pickThumbBusy || !deps.panelThumb) return;
  pickThumbBusy = true;
  const next = async () => {
    const job = pickThumbQ.shift();
    if (!job) { pickThumbBusy = false; return; }
    if (job.seq === pickRenderSeq && job.thumbEl.isConnected) {
      try {
        const src = await deps.panelThumb(job.item);
        if (job.seq === pickRenderSeq && job.thumbEl.isConnected && src) {
          const img = document.createElement("img");
          img.src = src; img.alt = job.label || "";
          job.thumbEl.classList.add("has-img");
          job.thumbEl.replaceChildren(img);
        }
      } catch (err) {
        console.warn("[wx-article] 缩略图生成失败", err);
      }
    }
    next();
  };
  next();
}
function renderPanelResults() {
  const list = filteredPanels();
  const seq = ++pickRenderSeq;
  pickThumbQ = []; /* 作废上一轮排队中的缩略图任务 */
  if (pickIndex >= list.length) pickIndex = Math.max(0, list.length - 1);
  ui.picklist.innerHTML = "";
  if (!list.length) {
    ui.picklist.innerHTML = `<div class="wxa-pick-empty">没有匹配的面板。<br>换个关键词，或确认画布里有图片 / 图表。</div>`;
    return;
  }
  list.forEach((p, i) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `wxa-pick-card wxa-pick-${p.type}${i === pickIndex ? " is-sel" : ""}`;

    const thumb = document.createElement("span");
    thumb.className = "wxa-pick-thumb";
    const phIcon = document.createElement("span");
    phIcon.className = "wxa-pick-ph-icon";
    phIcon.textContent = p.type === "chart" ? "图" : "片";
    const phText = document.createElement("span");
    phText.className = "wxa-pick-ph-text";
    phText.textContent = "预览加载中…";
    const ph = document.createElement("span");
    ph.className = "wxa-pick-ph";
    ph.append(phIcon, phText);
    thumb.append(ph);
    /* 类型角标：哪怕图还没渲染出来，也知道是图片还是图表 */
    const badge = document.createElement("span");
    badge.className = "wxa-pick-badge";
    badge.textContent = p.type === "chart" ? "图表" : "图片";
    thumb.append(badge);

    const info = document.createElement("span");
    info.className = "wxa-pick-info";
    const name = document.createElement("span");
    name.className = "wxa-pick-name";
    name.textContent = p.label;
    const sub = document.createElement("span");
    sub.className = "wxa-pick-sub";
    sub.textContent = p.sub;
    info.append(name, sub);

    card.append(thumb, info);
    card.addEventListener("mouseenter", () => { pickIndex = i; markPickSel(i); });
    card.addEventListener("click", () => { void insertPickedPanel(p); });
    ui.picklist.append(card);
    pickThumbQ.push({ seq, thumbEl: thumb, item: p.item, label: p.label });
  });
  drainPickThumbs();
}
/* 只切换选中态样式，不重渲染列表——避免键盘上下移动时把已加载的缩略图清掉 */
function markPickSel(i) {
  [...ui.picklist.querySelectorAll(".wxa-pick-card")].forEach((c, idx) => c.classList.toggle("is-sel", idx === i));
}
/* ---------------- 从公众号链接导入 ----------------
   公众号页面跨域、图片防盗链，抓取走主进程；这里负责把返回的整页 HTML
   拆成 #js_content 正文、清洗成公众号安全的内联样式，再复用 htmlToBlocks
   变成我们自己的块。导入后和手搭的元素完全一样，可逐块改字/配色/尺寸。 */
function setWxLinkStatus(text, busy = false) {
  if (!ui?.wxlinkStatus) return;
  ui.wxlinkStatus.textContent = text || "";
  ui.wxlinkStatus.hidden = !text;
  ui.wxlinkStatus.classList.toggle("is-busy", Boolean(busy));
  const ok = root?.querySelector('[data-act="wxlink-ok"]');
  if (ok) ok.disabled = Boolean(busy);
}
function openWxLinkModal() {
  if (!active || mode !== "edit") { toast("请先切到编辑态再导入"); return; }
  ui.wxlink.value = "";
  setWxLinkStatus("");
  ui.linkModal.classList.add("is-on");
  setTimeout(() => ui.wxlink.focus(), 40);
}
function closeWxLinkModal() {
  if (!ui?.linkModal) return;
  ui.linkModal.classList.remove("is-on");
  setWxLinkStatus("");
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}
function cleanImportedArticle(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  const title = String(
    doc.querySelector("#activity-name")?.textContent
      || doc.querySelector('meta[property="og:title"]')?.getAttribute("content")
      || doc.title
      || "",
  ).replace(/\s+/g, " ").trim();
  /* 只认公众号正文容器。以前拿 doc.body 兜底，会把验证页/错误页也当成正文，
     结果导入后只剩几个空块，看起来像「导入了但没内容」。 */
  const content = doc.querySelector("#js_content") || doc.querySelector(".rich_media_content");
  if (!content) return { title, box: null, images: [] };
  const box = document.createElement("div");
  box.innerHTML = content.innerHTML;
  box.querySelectorAll("script,style,noscript,iframe,object,embed,form,input,button,select,textarea,video,audio,svg").forEach((n) => n.remove());
  box.querySelectorAll("[hidden]").forEach((n) => n.remove());
  /* 先把图片地址抄出来：后面统一剥 data-*，微信原文的图片都藏在 data-src 里 */
  const images = [...box.querySelectorAll("img")].map((img) => ({
    img,
    url: img.getAttribute("data-src") || img.getAttribute("src") || "",
  }));
  const keepAttrs = new Set(["style", "href", "src", "alt", "title", "width", "height", "colspan", "rowspan"]);
  box.querySelectorAll("*").forEach((el) => {
    [...el.attributes].forEach((a) => {
      if (!keepAttrs.has(a.name.toLowerCase())) el.removeAttribute(a.name);
    });
    const st = el.getAttribute("style") || "";
    if (!st) return;
    /* 公众号原文里常见 flex / absolute / 隐藏层，粘回公众号会被过滤或错位，
       导入时就剥掉，只留颜色、字号、对齐、边距这些安全的内联排版。 */
    const next = st.replace(
      /(display:\s*(?:flex|inline-flex|grid);?|position:\s*(?:absolute|fixed);?|visibility:\s*hidden;?|opacity:\s*0(?:\.0+)?;?|transform:[^;]+;?|animation:[^;]+;?)/gi,
      "",
    );
    if (next.trim()) el.setAttribute("style", next);
    else el.removeAttribute("style");
  });
  /* 返回节点而不是 innerHTML 字符串：图片地址要在这之后再回填，
     若先把字符串快照下来，回填到节点上的 data URL 就不会进最终正文。 */
  return { title, box, images };
}
async function importWxArticleLink(url, mode = "replace") {
  if (wxImportBusy) throw new Error("正在导入，请稍候");
  if (!active || !host) throw new Error("请先打开一篇公众号文章");
  if (!deps.fetchWxArticle) throw new Error("当前版本不支持从公众号链接导入");
  const link = String(url || "").trim();
  if (!/^https?:\/\//i.test(link)) throw new Error("请粘贴以 http:// 或 https:// 开头的公众号文章链接");
  const append = String(mode || "replace") === "append";
  const seq = ++wxImportSeq;
  wxImportBusy = true;
  try {
    setWxLinkStatus("正在抓取公众号文章…", true);
    const fetched = await deps.fetchWxArticle(link);
    if (seq !== wxImportSeq || !active) return { cancelled: true, blocks: 0, images: 0 };
    const cleaned = cleanImportedArticle(fetched?.html || "");
    if (!cleaned.box || !cleaned.box.innerHTML.trim()) throw new Error("没有读到正文，链接可能已失效或需要登录");
    setWxLinkStatus(`正文已取到，正在处理 ${cleaned.images.length} 张图片…`, true);
    let failedImages = 0;
    if (deps.fetchWxImage && cleaned.images.length) {
      await mapLimit(cleaned.images, 3, async ({ img, url: imgUrl }) => {
        if (!/^https?:\/\//i.test(imgUrl)) { failedImages += 1; return; }
        try {
          const got = await deps.fetchWxImage(imgUrl);
          img.setAttribute("src", got.data_url);
          img.setAttribute("data-wx-src", got.data_url); /* 写盘锚点：data URL 原样保留 */
          if (!img.getAttribute("alt")) img.setAttribute("alt", "公众号图片");
        } catch {
          /* 取不到就保留远程 src，用户还能看见原图，只是文章不自包含 */
          failedImages += 1;
        }
      });
    }
    const blocks = htmlToBlocks(cleaned.box.innerHTML);
    if (!blocks.length) throw new Error("正文里没有可导入的段落或图片");
    if (seq !== wxImportSeq || !active || !host) return { cancelled: true, blocks: 0, images: 0 };
    if (!append) {
      host.blocks = [];
      lastRange = null;
      renderPaper();
      if (cleaned.title) host.title = cleaned.title;
      host.coverKey = "";
    }
    insertBlocks(blocks, { keepStyle: true });
    return {
      cancelled: false,
      mode: append ? "append" : "replace",
      title: cleaned.title || host.title || "",
      blocks: blocks.length,
      images: cleaned.images.length - failedImages,
      failedImages,
    };
  } finally {
    wxImportBusy = false;
    setWxLinkStatus("", false);
  }
}
async function commitWxLinkImport() {
  if (wxImportBusy) return;
  const link = ui.wxlink.value.trim();
  if (!link) { toast("请先粘贴公众号文章链接"); ui.wxlink.focus(); return; }
  const mode = root.querySelector('input[name="wxa-import-mode"]:checked')?.value || "replace";
  try {
    const r = await importWxArticleLink(link, mode);
    if (r.cancelled) return;
    closeWxLinkModal();
    toast(`已导入 ${r.blocks} 个正文块${r.failedImages ? `，${r.failedImages} 张图片未取到` : ""}`);
  } catch (err) {
    const msg = String(err?.message || err || "导入失败");
    setWxLinkStatus(msg);
    toast(msg);
  }
}

/* 本地图片只在内存里读成 data URL，不落任何中间文件；插入时 src/data-wx-src 都写 base64，文章文件自包含。 */
function chooseLocalImage() {
  if (!active || mode !== "edit") { toast("请先切到编辑态再插入图片"); return; }
  if (localImageBusy) { toast("图片还在读取中"); return; }
  ui.localImage.click();
}
function readLocalImage(file) {
  if (!file || localImageBusy) return Promise.resolve();
  const mime = String(file.type || "").toLowerCase();
  const looksImage = mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp)$/i.test(String(file.name || ""));
  if (!looksImage) { toast("请选择图片文件"); return Promise.resolve(); }
  const target = host;
  localImageBusy = true;
  toast("正在把本地图片转成 base64…");
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      localImageBusy = false;
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!active || host !== target) { resolve(); return; }
      if (!/^data:image\//i.test(dataUrl)) { toast("本地图片读取失败"); resolve(); return; }
      const rawName = String(file.name || "本地图片");
      const label = rawName.replace(/\.[^.]+$/, "") || "本地图片";
      const html = `<p style="${S.img}"><img src="${escapeAttr(dataUrl)}" data-wx-src="${escapeAttr(dataUrl)}" alt="${escapeAttr(label)}" style="width:100%;height:auto;display:block;border-radius:8px;"></p>`;
      insertBlocks([block("image", "local", html, "ok", label)]);
      toast("已插入本地图片");
      resolve();
    };
    reader.onerror = () => {
      localImageBusy = false;
      toast("本地图片读取失败");
      resolve();
    };
    reader.readAsDataURL(file);
  });
}
async function openPanelPicker() {
  if (!deps.listPanels || !deps.savePanelJpeg) { toast("当前版本还不支持从画布选面板"); return; }
  pickFilter = "all";
  pickIndex = 0;
  ui.picksearch.value = "";
  [...ui.pickfilters.querySelectorAll("button")].forEach((b) => b.classList.toggle("is-on", b.dataset.filter === "all"));
  ui.picklist.innerHTML = `<div class="wxa-pick-empty">正在扫描全部画布…</div>`;
  ui.picker.classList.add("is-on");
  setTimeout(() => ui.picksearch.focus(), 40);
  /* 跨画布扫盘可能要点时间：结果回来时若弹窗已被关/切了态，就别再渲染 */
  const stamp = ++pickerOpenSeq;
  const rows = await deps.listPanels();
  if (stamp !== pickerOpenSeq || !ui.picker.classList.contains("is-on")) return;
  pickItems = rows || [];
  renderPanelResults();
}
function closePanelPicker() {
  pickerOpenSeq += 1; /* 作废还没扫完的跨画布结果 */
  pickRenderSeq += 1; /* 作废排队中/正在生成的缩略图 */
  pickThumbQ = [];
  ui.picker.classList.remove("is-on");
}
/* 关掉所有属于编辑态的浮层。切阅读态、关闭文章、重新打开文章时都要清，
   否则「从画布插入面板」弹窗会在换画布再回来后残留到阅读态上。
   函数声明有 hoisting，setMode / openWxArticle 里可放心调用。 */
function closeEditorOverlays() {
  closePanelPicker();
  closeWxLinkModal();
  ui.modal.classList.remove("is-on");
  closeColorPicker(false);
}
async function insertPickedPanel(p) {
  if (pickBusy || !p?.item) return;
  pickBusy = true;
  toast("正在把面板转成图片…");
  try {
    const saved = await deps.savePanelJpeg(p.item);
    if (!saved) { toast("这块面板暂时转不成图片"); return; }
    /* 插入即内联 base64：src 与 data-wx-src 都存 data URL，文章文件自包含，
       复制到公众号/导出时图片跟着 HTML 走，不再依赖 images/ 相对路径。
       dataUrl 缺失（老版本 deps）才退回相对路径 + asset URL 的旧行为。 */
    const inline = saved.dataUrl || "";
    const src = inline || saved.url;
    const storeKey = inline || saved.rel;
    if (!inline) wxImgUrls.set(storeKey, saved.url);
    const html = `<p style="${S.img}"><img src="${escapeAttr(src)}" data-wx-src="${escapeAttr(storeKey)}" alt="${escapeAttr(p.label)}" style="width:100%;height:auto;display:block;border-radius:8px;"></p>`;
    insertBlocks([block("image", `canvas:${p.id}`, html, "ok", p.label)]);
    closePanelPicker();
    toast(`已插入「${p.label}」`);
  } catch (err) {
    console.warn("[wx-article] 面板转图失败", err);
    toast(`转图失败：${err?.message || "未知错误"}`);
  } finally {
    pickBusy = false;
  }
}

/* ---------------- 存为模板 / 复制 ---------------- */
function openTemplateModal() {
  ui.tplname.value = host?.title || "";
  ui.modal.classList.add("is-on");
  setTimeout(() => ui.tplname.select(), 40);
}
function commitTemplate() {
  const name = saveTemplateNamed(ui.tplname.value);
  ui.modal.classList.remove("is-on");
  toast(`已存入「我的模板」：${name}`);
}
function copyArticle() {
  if (!host || !(host.blocks || []).length) { toast("还没有内容可复制"); return; }
  syncFromPaper();
  const box = cleanForWechat();
  document.body.append(box);
  box.style.cssText = "position:fixed;left:-99999px;top:0;opacity:0";
  const range = document.createRange();
  range.selectNodeContents(box);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* 浏览器可能拦 */ }
  sel.removeAllRanges();
  box.remove();
  toast(ok ? "已复制 · 到公众号编辑器按 Ctrl+V，排版原样过去" : "浏览器拦了自动复制，请手动全选正文再 Ctrl+C");
}
/* 格式条「复制」：复制整个元素（同组块一起），带完整排版数据。
   主通道：把块数据存进内存 wxaCopyBlocks，粘贴时一次性消费、原样还原
   （配色/字号/对齐都在 html 里）——本工具内复制→粘贴靠这条，完全不依赖系统剪贴板。
   兜底：同时 execCommand(copy) 选中块 html，让贴到外部编辑器时至少保留内联排版。 */
function copySelectedBlock() {
  if (mode !== "edit" || !selBlockId || !host) return;
  const b = host.blocks?.find((x) => x.id === selBlockId);
  if (!b) return;
  syncFromPaper(); /* 把正在编辑的文字先写回 host.blocks，别复制旧内容 */
  const ids = new Set((host.blocks || [])
    .filter((x) => x.id === selBlockId || (b.group && x.group === b.group)).map((x) => x.id));
  const picked = (host.blocks || []).filter((x) => ids.has(x.id));
  if (!picked.length) return;

  /* 主通道：内存数据。深拷贝，避免粘贴前又被编辑改动。 */
  wxaCopyBlocks = picked.map((x) => ({
    id: "", group: "", type: x.type || "text", source: x.source || "",
    html: String(x.html || ""), safe: x.safe || "ok", note: x.note || "",
    pal: x.pal || DEFAULT_PAL, size: x.size || DEFAULT_SIZE,
  }));
  const htmlOut = picked.map((x) => x.html).join("");

  /* 兜底：系统剪贴板写 text/html + text/plain（贴到外部编辑器用）。
     自定义 MIME 在 WebView2 里粘贴时读不回来，就不写了。 */
  const onCopy = (e) => {
    e.clipboardData?.setData("text/html", htmlOut);
    e.clipboardData?.setData("text/plain", picked.map((x) => stripTags(x.html)).join("\n"));
  };
  document.addEventListener("copy", onCopy, { capture: true, once: true });
  const tmp = document.createElement("div");
  tmp.innerHTML = htmlOut;
  tmp.style.cssText = "position:fixed;left:-99999px;top:0;opacity:0";
  document.body.append(tmp);
  const range = document.createRange();
  range.selectNodeContents(tmp);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  try { document.execCommand("copy"); } catch { /* 浏览器可能拦；内存通道仍可用 */ }
  sel.removeAllRanges();
  tmp.remove();
  document.removeEventListener("copy", onCopy, true);
  toast(`已复制 ${picked.length} 个元素 · 在正文粘贴即可还原排版`);
}
function stripTags(html) {
  const d = document.createElement("div");
  d.innerHTML = String(html || "");
  return (d.textContent || "").trim();
}

function toast(msg) {
  ui.toast.textContent = msg;
  ui.toast.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove("is-on"), 2600);
}

/* ---------------- 对外 API ---------------- */
export function initWxArticle(d = {}) {
  deps = d;
  return true;
}
export function wxArticleActive() {
  return active;
}
let openingSeq = 0;
export async function openWxArticle(item, itemEl) {
  if (active || !item || item.type !== "wxarticle" || !ensureRoot()) return false;
  const seq = ++openingSeq;
  closeEditorOverlays(); /* 清掉上一次残留的编辑态浮层（换画布再回来时的弹窗） */
  active = true;
  host = item;
  hostEl = itemEl || null;
  mode = "edit";
  editorHtmlBackup = null;
  lastRange = null;
  articleBody = null;
  root.classList.remove("is-reading");
  root.hidden = false;
  document.body.classList.add("is-wxarticle");
  ui.modeBtn.innerHTML = T_ICONS.read;
  ui.modeBtn.title = "阅读态";
  ui.modeBtn.setAttribute("aria-label", "阅读态");
  /* 真实文件：先读盘拿正文；老块（无 src）仍用块上的 title/blocks 兜底 */
  let data;
  if (item.src) {
    data = await loadArticle(item);
  } else {
    data = {
      version: 1,
      title: item.title || "公众号",
      blocks: Array.isArray(item.blocks) ? item.blocks : [],
    };
  }
  /* 读盘期间被关掉或又开了别的：这次结果丢弃 */
  if (seq !== openingSeq || !active || host !== item) return false;
  item.title = data.title;
  item.blocks = data.blocks;
  bumpBlockSeq(data.blocks);
  await warmImageUrls(data.blocks);
  if (seq !== openingSeq || !active || host !== item) return false;
  selBlockId = null;
  ui.fmt.classList.remove("is-on");
  /* 每次打开都从「全部」标签起步，别把上次的搜索/分类带进来 */
  clearTimeout(palSearchTimer);
  palSearch = "";
  palFilter = "all";
  palSearchShowAll = false;
  if (ui.palSearch) ui.palSearch.value = "";
  if (ui.palSearchClear) ui.palSearchClear.hidden = true;
  renderPalTabs();
  renderPalette();
  renderPaper();
  /* 双击打开默认进阅读态（阅读态即粘贴到公众号后的所见即所得）；
     要改正文由用户点右侧工具栏的铅笔进编辑态。初始 mode=edit 是 setMode("read")
     的前置状态，setMode 内部会备份编辑版正文并渲染过滤版，不走写盘。 */
  setMode("read");
  return true;
}
export function closeWxArticle() {
  if (!active) return;
  openingSeq += 1; /* 作废还没读完的那次 open */
  /* 阅读态下正文是过滤版，先切回编辑态恢复，再同步落盘，避免存进死数据 */
  if (mode === "read") setMode("edit");
  syncFromPaper();
  clearTimeout(saveTimer);
  if (host) {
    const closing = host;
    closing.title = (closing.title || "").trim() || "公众号";
    /* 最后强制写回真实文件（不防抖），再落 items.json、刷新封面 */
    void persistArticle(true).then(() => {
      deps.flushItemsSave?.();
      deps.refreshWxArticleBlock?.(closing);
    });
  }
  active = false;
  host = null;
  hostEl = null;
  closeEditorOverlays();
  root.hidden = true;
  document.body.classList.remove("is-wxarticle");
}

/* 右键「设置名称」：改文章 title。title 真正存在 .wxarticle 文件的 JSON 里，
   必须同步写回文件，否则下次 openWxArticle 会用文件里的旧 title 覆盖块上的值。
   文章可能没打开（articleBody 为空），这里自己读一次文件拿基线再强写。 */
export async function renameWxArticle(item, newTitle) {
  if (!item || item.type !== "wxarticle") return false;
  const title = String(newTitle || "").trim() || "公众号";
  item.title = title;
  item.coverKey = "";
  const canvasId = deps.canvasIdOf?.();
  if (canvasId && item.src && deps.readFileBody && deps.writeFileBack) {
    try {
      const body = await deps.readFileBody(canvasId, item.id);
      let data = {};
      try { data = JSON.parse(String(body.text || "").trim() || "{}") || {}; } catch { /* 空/坏文件当新文章 */ }
      const text = JSON.stringify({
        version: data.version || 1,
        title,
        blocks: Array.isArray(data.blocks) ? data.blocks : [],
      });
      const res = await deps.writeFileBack(canvasId, item.id, text,
        { format: body.format, crlf: body.crlf, stamp: body.stamp }, true);
      if (res && Number.isFinite(res.size)) item.size = res.size;
      /* 若文章正开着，同步写回基线，免得退出时又把旧版正文写回去覆盖改名 */
      if (active && host === item) {
        articleBody = { format: body.format, crlf: body.crlf, stamp: res?.stamp || body.stamp };
      }
    } catch (err) {
      console.warn("[wx-article] 改名写回文件失败", err);
    }
  }
  deps.scheduleItemsSave?.();
  deps.refreshWxArticleBlock?.(item);
  return true;
}

/* ---------------- 共用编辑动作 ----------------
   以下函数供「UI 点击」和「MCP agent」两条路共用，保证手工操作和 agent
   操作走同一条写状态路径，不会写出两种结果。函数声明有 hoisting，
   在前面 bindEvents 里也能直接调。 */
/* 删除一个或多个块（默认连同同组组合块）；与格式条「删除」按钮同一逻辑。 */
function deleteBlocksById(id, wholeGroup = true) {
  if (!active || mode !== "edit") return 0;
  const b = (host?.blocks || []).find((x) => x.id === id);
  if (!b) return 0;
  const ids = new Set((host.blocks || []).filter((x) =>
    x.id === id || (wholeGroup && b.group && x.group === b.group)).map((x) => x.id));
  const before = host.blocks.length;
  host.blocks = host.blocks.filter((x) => !ids.has(x.id));
  ui.paper.querySelectorAll("[data-wxblock-id]").forEach((node) => {
    if (ids.has(node.getAttribute("data-wxblock-id"))) node.remove();
  });
  syncFromPaper();
  ensureCaretAnchor();
  clearBlockSelection();
  schedulePersist();
  return Math.max(0, before - (host.blocks || []).length);
}
/* 按元素名插入（元素选区卡片的共用逻辑）。pick 类（打开面板）不在此列。 */
function insertElementByName(name) {
  if (!active || !host) throw new Error("公众号文章没打开，先调 wx_article_open");
  if (mode !== "edit") setMode("edit");
  const key = String(name || "").trim();
  let el = null;
  for (const g of ELEMENTS) {
    for (const it of g.items) {
      if (it.pick) continue;
      if (it.name === key || it.name.includes(key)) { el = it; break; }
    }
    if (el) break;
  }
  if (!el) throw new Error(`元素选区里没有「${key}」，可先用 wx_article_elements 列出可插入元素`);
  const before = (host.blocks || []).length;
  insertBlocks(el.build());
  return { name: el.name, added: Math.max(0, (host.blocks || []).length - before) };
}
/* 改一个块的文字：只替换块内非装饰文本节点，保留内联样式、装饰 span 和结构。
   支持 \n 换行（转 <br>）。图片/分隔线这类无文字块拒绝。 */
function setBlockText(id, text) {
  if (!active || mode !== "edit") throw new Error("要在编辑态才能改文字");
  const node = ui.paper.querySelector(`[data-wxblock-id="${id}"]`);
  if (!node) throw new Error(`文章里没有块 ${id}`);
  if (node.querySelector("img")) throw new Error(`块 ${id} 是图片，改文字请用文字块`);
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const texts = [];
  let t;
  while ((t = walker.nextNode())) {
    if (t.parentElement?.closest("[data-wx-deco]")) continue;
    texts.push(t);
  }
  const val = String(text ?? "");
  if (!texts.length) {
    const hostEl = node.firstElementChild || node;
    hostEl.append(document.createTextNode(val));
  } else {
    const first = texts[0];
    const frag = document.createDocumentFragment();
    val.split(/\r?\n/).forEach((line, i) => {
      if (i) frag.append(document.createElement("br"));
      frag.append(document.createTextNode(line));
    });
    first.parentNode.replaceChild(frag, first);
    texts.slice(1).forEach((n) => { n.nodeValue = ""; });
  }
  lockDecorations(node);
  syncFromPaper();
  schedulePersist();
  selectBlock(id);
  return true;
}
/* 上移/下移一个块（单块，不连组）：重排 host.blocks 后重渲染。 */
function moveBlockById(id, dir) {
  if (!active || mode !== "edit") throw new Error("要在编辑态才能排序");
  const arr = host?.blocks || [];
  const i = arr.findIndex((b) => b.id === id);
  if (i < 0) throw new Error(`文章里没有块 ${id}`);
  const to = dir === "up" ? i - 1 : i + 1;
  if (to < 0 || to >= arr.length) return false;
  const [b] = arr.splice(i, 1);
  arr.splice(to, 0, b);
  renderPaper();
  schedulePersist();
  selectBlock(id);
  return true;
}
/* 消费内存里的整块复制数据：与格式条「复制」+ Ctrl+V 同一条路径。 */
function pasteFromMemory() {
  if (!active || mode !== "edit") return 0;
  if (!wxaCopyBlocks || !wxaCopyBlocks.length) return 0;
  const blocks = wxaCopyBlocks.map((x) => ({ ...x }));
  wxaCopyBlocks = null;
  insertBlocks(blocks, { keepStyle: true });
  return blocks.length;
}
/* 给选中块设配色/字号：只改一项，另一项沿用当前值，走 restyleSelected。 */
function setSelectedStyle(palSpec, sizeId) {
  if (!selBlockId) throw new Error("请先选中块");
  const b = (host?.blocks || []).find((x) => x.id === selBlockId);
  if (!b) throw new Error("选中的块不存在");
  restyleSelected(palSpec || b.pal || DEFAULT_PAL, sizeId || b.size || DEFAULT_SIZE);
  return true;
}
/* 模板增删套：与「我的模板」面板同一份 localStorage 数据。 */
function saveTemplateNamed(name) {
  if (!active || !host) throw new Error("公众号文章没打开");
  syncFromPaper();
  schedulePersist();
  const nm = String(name || "").trim() || "未命名模板";
  const list = loadTemplates();
  list.unshift({ id: Date.now(), name: nm, title: host.title || "", blocks: JSON.parse(JSON.stringify(host.blocks || [])) });
  saveTemplates(list);
  refreshTemplateItems();
  return nm;
}
function listTemplateBrief() {
  return loadTemplates().map((t) => ({
    id: t.id, name: t.name, title: t.title || "", blocks: (t.blocks || []).length,
  }));
}
function applyTemplateById(id) {
  const t = loadTemplates().find((x) => String(x.id) === String(id));
  if (!t) throw new Error(`没有模板 ${id}`);
  if (!active || !host) throw new Error("公众号文章没打开");
  if (mode === "read") setMode("edit");
  host.title = t.title || host.title;
  host.blocks = JSON.parse(JSON.stringify(t.blocks || []));
  editorHtmlBackup = null;
  renderPaper();
  clearBlockSelection();
  deps.scheduleItemsSave?.();
  deps.refreshWxArticleBlock?.(host);
  schedulePersist();
  return { name: t.name, blocks: host.blocks.length };
}
function deleteTemplateById(id) {
  const list = loadTemplates();
  const next = list.filter((x) => String(x.id) !== String(id));
  if (next.length === list.length) throw new Error(`没有模板 ${id}`);
  saveTemplates(next);
  refreshTemplateItems();
  return true;
}

/* ---------------- MCP / agent 动作层 ----------------
   给无限画布的 MCP 暴露公众号文章编辑能力：这套工具此前缺失，导致 agent
   只能建画布文章块（article_* 那几个），碰不到 wx-article 全屏编辑层。
   这里只做「参数翻译 + 调已共用路径」，不产生第二套写状态逻辑：
   打开走 openWxArticle，切态走 setMode，选中走 selectBlock，其余走上面
   与 UI 共用的 deleteBlocksById / insertElementByName / setBlockText 等。 */
function blockBrief(b) {
  const out = { id: b.id, type: b.type, source: b.source || "", safe: b.safe || "ok", pal: b.pal || "", size: b.size || "" };
  /* 文字摘要：agent 逐块改文字时要看得见当前内容。装饰 span 的文字也无所谓，
     截 60 字够定位；图片块文字少，一起给也不碍事。 */
  out.text = stripTags(b.html || "").slice(0, 60);
  if (b.type === "image" || /<img\b/i.test(b.html || "")) {
    const box = document.createElement("div");
    box.innerHTML = b.html || "";
    const img = box.querySelector("img");
    if (img) {
      const src = img.getAttribute("data-wx-src") || img.getAttribute("src") || "";
      const inline = isInlineImage(src);
      out.image = {
        width: Math.round(parseFloat(img.style.width) || 100),
        align: imgAlignOf(img),
        inline, /* 插入即内联 base64：true 表示文章自包含，不依赖图片文件 */
        /* base64 几十 KB，状态查询只回显摘要，别把 MCP 响应撑爆 */
        src: inline ? `${src.slice(0, 32)}…（base64 ${src.length} 字符）` : src,
      };
    }
  }
  return out;
}
export const wxArticleAgent = {
  /* 当前文章层状态：没打开时给 active:false，不抛错。
     blocks 从 host.blocks 读（编辑态已由 syncFromPaper 同步成 DOM 最新值）。 */
  state() {
    if (!active || !host) return { active: false, mode, title: "", blocks: [] };
    return {
      active: true,
      mode,
      title: host.title || "",
      src: host.src || "",
      selected: selBlockId || "",
      blocks: (host.blocks || []).map(blockBrief),
    };
  },
  /* 打开画布上指定 id 的公众号文章（item 由 agent-tools 从当前画布的 items 里找），
     打开后固定进编辑态——尺寸/对齐都是编辑态功能。 */
  async open(item) {
    if (!item || item.type !== "wxarticle") throw new Error("要打开的不是公众号文章块");
    if (!active || host !== item) {
      const ok = await openWxArticle(item);
      if (!ok) throw new Error("打开公众号文章失败");
    }
    if (mode !== "edit") setMode("edit");
    return this.state();
  },
  close() {
    if (active) closeWxArticle();
    return this.state();
  },

  /* ===== 文章级：新建 / 改名 ===== */
  /* 在当前画布新建一篇空白公众号文章（和 UI「新建公众号文章」同一条路径），
     返回新块 id，agent 再用 open(id) 打开它开始逐块编辑。 */
  async create() {
    const created = await deps.createWxArticle?.();
    if (!created) throw new Error("新建公众号文章失败（当前画布不可用？）");
    return { id: created.id || "", name: created.name || "公众号" };
  },
  rename(title) {
    if (!active || !host) throw new Error("公众号文章没打开，先调 wx_article_open");
    const name = String(title || "").trim() || "公众号";
    void Promise.resolve(renameWxArticle(host, name));
    host.title = name;
    schedulePersist();
    return this.state();
  },
  /* 从公众号链接导入正文：replace 替换整篇，append 追加到末尾。
     和工具条那个入口共用 importWxArticleLink，图片同样内联成 data URL。 */
  async importLink(url, mode = "replace") {
    const r = await importWxArticleLink(url, mode);
    return { ...r, ...this.state() };
  },

  /* ===== 元素级：列出 / 插入 / 改文字 / 删除 / 排序 / 复制粘贴 / 配色字号 ===== */
  /* 元素选区里可插入的元素清单（分组 + 名称 + 块数），insert_element 按 name 用。 */
  elements() {
    return ELEMENTS.map((g) => ({
      group: g.group,
      items: g.items.filter((it) => !it.pick).map((it) => ({
        name: it.name, why: it.why || "", blocks: it.build().length,
      })),
    }));
  },
  insertElement(name) {
    const r = insertElementByName(name);
    return { ...r, ...this.state() };
  },
  setText(id, text) {
    if (!active) throw new Error("公众号文章没打开");
    setBlockText(id, text);
    return this.state();
  },
  deleteBlock(id) {
    if (!active) throw new Error("公众号文章没打开");
    const n = deleteBlocksById(id);
    if (!n) throw new Error(`没删掉块 ${id}（可能不存在或不在编辑态）`);
    return { deleted: n, ...this.state() };
  },
  move(id, direction) {
    if (!active) throw new Error("公众号文章没打开");
    const dir = String(direction || "").trim();
    if (!["up", "down"].includes(dir)) throw new Error("direction 只能 up 或 down");
    if (!moveBlockById(id, dir)) throw new Error(`块 ${id} 已在${dir === "up" ? "最上" : "最下"}面`);
    return this.state();
  },
  copy() {
    if (!active) throw new Error("公众号文章没打开");
    if (!selBlockId) throw new Error("请先选中块（wx_article_select）");
    copySelectedBlock();
    return { copied: selBlockId };
  },
  paste() {
    if (!active) throw new Error("公众号文章没打开");
    const n = pasteFromMemory();
    if (!n) throw new Error("内存里没有复制的元素，请先 wx_article_copy");
    return { pasted: n, ...this.state() };
  },
  palette(pal) {
    if (!active) throw new Error("公众号文章没打开");
    const key = String(pal || "").trim();
    if (key && !PALETTE_IDS.includes(key) && !/^custom:[0-9a-f]{6}$/i.test(key)) {
      throw new Error(`无效配色：${key}（预设 ${PALETTE_IDS.join("/")}，或 custom:RRGGBB）`);
    }
    setSelectedStyle(key, "");
    return this.state();
  },
  fontSize(size) {
    if (!active) throw new Error("公众号文章没打开");
    const key = String(size || "").trim();
    if (!SIZE_STEPS.some((s) => s.id === key)) throw new Error(`无效字号：${key}（${SIZE_STEPS.map((s) => s.id).join("/")}）`);
    setSelectedStyle("", key);
    return this.state();
  },

  /* ===== 模板：列出 / 存 / 套用 / 删 ===== */
  templates() { return { templates: listTemplateBrief() }; },
  saveTemplate(name) { return { name: saveTemplateNamed(name), ...this.templates() }; },
  applyTemplate(id) { const r = applyTemplateById(id); return { ...r, ...this.state() }; },
  deleteTemplate(id) { deleteTemplateById(id); return this.templates(); },

  /* 列出可插入的图片/图表面板（和 UI「从画布选择…」同一份清单），供 insertImage 选 id。 */
  async panels() {
    if (!deps.listPanels) throw new Error("当前版本不支持从画布插入图片");
    const rows = await deps.listPanels();
    return (rows || []).map((p) => ({ id: p.id, label: p.label, sub: p.sub, type: p.type }));
  },
  /* 从画布插入一张图片/图表：复用 UI 的 insertPickedPanel，插入即内联 base64。
     itemId 支持面板完整 id（space/itemId）、纯 item id，或 label 子串。 */
  async insertImage(itemId) {
    if (!active || !host) throw new Error("公众号文章没打开，先调 wx_article_open");
    if (mode !== "edit") setMode("edit");
    if (!deps.listPanels || !deps.savePanelJpeg) throw new Error("当前版本不支持从画布插入图片");
    const key = String(itemId || "").trim();
    if (!key) throw new Error("insert_image 要给面板 id，可先用 wx_article_panels 查看");
    const rows = (await deps.listPanels()) || [];
    const pick = rows.find((p) => p.id === key || p.item?.id === key || p.id.endsWith("/" + key))
      || rows.find((p) => String(p.label || "").includes(key));
    if (!pick) throw new Error(`画布上找不到可插入的图片/图表：${key}`);
    await insertPickedPanel(pick);
    return this.state();
  },
  /* 选中一个块：图片尺寸/对齐操作前要先选中它。 */
  select(id) {
    if (!active) throw new Error("公众号文章没打开，先调 wx_article_open");
    if (mode !== "edit") throw new Error("要先切到编辑态（wx_article_mode edit）");
    const key = String(id || "").trim();
    if (!key) throw new Error("select 要给块 id");
    if (!(host.blocks || []).some((b) => b.id === key)) throw new Error(`文章里没有块 ${key}`);
    selectBlock(key);
    if (selBlockId !== key) throw new Error(`块 ${key} 选不中`);
    return this.state();
  },
  /* 设置选中图片块的宽度（20-100 的百分比）。 */
  imageSize(pct) {
    if (!active) throw new Error("公众号文章没打开，先调 wx_article_open");
    if (mode !== "edit") throw new Error("要先切到编辑态");
    if (!selBlockId) throw new Error("请先选中图片块（wx_article_select）");
    if (!selectedImg()) throw new Error(`块 ${selBlockId} 不是图片块`);
    if (!applyImgWidth(pct)) throw new Error(`无效的宽度：${pct}（要 20-100 的百分比）`);
    return this.state();
  },
  /* 设置选中图片块的对齐：left / center / right。 */
  imageAlign(align) {
    if (!active) throw new Error("公众号文章没打开，先调 wx_article_open");
    if (mode !== "edit") throw new Error("要先切到编辑态");
    if (!selBlockId) throw new Error("请先选中图片块（wx_article_select）");
    if (!selectedImg()) throw new Error(`块 ${selBlockId} 不是图片块`);
    if (!applyImgAlign(align)) throw new Error(`无效的对齐：${align}（只能 left/center/right）`);
    return this.state();
  },
  /* 切编辑/阅读态：阅读态即粘贴到公众号后的所见即所得。 */
  mode_(m) {
    if (!active) throw new Error("公众号文章没打开，先调 wx_article_open");
    const target = String(m || "").trim();
    if (!["edit", "read"].includes(target)) throw new Error("mode 只能 edit 或 read");
    if (mode !== target) setMode(target);
    return this.state();
  },
};
