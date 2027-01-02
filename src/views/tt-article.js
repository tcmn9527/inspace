/* tt-article.js —— 头条文章的全屏读写层。
 *
 * 交互与 wx-article.js 同源（左元素选区 + 右纸张，阅读态=平台预览），
 * 但按头条能力裁剪：标题独立于正文（30 字上限，超出只提示不阻止保存）、
 * 扩展链接单独存字段、元素库只留头条安全元素、阅读态与导出走 toutiaoFilter()
 * 白名单（剔除 flex/grid/渐变/外部链接/SVG 等头条不支持的写法）。
 *
 * 数据：files/<时间戳>.ttarticle，JSON = {version,title,extendLink,blocks}；
 * 图片外置到 tt-assets/<块id>/，html 里用 ttasset:// 占位，打开时还原为 data URL。
 * 样式常量与公众号导出同源（export/assets.js），避免两处漂移。 */

import { CARD_FILL, FONT_STACK_ATTR as FONT, WECHAT_WIDTH } from "./export/assets.js";
import { applyArticleCardMeta } from "./article-meta.js";
import { openColorPicker, closeColorPicker, parseGradient, buildGradient } from "./color-picker.js";
import { ARTICLE_PLATFORMS } from "./article-platforms.js";

const TT = ARTICLE_PLATFORMS.toutiao;
const TITLE_MAX = TT.titleMax;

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
  /* 导出文件夹：向下的箭头落进托盘，语义是「导出成文件夹」 */
  export:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.2v8.4m0 0 3-3m-3 3-3-3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.6 13.4v2.2c0 .7.6 1.2 1.2 1.2h10.4c.7 0 1.2-.5 1.2-1.2v-2.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  /* 块格式条的删除：垃圾桶线性图标，和其余工具同一套 1.3 笔画 */
  trash:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.4 6h11.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M8 6V4.6c0-.6.4-1 1-1h2c.6 0 1 .4 1 1V6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M6.2 6l.7 8.9c.1.8.7 1.4 1.5 1.4h3.2c.8 0 1.4-.6 1.5-1.4L13.8 6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M8.7 9.1v4.3M11.3 9.1v4.3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  /* 从公众号链接导入：用链环图标表达「贴链接」，不再用向下箭头 + 托盘
     （那个看着像把当前文章下载下来）。和其余工具按钮同一套 1.3 线性笔画。 */
  import:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.6 15H6.8a4.4 4.4 0 0 1 0-8.8h1.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M11.4 6.2h1.8a4.4 4.4 0 0 1 0 8.8h-1.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M7.1 10.6h5.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  /* 收藏为元素：星形线性图标，和其余工具同一套 1.3 笔画 */
  star:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.2l2.05 4.15 4.58.67-3.31 3.23.78 4.56L10 13.66l-4.1 2.15.78-4.56L3.37 8.02l4.58-.67L10 3.2z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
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
let editorHtmlBackup = null; // 进阅读态前的原始可编辑 DOM（兼容旧字符串备份）
let editorBackupFrag = null; // 进阅读态前原样收起来的编辑态节点（避免 innerHTML 序列化几十 MB）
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
let pickThumbObserver = null; /* 只为滚进可视区的卡片排缩略图；图片很多时不在屏外的也全生成会很慢 */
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

/* 全文模板存数据根 tt-templates/（index.json 清单 + 每模板一个目录：template.json 正文快照 +
   图片文件），不再塞 localStorage——图片是完整 base64，多了会撑爆 5MB 配额而且失败被静默吞掉。
   这里只缓存清单（id / name / title / extendLink / blocks 数量），正文快照按需从磁盘读。 */
const LS_TPL_LEGACY = "inspace.ttarticle.templates"; /* 旧版 localStorage key：迁移成文件后清掉 */
let templateCache = [];
let legacyTplMigrated = false;

async function refreshTemplateCache() {
  if (!deps.ttTemplateList) { templateCache = []; return templateCache; }
  try {
    const list = await deps.ttTemplateList();
    templateCache = Array.isArray(list) ? list : [];
  } catch (err) {
    console.warn("[tt-article] 读取模板清单失败", err);
    templateCache = [];
  }
  return templateCache;
}
/* 旧版本存在 localStorage 里的模板：逐个搬到数据根文件里，全部成功后清掉旧 key。
   旧列表是最新在前（unshift），反向保存才能让文件清单也保持「最新在前」。 */
async function migrateLegacyTemplates() {
  if (legacyTplMigrated) return;
  legacyTplMigrated = true;
  if (!deps.ttTemplateSave) return;
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(LS_TPL_LEGACY) || "null"); } catch { raw = null; }
  if (!Array.isArray(raw) || !raw.length) {
    try { localStorage.removeItem(LS_TPL_LEGACY); } catch { /* ignore */ }
    return;
  }
  let allOk = true;
  for (const t of [...raw].reverse()) {
    if (!t || typeof t !== "object") continue;
    try {
      await deps.ttTemplateSave({
        name: String(t.name || "").trim() || "未命名模板",
        title: String(t.title || ""),
        extendLink: String(t.extendLink || ""),
        blocks: Array.isArray(t.blocks) ? t.blocks : [],
      });
    } catch (err) {
      allOk = false;
      console.warn("[tt-article] 旧模板迁移失败", err);
    }
  }
  if (allOk) {
    try { localStorage.removeItem(LS_TPL_LEGACY); } catch { /* ignore */ }
  }
}
/* 首次需要模板清单时跑一次：先迁移旧数据，再拉清单 */
let templatesReady = null;
function ensureTemplatesReady() {
  if (!templatesReady) {
    templatesReady = (async () => {
      await migrateLegacyTemplates();
      await refreshTemplateCache();
    })().catch((err) => { console.warn("[tt-article] 初始化模板失败", err); });
  }
  return templatesReady;
}

/* 元素选区宽度：可拖右边界调整，记住上次宽度。默认 264px，与 CSS 保持一致。 */
const PALETTE_W_MIN = 180;
const PALETTE_W_MAX = 480;
const PALETTE_W_DEFAULT = 264;
const LS_PAL_W = "inspace.ttarticle.paletteWidth";
/* 元素选区是否翻到右侧：和宽度一样记住上次选择 */
const LS_PAL_FLIP = "inspace.ttarticle.paletteFlipped";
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
const LS_PAL_FAV = "inspace.ttarticle.paletteFavorites";
const PAL_SEARCH_LIMIT = 50;        // 搜索结果首批显示条数，其余点「显示更多」再展开
const DEFAULT_PAL_FAV = ["竖线小标题", "正文段落", "金句高亮", "分隔线", "引用段"];
let palFav = new Set();
let palFilter = "all";              // all | g:<分组名> | fav | tpl
let palSearch = "";
let palSearchShowAll = false;       // 搜索结果是否已点「显示更多」展开全部
let palSearchTimer = 0;             // 搜索防抖定时器

/* 元素稳定 key：优先显式 id，缺省回退 name（内置元素都没 id，等价旧行为） */
function elKey(el) { return String(el?.id || el?.name || ""); }
function elementRefByKey(key) {
  const groups = elementGroups();
  for (let gi = 0; gi < groups.length; gi++) {
    const ei = groups[gi].items.findIndex((it) => elKey(it) === key);
    if (ei >= 0) return { gi, ei, el: groups[gi].items[ei], group: groups[gi] };
  }
  return null;
}
/* 读取旧数据时把 key 迁移成稳定的 elKey：直接命中则保留，否则按旧 name 找回元素再取新 key */
function migratePalKey(k) {
  if (typeof k !== "string" || !k) return null;
  if (elementRefByKey(k)) return k;
  for (const g of elementGroups()) for (const it of g.items) if (it.name === k) return elKey(it);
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
  p: `margin:0 0 16px;font-size:17px;line-height:1.8;color:#222222;letter-spacing:.2px;text-align:justify;font-family:${FONT};`,
  pInd: `text-indent:2em;`,
  /* 头条编辑器只有一个「标题」级别（工具栏 H）：固定字号加粗、固定左对齐，
     不认 H1/H2/H3 分级、字号与对齐。 */
  h1: `margin:24px 0 12px;font-size:19px;line-height:1.6;color:#222222;font-weight:700;font-family:${FONT};`,
  h2: `margin:24px 0 12px;font-size:19px;line-height:1.6;color:#222222;font-weight:700;font-family:${FONT};`,
  h3: `margin:24px 0 12px;font-size:19px;line-height:1.6;color:#222222;font-weight:700;font-family:${FONT};`,
  quote: `margin:18px 0;padding:10px 14px;border-left:3px solid #d9d9d9;background:#f7f7f7;font-size:16px;line-height:1.75;color:#555555;font-family:${FONT};`,
  pre: `margin:16px 0;padding:12px 14px;background:#f5f5f5;border-radius:4px;font-family:Consolas,Menlo,monospace;font-size:13px;line-height:1.7;color:#333333;white-space:pre-wrap;word-break:break-word;`,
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
  /* 导入/新类型元素的兜底样式（原文自带内联样式的会优先保留原文） */
  list: `margin:16px 0;padding-left:1.6em;font-size:17px;line-height:1.8;color:#222222;font-family:${FONT};`,
  table: `width:100%;border-collapse:collapse;margin:16px 0;font-size:15px;line-height:1.7;color:#222222;`,
  table: `width:100%;border-collapse:collapse;font-size:14px;line-height:1.6;color:#2b2622;font-family:${FONT};`,
  code: `margin:16px 0;padding:12px 14px;background:#f5f2ec;border-radius:6px;font-family:Consolas,Menlo,monospace;font-size:13px;line-height:1.65;color:#3f3a36;white-space:pre-wrap;word-break:break-word;`,
  card: `margin:16px 0;padding:14px 16px;background:${CARD_FILL};border:1px solid #e6d8c4;border-radius:10px;font-size:15px;line-height:1.8;color:#2b2622;font-family:${FONT};`,
  media: `margin:18px 0;padding:12px 14px;background:${CARD_FILL};border:1px dashed #d6c5ad;border-radius:10px;font-size:14px;line-height:1.7;color:#5b5248;font-family:${FONT};`,
};
/* 头条正文不写死 font-family：编辑态继承软件当前字体（默认文楷），预览由容器统一用系统字体；
   代码块/行内代码必须保留等宽字体，跳过替换。 */
Object.keys(S).forEach((k) => {
  if (k === "pre" || k === "code") return;
  S[k] = S[k].replace(/font-family:[^;]*;?/g, "");
});
S.centerHeading = "margin:28px 0 16px;text-align:center;font-size:20px;line-height:1.5;color:#222222;font-weight:700;letter-spacing:1px;";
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
  /* 头条正文偏紧凑：17px 基准下宽松档落在 19px（0.88/1/1.12 → 15/17/19px） */
  { id: "loose", label: "宽松", scale: 1.12 },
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
/* 渐变配色 spec：grad:<angle>:<hexA>:<hexB>[:<l>:<r>]（hex 不带 #）。
   l = 纯起色段结束位置，r = 纯终色段起点（0-100，l <= r）；
   旧的 4 段写法不带 l/r，按全渐变（l=0, r=100）处理。
   解析出渐变 CSS 串 + 代表色；代表色取起点，供 border / 文字这类
   不吃渐变的属性继续用，保证换了渐变后这些地方也跟着变。 */
const GRAD_SPEC_RE = /^grad:(-?\d+):([0-9a-f]{6}):([0-9a-f]{6})(?::(\d{1,3}):(\d{1,3}))?$/i;
export function parseGradSpec(spec) {
  const m = typeof spec === "string" ? GRAD_SPEC_RE.exec(spec) : null;
  if (!m) return null;
  const angle = Number(m[1]) || 0;
  const from = `#${m[2].toLowerCase()}`;
  const to = `#${m[3].toLowerCase()}`;
  const l = m[4] === undefined ? 0 : Math.max(0, Math.min(100, Number(m[4]) || 0));
  const r = m[5] === undefined ? 100 : Math.max(l, Math.min(100, Number(m[5]) || 0));
  return { angle, from, to, l, r, css: buildGradient(angle, from, to, l, r) };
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
      softGradient: buildGradient(gradSpec.angle, softA, softB, gradSpec.l, gradSpec.r),
      soft2Gradient: buildGradient(gradSpec.angle, soft2A, soft2B, gradSpec.l, gradSpec.r),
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
  centerHeading: [{ sel: "", prop: "color", role: "accent" }],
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
  list: [
    { sel: "", prop: "color", role: "ink" },
    { sel: "li,strong,b", prop: "color", role: "ink" },
  ],
  table: [
    { sel: "", prop: "color", role: "ink" },
    { sel: "th", prop: "backgroundColor", role: "soft" },
    { sel: "th", prop: "color", role: "onSoftAccent" },
  ],
  code: [
    { sel: "", prop: "backgroundColor", role: "soft2" },
    { sel: "", prop: "color", role: "ink" },
  ],
  card: [
    { sel: "", prop: "backgroundColor", role: "soft" },
    { sel: "", prop: "borderColor", role: "line" },
    { sel: "", prop: "color", role: "onSoftInk" },
  ],
  media: [
    { sel: "", prop: "backgroundColor", role: "soft" },
    { sel: "", prop: "borderColor", role: "line" },
    { sel: "", prop: "color", role: "onSoftInk" },
  ],
};
/* 元素类型注册表：导入识别、元素库展示、导入报告共用一份类型知识。
   以后要「吸纳」新元素，在这里补一条类型 + COLOR_STRATEGY 槽位即可。 */
const ELEMENT_TYPES = {
  h1: { label: "大标题" },
  h2: { label: "标题" },
  h3: { label: "小标题" },
  centerHeading: { label: "标题" },
  sub: { label: "正文" },
  p: { label: "正文段落" },
  text: { label: "正文" },
  quote: { label: "引用" },
  gold: { label: "居中强调" },
  card: { label: "卡片容器" },
  ul: { label: "无序列表" },
  ol: { label: "有序列表" },
  list: { label: "列表" },
  table: { label: "表格" },
  pre: { label: "代码块" },
  code: { label: "代码块" },
  rule: { label: "分隔线" },
  follow: { label: "关注引导" },
  note: { label: "说明小字" },
  step: { label: "步骤" },
  check: { label: "勾选清单" },
  bubbleL: { label: "对话气泡" },
  bubbleR: { label: "对话气泡" },
  img: { label: "图片" },
  image: { label: "图片" },
  media: { label: "媒体占位卡" },
  tpl: { label: "整篇模板" },
};
function typeLabel(type) {
  return ELEMENT_TYPES[type]?.label || "自定义块";
}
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

/* ---------------- 元素选区：只保留头条文章支持的格式 ----------------
   头条编辑器（Syllepsis / ProseMirror）和「文档导入」只保留结构类格式：
   标题、正文、加粗/斜体/下划线/删除线、引用、有序/无序列表、代码块、表格、图片、对齐。
   颜色、底色、边框、圆角卡片在头条侧会被平台清洗，所以这些装饰元素全部不放进元素库；
   预览也按头条文章的样子渲染（黑字 + 系统字体）。 */
const ELEMENTS = [
  { group: "标题", icon: "🔠", items: [
    /* 头条只有一种原生「标题」（工具栏 H 按钮）：加粗固定字号、左对齐、前带红色斜杠；
       H1/H2/H3 分级、字号、居中/居右都不认，所以元素库也只给一个「标题」。
       旧名（大标题/中标题/小标题/居中标题）作为别名保留，老脚本或习惯调用仍可插入。 */
    { name: "标题", thumb: "H", safe: "ok", why: "头条原生标题 · 加粗 · 左对齐", aliases: ["大标题", "中标题", "小标题", "居中标题"], build: () => [block("h2", "", `<h2 style="${S.h2}">在这里写下标题</h2>`)] },
  ] },
  { group: "正文", icon: "¶", items: [
    { name: "正文段落", thumb: "文", safe: "ok", why: "17px · 1.8 行高", build: () => [block("p", "", P(S.p, "在这里写下正文。头条正文每段别太长，段落之间留出呼吸感，读起来更轻松。"))] },
    { name: "首行缩进段", thumb: "缩进", safe: "ok", why: "首行缩进 2 字符", build: () => [block("p", "", P(S.p + S.pInd, "这是一段首行缩进的正文，适合叙事和长段落阅读。"))] },
    { name: "重点强调段", thumb: "强调", safe: "ok", why: "段内加粗关键词", build: () => [
      block("p", "", `<p style="${S.p}">普通文字里把 <strong>关键词</strong> 加粗，重点一眼就能看到。</p>`),
    ] },
    { name: "居中强调", thumb: "★", safe: "ok", why: "居中加粗 · 金句", build: () => [
      block("p", "", `<p style="${S.p}text-align:center;"><strong>把最想说的那句话，放在这里。</strong></p>`),
    ] },
    { name: "引用段", thumb: "❝", safe: "ok", why: "引用块", build: () => [block("quote", "", `<blockquote style="${S.quote}">引用一句耐人寻味的话，会让文章更有层次。</blockquote>`)] },
  ] },
  { group: "列表 / 代码", icon: "☰", items: [
    { name: "有序列表", thumb: "1.", safe: "ok", why: "1. 2. 3. 有序列表", build: () => [
      block("ol", "", `<ol style="${S.list}"><li>第一步：先做最关键的那一件。</li><li>第二步：给后续动作排个顺序。</li><li>第三步：回头检查是否闭环。</li></ol>`),
    ] },
    { name: "无序列表", thumb: "•", safe: "ok", why: "圆点项目列表", build: () => [
      block("ul", "", `<ul style="${S.list}"><li>清单第一项，先说重点。</li><li>清单第二项，节奏保持一致。</li><li>清单第三项，收尾也别落下。</li></ul>`),
    ] },
    { name: "代码块", thumb: "</>", safe: "ok", why: "等宽字体代码块", build: () => [
      block("pre", "", `<pre style="${S.pre}"><code>在这里粘贴代码或日志</code></pre>`),
    ] },
  ] },
  { group: "表格", icon: "▦", items: [
    { name: "表格", thumb: "▦", safe: "ok", why: "3 行 × 3 列 · 首行表头", build: () => [
      block("table", "", `<table style="${S.table}"><tbody><tr><th>表头 1</th><th>表头 2</th><th>表头 3</th></tr><tr><td>内容 1</td><td>内容 2</td><td>内容 3</td></tr><tr><td>内容 1</td><td>内容 2</td><td>内容 3</td></tr></tbody></table>`),
    ] },
  ] },
  { group: "选择资源", icon: "🧩", items: [
    { name: "从画布选择…", thumb: "🔎", safe: "ok", why: "搜索图片 / 图表", pick: true },
    { name: "从本地选择", thumb: "🖼️", safe: "ok", why: "本地图片 · base64", local: true },
  ] },
];

/* 元素检索/归类元数据：按 name 注入拼音（全拼首字母，空格分隔）与二级子组。 */
const ELEMENT_META = {
  "标题":         { py: "bt biao ti", sub: "标题" },
  "正文段落":     { py: "zwdl zheng wen duan luo", sub: "正文" },
  "首行缩进段":   { py: "sxsd shou hang suo jin duan", sub: "正文" },
  "重点强调段":   { py: "zdqtd zhong dian qiang tiao duan", sub: "强调" },
  "居中强调":     { py: "jzqj ju zhong qiang tiao", sub: "强调" },
  "引用段":       { py: "yyd yin yong duan", sub: "强调" },
  "有序列表":     { py: "yxlb you xu lie biao", sub: "列表" },
  "无序列表":     { py: "wxlb wu xu lie biao", sub: "列表" },
  "代码块":       { py: "dmk dai ma kuai", sub: "代码" },
  "表格":         { py: "bg biao ge", sub: "表格" },
  "从画布选择…": { py: "chbxz cong hua bu xuan ze", sub: "资源" },
  "从本地选择":   { py: "cbdxz cong ben di xuan ze", sub: "资源" },
};
ELEMENTS.forEach((g) => g.items.forEach((el) => {
  const m = ELEMENT_META[el.name];
  if (m) { el.py = m.py; el.sub = m.sub; }
}));

/* ---------- 我的元素（选中块「收藏为元素」沉淀下来的自定义元素） ----------
   本地文件存储：数据根 wx-elements/ 下 index.json 清单 + 每个元素一个目录
   （block.html + 图片文件）。前端拿到 / 传出的 html 仍是内联 base64（和文章正文一致），
   后端落盘时把图片拆成文件、读取时再拼回来。
   旧版存在 localStorage / IndexedDB 里的数据，首次加载自动迁移到文件后清掉。 */
const CUSTOM_EL_KEY = "inspace.wxarticle.elements.v1";
const CUSTOM_EL_LEGACY_DB = "inspace-wxarticle";
const CUSTOM_EL_LEGACY_STORE = "elements";
let customElements = [];
let customElReady = null;

function normalizeCustomElements(raw) {
  return Array.isArray(raw)
    ? raw.filter((x) => x && typeof x.html === "string" && x.html).map((x) => ({
        id: String(x.id || ""),
        name: String(x.name || "我的元素").slice(0, 40),
        type: String(x.type || "card"),
        html: String(x.html || ""),
        safe: x.safe === "ok" ? "ok" : "warn",
        note: String(x.note || ""),
        sig: String(x.sig || ""),
        category: String(x.category || "").slice(0, 20),
      }))
    : [];
}
/* 旧版 IndexedDB 只用于迁移：读旧数据、迁完清空 */
function legacyIdb(mode, fn) {
  return new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(CUSTOM_EL_LEGACY_DB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CUSTOM_EL_LEGACY_STORE)) db.createObjectStore(CUSTOM_EL_LEGACY_STORE, { keyPath: "id" });
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction(CUSTOM_EL_LEGACY_STORE, mode);
        const out = fn(tx.objectStore(CUSTOM_EL_LEGACY_STORE));
        tx.oncomplete = () => { db.close(); resolve(out && out.result !== undefined ? out.result : out); };
        tx.onerror = () => { db.close(); reject(tx.error); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      } catch (e) { db.close(); reject(e); }
    };
  });
}
async function readLegacyCustomElements() {
  let out = [];
  try { out = normalizeCustomElements(JSON.parse(localStorage.getItem(CUSTOM_EL_KEY) || "[]")); } catch { out = []; }
  if (!out.length) {
    try {
      const box = await legacyIdb("readonly", (store) => {
        const b = {};
        const r = store.getAll();
        r.onsuccess = () => { b.result = r.result || []; };
        return b;
      });
      out = normalizeCustomElements(box);
    } catch { /* 没有旧库就算了 */ }
  }
  return out;
}
async function clearLegacyCustomElements() {
  try { localStorage.removeItem(CUSTOM_EL_KEY); } catch { /* 删不掉就留着 */ }
  try { await legacyIdb("readwrite", (store) => { store.clear(); return null; }); } catch { /* 没有旧库就算了 */ }
}
function refreshCustomElUi() {
  if (!root || root.hidden) return;
  try { renderPalTabs(); renderPalette(); } catch { /* 界面还没初始化完就算了 */ }
}
function loadCustomElements() {
  customElements = [];
  customElReady = (async () => {
    let list = [];
    try {
      if (deps.wxElementsList) list = normalizeCustomElements(await deps.wxElementsList());
    } catch (error) {
      console.warn("[wx-elements] 读取我的元素失败", error);
    }
    if (!list.length && deps.wxElementsSave) {
      /* 旧版 localStorage / IndexedDB 数据迁到本地文件 */
      const legacy = await readLegacyCustomElements();
      if (legacy.length) {
        const migrated = [];
        for (const item of legacy) {
          try {
            const saved = await deps.wxElementsSave(item);
            migrated.push(normalizeCustomElements([saved])[0] || item);
          } catch { migrated.push(item); }
        }
        if (migrated.length) list = migrated;
        await clearLegacyCustomElements();
      }
    }
    customElements = list;
    invalidateElementSigCache();
    refreshCustomElUi();
  })();
}
function customElementItem(c) {
  return {
    name: c.name,
    thumb: "🧩",
    safe: c.safe,
    why: `我的元素${c.category ? `·${c.category}` : ""}`,
    type: c.type,
    customId: c.id,
    category: c.category || "",
    sig: c.sig || "",
    build: () => [block(c.type, "", c.html, c.safe, c.note)],
  };
}
function customElementGroup() {
  if (!customElements.length) return null;
  return { group: "我的元素", icon: "⭐", items: customElements.map(customElementItem) };
}
/* 自定义元素按分类归到对应分组：分类是内置分组（标题 / 段落 / 小图标 / 装饰…）就并进去，
   是新分类就新建一个分组；同时它们仍然全部出现在「我的元素」里。 */
function elementGroups() {
  if (!customElements.length) return ELEMENTS;
  const groups = ELEMENTS.map((g) => ({ ...g, items: [...g.items] }));
  const byName = new Map(groups.map((g) => [g.group, g]));
  for (const c of customElements) {
    const cat = String(c.category || "").trim();
    if (!cat || cat === "我的元素") continue;
    const item = customElementItem(c);
    if (byName.has(cat)) {
      byName.get(cat).items.push(item);
    }
    /* 头条不新增自定义分组：旧公众号分类（如「整篇模板」「对话气泡」）不套过来，
       自定义元素仍完整出现在「我的元素」里，需要时从那里插入。 */
  }
  groups.push({ group: "我的元素", icon: "⭐", items: customElements.map(customElementItem) });
  return groups;
}
function uniqueCustomName(base) {
  const clean = String(base || "我的元素").trim().slice(0, 32) || "我的元素";
  const names = new Set(customElements.map((c) => c.name));
  if (!names.has(clean)) return clean;
  for (let i = 2; i < 1000; i += 1) {
    const next = `${clean} ${i}`;
    if (!names.has(next)) return next;
  }
  return `${clean} ${Date.now()}`;
}
async function addCustomElement({ name, type, html, safe = "warn", note = "", sig = "" }) {
  const text = String(html || "");
  if (!text.trim()) { toast("这个块内容为空，存不了"); return null; }
  try { await customElReady; } catch { /* 加载失败也继续存 */ }
  if (!deps.wxElementsSave) { toast("当前版本不支持收藏元素"); return null; }
  const item = {
    id: "ce" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: uniqueCustomName(name),
    type: type || "card",
    html: text,
    safe: safe === "ok" ? "ok" : "warn",
    note: String(note || ""),
    sig: String(sig || ""),
  };
  try {
    const saved = await deps.wxElementsSave(item);
    const stored = normalizeCustomElements([saved])[0] || item;
    customElements.push(stored);
    invalidateElementSigCache();
    return stored;
  } catch (error) {
    toast(`收藏失败：${error?.message || error || "保存出错"}`);
    return null;
  }
}
async function removeCustomElement(id) {
  try { await customElReady; } catch { /* 加载失败也继续删 */ }
  const idx = customElements.findIndex((c) => c.id === id);
  if (idx < 0) return false;
  const [removed] = customElements.splice(idx, 1);
  try {
    if (!deps.wxElementsDelete) throw new Error("当前版本不支持删除元素");
    await deps.wxElementsDelete(id);
    invalidateElementSigCache();
    return true;
  } catch (error) {
    customElements.splice(idx, 0, removed);
    toast(`删除失败：${error?.message || error || "删除出错"}`);
    return false;
  }
}

let editingCustomId = "";
function openCustomElementEditor(id) {
  const c = customElements.find((x) => x.id === id);
  if (!c || !ui?.elEditModal) return;
  editingCustomId = id;
  ui.elName.value = c.name;
  ui.elCat.value = c.category || "";
  const builtinCats = ELEMENTS.map((g) => g.group).filter((n) => n !== "整篇模板" && n !== "选择资源");
  const cats = [...new Set([...builtinCats, ...customElements.map((x) => x.category).filter(Boolean)])];
  ui.elCats.innerHTML = cats.map((n) => `<option value="${escapeAttr(n)}"></option>`).join("");
  ui.elEditModal.classList.add("is-on");
  setTimeout(() => { ui.elName.focus(); ui.elName.select(); }, 30);
}
function closeCustomElementEditor() {
  editingCustomId = "";
  ui?.elEditModal?.classList.remove("is-on");
}
async function commitCustomElementEdit() {
  const c = customElements.find((x) => x.id === editingCustomId);
  if (!c) { closeCustomElementEditor(); return; }
  const name = ui.elName.value.trim().slice(0, 40) || c.name;
  const category = ui.elCat.value.trim().slice(0, 20);
  if (!deps.wxElementsUpdate) { toast("当前版本不支持修改元素"); return; }
  try {
    const saved = await deps.wxElementsUpdate(c.id, name, category);
    c.name = String(saved?.name || name);
    c.category = String(saved?.category ?? category);
    invalidateElementSigCache();
    closeCustomElementEditor();
    renderPalTabs();
    renderPalette();
    toast(`已保存元素「${c.name}」`);
  } catch (error) {
    toast(`保存失败：${error?.message || error || "保存出错"}`);
  }
}

loadPalettePrefs(); // ELEMENTS 就绪后再读本地偏好，key 迁移需要查元素表

/* 新建一篇公众号文章时写进 .wxarticle 文件的初始正文（JSON）。
   默认空白：内容由用户从左侧元素选区点选、或套用模板插入，不再塞示例文章。 */
export function defaultTtArticle() {
  return {
    version: 1,
    title: TT.defaultTitle,
    extendLink: "",
    blocks: [],
  };
}

/* ---------------- 构建全屏层 DOM ---------------- */
function ensureRoot() {
  if (root) return true;
  root = document.createElement("div");
  root.id = "tta-root";
  root.className = "wxa-root tta-root";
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
      <button type="button" class="wxa-tool" data-act="export" title="导出 Word 文档（头条「文档导入」用）" aria-label="导出 Word 文档（头条「文档导入」用）">${T_ICONS.export}</button>
    </div>
    <div class="wxa-fmt" data-role="fmt">
      <span class="wxa-fmt-textctl" data-role="fmt-textctl">
        <span class="wxa-style-lab">对齐</span><span class="wxa-text-aligns" data-role="fmt-textaligns"></span>
      </span>
      <span class="wxa-fmt-imgctl" data-role="fmt-imgctl">
        <span class="wxa-style-lab">尺寸</span>
        <span class="wxa-img-size"><input type="number" class="wxa-img-size-input" data-role="fmt-imgsize" min="20" max="100" step="1" aria-label="图片宽度百分比"><span class="wxa-img-size-unit">%</span></span>
        <span class="wxa-fmt-sep"></span>
        <span class="wxa-style-lab">对齐</span><span class="wxa-img-aligns" data-role="fmt-imgaligns"></span>
      </span>
      <span class="wxa-fmt-tablectl" data-role="fmt-tablectl">
        <span class="wxa-tbl-size" data-role="fmt-tblsize"></span>
        <button type="button" class="wxa-tbl-btn" data-tblop="add-row" title="在下方添加一行">＋ 行</button>
        <button type="button" class="wxa-tbl-btn" data-tblop="del-row" title="删除当前行">－ 行</button>
        <button type="button" class="wxa-tbl-btn" data-tblop="add-col" title="在右侧添加一列">＋ 列</button>
        <button type="button" class="wxa-tbl-btn" data-tblop="del-col" title="删除当前列">－ 列</button>
      </span>
      <button type="button" class="wxa-fmt-copy" data-act="fmt-copy" title="复制这个元素" aria-label="复制这个元素">${T_ICONS.copy}</button>
      <button type="button" class="wxa-fmt-del" data-act="fmt-del" title="删除选中元素" aria-label="删除选中元素">${T_ICONS.trash}</button>
    </div>
    <div class="wxa-el-preview" data-role="el-preview" hidden>
      <div class="wxa-el-preview-head" data-role="el-preview-name"></div>
      <div class="wxa-el-preview-paper" data-role="el-preview-paper"></div>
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
    <div class="wxa-modal" data-role="report">
      <div class="wxa-modal-box wxa-report-box">
        <h3>导入完成</h3>
        <div data-role="report-body"></div>
        <div class="wxa-modal-acts">
          <button type="button" class="wxa-btn wxa-primary" data-act="report-ok">完成</button>
        </div>
      </div>
    </div>
    <div class="wxa-modal" data-role="eledit">
      <div class="wxa-modal-box">
        <h3>编辑元素</h3>
        <p>分类填已有分组（标题 / 正文 / 清单 / 装饰）会并进去；留空或别的分类只放在「我的元素」里。</p>
        <label class="wxa-eledit-lab" for="tta-el-name">名称</label>
        <input type="text" id="tta-el-name" data-role="el-name" maxlength="40" placeholder="元素名称" aria-label="元素名称">
        <label class="wxa-eledit-lab" for="tta-el-cat">分类</label>
        <input type="text" id="tta-el-cat" data-role="el-cat" maxlength="20" placeholder="如：标题 / 正文 / 清单 / 装饰" list="tta-el-cats" aria-label="元素分类">
        <datalist id="tta-el-cats" data-role="el-cats"></datalist>
        <div class="wxa-modal-acts">
          <button type="button" class="wxa-btn" data-act="el-edit-cancel">取消</button>
          <button type="button" class="wxa-btn wxa-primary" data-act="el-edit-ok">保存</button>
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
    elPreview: root.querySelector('[data-role="el-preview"]'),
    elPreviewName: root.querySelector('[data-role="el-preview-name"]'),
    elPreviewPaper: root.querySelector('[data-role="el-preview-paper"]'),
    localImage: root.querySelector('[data-role="local-image"]'),
    modal: root.querySelector('[data-role="modal"]'),
    tplname: root.querySelector('[data-role="tplname"]'),
    linkModal: root.querySelector('[data-role="linkimport"]'),
    wxlink: root.querySelector('[data-role="wxlink"]'),
    wxlinkStatus: root.querySelector('[data-role="wxlinkstatus"]'),
    reportModal: root.querySelector('[data-role="report"]'),
    reportBody: root.querySelector('[data-role="report-body"]'),
    elEditModal: root.querySelector('[data-role="eledit"]'),
    elName: root.querySelector('[data-role="el-name"]'),
    elCat: root.querySelector('[data-role="el-cat"]'),
    elCats: root.querySelector('[data-role="el-cats"]'),
    picker: root.querySelector('[data-role="picker"]'),
    picksearch: root.querySelector('[data-role="picksearch"]'),
    pickfilters: root.querySelector('[data-role="pickfilters"]'),
    picklist: root.querySelector('[data-role="picklist"]'),
    modeBtn: root.querySelector('[data-act="mode"]'),
    fmt: root.querySelector('[data-role="fmt"]'),
    fmtTextCtl: root.querySelector('[data-role="fmt-textctl"]'),
    fmtImgCtl: root.querySelector('[data-role="fmt-imgctl"]'),
    saveElBtn: null,
    fmtDots: null,
    fmtSizes: null,
    fmtTextAligns: root.querySelector('[data-role="fmt-textaligns"]'),
    fmtTableCtl: root.querySelector('[data-role="fmt-tablectl"]'),
    fmtTblSize: root.querySelector('[data-role="fmt-tblsize"]'),
    fmtImgSize: root.querySelector('[data-role="fmt-imgsize"]'),
    fmtImgAligns: root.querySelector('[data-role="fmt-imgaligns"]'),
  };
  bindEvents();
  return true;
}

function titleLen(s) { return Array.from(String(s || "")).length; }

function bindEvents() {
  /* 元素选区右边界可左右拖动控制宽度：和左侧树分隔条同一套
     setPointerCapture 交互。只在编辑态生效（阅读态选区整块隐藏）。 */
  ui.workspace.style.setProperty("--wxa-palette-w", `${loadPaletteWidth()}px`);
  /* 滚动正文时格式条跟着选中块走；窗口缩放同理。
     长图文滚动事件很密，读布局很贵：用 rAF 合并到每帧最多算一次 */
  let fmtScrollRaf = 0;
  ui.scroller?.addEventListener("scroll", () => {
    if (fmtScrollRaf) return;
    fmtScrollRaf = requestAnimationFrame(() => {
      fmtScrollRaf = 0;
      if (active) positionFmt();
    });
  }, { passive: true });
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
    /* 表格：加行/删行/加列/删列 */
    const tblop = e.target.closest("[data-tblop]");
    if (tblop) {
      e.preventDefault();
      tableOp(tblop.dataset.tblop);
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
    if (act === "back" || act === "exit") closeTtArticle();
    else if (act === "mode") setMode(mode === "edit" ? "read" : "edit");
    else if (act === "tpl") openTemplateModal();
    else if (act === "tpl-cancel") ui.modal.classList.remove("is-on");
    else if (act === "tpl-ok") commitTemplate();
    else if (act === "export") void exportArticle();
    else if (act === "import") openWxLinkModal();
    else if (act === "wxlink-cancel") closeWxLinkModal();
    else if (act === "wxlink-ok") void commitWxLinkImport();
    else if (act === "report-ok") closeReportModal();
    else if (act === "fmt-save-el") void saveSelectedAsElement();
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
      /* 切到「我的模板」：确保旧数据迁移完、清单是最新的，再重绘一次 */
      if (f === "tpl") {
        void ensureTemplatesReady()
          .then(() => refreshTemplateCache())
          .then(() => { if (active && palFilter === "tpl") renderPalette(); });
      }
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
    else if (act === "pal-edit-el") openCustomElementEditor(t.dataset.cid || "");
    else if (act === "el-edit-cancel") closeCustomElementEditor();
    else if (act === "el-edit-ok") void commitCustomElementEdit();
    else if (act === "pal-del-el") {
      const cid = t.dataset.cid || "";
      const target = customElements.find((c) => c.id === cid);
      if (!target) return;
      void (async () => {
        if (!(await removeCustomElement(cid))) return;
        renderPalTabs();
        renderPalette();
        toast(`已从「我的元素」删除：${target.name}`);
      })();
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
    hideElPreview();
    if (vlRaf) return;
    vlRaf = requestAnimationFrame(() => { vlRaf = 0; paintVisible(); });
  }, { passive: true });
  /* 悬停元素卡片 → 右侧浮出预览（mouseover + pointermove 都听：真鼠标移动和调试悬停都能触发） */
  const onPaletteHover = (e) => {
    const card = e.target.closest?.(".wxa-el");
    if (!card || !ui.palette.contains(card)) { scheduleHideElPreview(); return; }
    showElPreview(card);
  };
  ui.palette.addEventListener("mouseover", onPaletteHover);
  ui.palette.addEventListener("pointermove", onPaletteHover, { passive: true });
  ui.palette.addEventListener("mouseleave", scheduleHideElPreview);
  ui.elPreview.addEventListener("mouseenter", () => clearTimeout(elPreviewTimer));
  ui.elPreview.addEventListener("mouseleave", scheduleHideElPreview);
  /* 选区高度/宽度变化（窗口缩放、拖分隔条、左右翻转）后补铺当前视口内的元素行 */
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => { if (active && !root.hidden) paintVisible(); }).observe(ui.palette);
  }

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
  ui.paper.addEventListener("input", (e) => {
    /* 结果兜底：中文输入法 composition 会绕过 beforeinput 把裸字塞进 DOM，
       这里在每次输入后清掉元素外的裸文字（元素内部编辑不受影响）。 */
    if (mode === "edit" && stripLooseText()) toast("文字只能在元素中编辑，请从左侧「元素选区」插入");
    /* 任何编辑（打字、删除、粘贴）后都保证末尾有一个可落光标的空行。 */
    if (mode === "edit") ensureCaretAnchor();
    const target = e.target?.nodeType === 1 ? e.target : e.target?.parentElement;
    if (target?.closest?.(`.${CARET_CLS}`)) return; /* 末尾空行里打的字已被 stripLooseText 清掉 */
    /* 输入时只打脏标记：不在这里序列化 html、也不立刻排保存，
       否则长图文每敲一个字都要拷贝/解析块里的内联 base64，输入会非常卡 */
    if (!markDirtyBlock(target)) dirtyFallback = true;
    scheduleIdlePersist();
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
    if (!ui.modal.classList.contains("is-on")) { e.preventDefault(); closeTtArticle(); }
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
    const html = String(b?.html || "");
    /* 全是内联 base64 的块（导入文章基本如此）不用塞进 DOM 解析一遍：
       长图文 80 个块全解析一次要几百毫秒，打开时明显卡顿 */
    if (!html.includes("data-wx-src")) return;
    if (!/data-wx-src\s*=\s*["'](?!data:)/i.test(html)) return;
    const box = document.createElement("div");
    box.innerHTML = html;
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
/* 输入时只给正在编辑的块打脏标记，不立刻序列化（见 flushDirtyBlocks） */
function markDirtyBlock(node) {
  if (!host || mode !== "edit") return false;
  const n = node?.closest?.("[data-wxblock]");
  if (!n || !ui.paper.contains(n)) return false;
  const id = n.getAttribute("data-wxblock-id") || "";
  if (!id) return false;
  dirtyBlockIds.add(id);
  return true;
}
/* 把脏块的最新 DOM 内容写回 host.blocks（只处理改过的块） */
function flushDirtyBlocks() {
  if (!host || mode !== "edit") { dirtyBlockIds.clear(); dirtyFallback = false; return; }
  if (dirtyFallback) {
    dirtyFallback = false;
    dirtyBlockIds.clear();
    syncFromPaper();
    return;
  }
  if (!dirtyBlockIds.size) return;
  const nodes = [...ui.paper.children].filter((n) => n.hasAttribute?.("data-wxblock"));
  for (const n of nodes) {
    const id = n.getAttribute("data-wxblock-id") || "";
    if (!dirtyBlockIds.has(id)) continue;
    const b = (host.blocks || []).find((x) => x.id === id);
    if (b) b.html = serializeBlockHtml(n);
  }
  dirtyBlockIds.clear();
}
function syncFromPaper() {
  dirtyBlockIds.clear();
  dirtyFallback = false;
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
  } else if (!ui.paper.querySelector(".wxa-placeholder")) {
    /* 正文块被整段删空（全选删除把块容器也一起去掉）：同步成空数组。
       否则 host.blocks 还留着删之前的内容，切预览会按旧数据把旧正文又画出来。 */
    host.blocks = [];
  }
}

/* ---------- 真实文件读写：.wxarticle 里存 {version,title,blocks} 的 JSON ---------- */
/* 块对象上挂了运行期缓存（_elSig / _json / ...），序列化时一律跳过，绝不写进文件 */
function publicJsonReplacer(key, value) {
  return key.startsWith("_") ? undefined : value;
}
/* ---------- 正文图片外置：落盘时把图片拆到画布 wx-assets/<块id>/，
   文章 JSON 里只留 ttasset://<文件名> 占位。这样保存只传几百 KB 的小 JSON，
   插入 / 编辑 / 保存不会再搬几十 MB 内联图片过 IPC；打开时再把占位还原成 data URL。 ---------- */
const TT_ASSET_PREFIX = "ttasset://";
const TT_ASSET_EXT = {
  png: "png", jpeg: "jpg", jpg: "jpg", gif: "gif", webp: "webp",
  "svg+xml": "svg", bmp: "bmp", "x-icon": "ico", "vnd.microsoft.icon": "ico", avif: "avif",
};
let articleAssets = new Map();   /* 占位 -> data URL（打开时从后端取） */
let assetTokenBySrc = new Map(); /* data URL -> 占位 */
let pendingAssets = new Map();   /* 本次保存要新写盘的图片：占位 -> data URL */
let assetSeq = 0;
/* 块缓存一律放 WeakMap，不能挂到块对象上：公众号文章的 blocks 在内存里就是 item 本体，
   挂了字段就会被 flushItems 一起写进 items.json（整篇展开的 base64 会把画布数据撑到几百 MB）。 */
const blockJsonCache = new WeakMap(); /* block -> { json: 带占位的小 JSON, html: 当时的展开 html } */
const blockSigCache = new WeakMap();  /* block -> { sig, html } */

function resetArticleAssets() {
  articleAssets = new Map();
  assetTokenBySrc = new Map();
  pendingAssets = new Map();
}
/* 读出来的块 html 里是占位，渲染前还原成 data URL */
function expandAssetTokens(html) {
  if (!html || !html.includes(TT_ASSET_PREFIX)) return html;
  return html.replace(/ttasset:\/\/[A-Za-z0-9._-]+/g, (m) => articleAssets.get(m) || m);
}
/* 保存时反向：把 html 里的 data:image 换成占位，新出现的图片记进 pendingAssets */
function smallBlockHtml(html) {
  if (!html || !html.includes("data:image/")) return html;
  return html.replace(/data:image\/[a-z0-9+.-]+;base64,[A-Za-z0-9+/=]+/gi, (url) => {
    let token = assetTokenBySrc.get(url);
    if (token) return token;
    const subtype = (/^data:image\/([a-z0-9+.-]+);/i.exec(url) || [])[1]?.toLowerCase() || "png";
    const ext = TT_ASSET_EXT[subtype] || "png";
    assetSeq += 1;
    token = `${TT_ASSET_PREFIX}new_${Date.now().toString(36)}_${assetSeq}.${ext}`;
    assetTokenBySrc.set(url, token);
    articleAssets.set(token, url);
    pendingAssets.set(token, url);
    return token;
  });
}
/* 整篇 JSON 拼装：没改过的块复用上次序列化好的 JSON 片段（带占位的小 JSON），
   改过的块把内联图片换成占位再序列化，避免每次保存都搬几十 MB 内联 base64 */
function articleJsonText(item = host) {
  const blocks = Array.isArray(item?.blocks) ? item.blocks : [];
  const parts = new Array(blocks.length);
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    const cached = b && typeof b === "object" ? blockJsonCache.get(b) : null;
    if (cached && cached.html === b.html) {
      parts[i] = cached.json;
      continue;
    }
    const rawHtml = b && typeof b.html === "string" ? b.html : "";
    const smallHtml = smallBlockHtml(rawHtml);
    const j = smallHtml === rawHtml
      ? JSON.stringify(b, publicJsonReplacer)
      : JSON.stringify({ ...b, html: smallHtml }, publicJsonReplacer);
    if (b && typeof b === "object") blockJsonCache.set(b, { json: j, html: b.html });
    parts[i] = j;
  }
  const title = JSON.stringify((item?.title || "").trim() || TT.defaultTitle);
  const extendLink = JSON.stringify(String(item?.extendLink || "").trim());
  return `{"version":1,"title":${title},"extendLink":${extendLink},"blocks":[${parts.join(",")}]}`;
}
function schedulePersist() {
  if (!host || mode !== "edit" || !deps.ttArticleSave) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void persistArticle(false), 1200);
}
/* 打字过程中不急着写盘：停手几秒后才把脏块写回并保存，避免输入节奏被打断 */
function scheduleIdlePersist() {
  if (!host || mode !== "edit" || !deps.ttArticleSave) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void persistArticle(false), 4000);
}
/* force=false 时带 stamp 走冲突检测；调用方传 force=true 用于退出时强制落盘 */
async function persistArticle(force = false) {
  /* 防抖写回可能在 close 之后才落回来：先抓住 item 本体，别在 await 后读 host */
  const item = host;
  if (!item || !deps.ttArticleSave) return;
  clearTimeout(saveTimer);
  flushDirtyBlocks(); /* 把打字期间攒下的脏块写回 item.blocks 再序列化 */
  const canvasId = deps.canvasIdOf?.();
  if (!canvasId) return;
  const text = articleJsonText(item);
  const assets = Object.fromEntries(pendingAssets);
  applyArticleCardMeta(item, { title: item.title, blocks: item.blocks || [] });
  try {
    const res = await deps.ttArticleSave(canvasId, item.id, text, assets, articleBody || { format: "utf8", crlf: false, stamp: "" }, force);
    if (!res) return;
    if (res.conflict && !force) {
      /* 文件被外部改过：拿新 stamp 再强写一次，保证画布里的正文是最终版 */
      articleBody = articleBody || {};
      articleBody.stamp = res.stamp;
      const retry = await deps.ttArticleSave(canvasId, item.id, text, assets, articleBody, true);
      if (!retry) return;
      res.size = retry.size;
      res.stamp = retry.stamp;
    }
    pendingAssets.clear();
    if (Number.isFinite(res.size)) item.size = res.size;
    if (res.stamp && articleBody) articleBody.stamp = res.stamp;
    deps.scheduleItemsSave?.();
    deps.refreshTtArticleBlock?.(item);
  } catch (err) {
    console.warn("[tt-article] 写回文件失败", err);
  }
}
/* ---------- 头条结构规范化（旧文章迁移 / 预览 / Word 导出共用） ----------
   头条只保留结构标签与基础行内格式：h1-h3、p、blockquote、ul/ol/li、pre/code、
   strong/em/u/s、br、img。颜色/底色/边框等装饰一律剥掉，旧版元素按语义映射成
   头条支持的等价块，保证编辑、预览、文档导出三处长得一样。 */
function toutiaoInlineHtml(node) {
  if (!node) return "";
  if (node.nodeType === 3) return escHtmlText(node.nodeValue || "");
  if (node.nodeType !== 1) return "";
  const tag = node.tagName.toLowerCase();
  if (tag === "br") return "<br>";
  if (tag === "img") {
    const src = node.getAttribute("src") || node.getAttribute("data-wx-src") || "";
    const ds = node.getAttribute("data-wx-src") || src;
    const alt = node.getAttribute("alt") || "";
    if (!src && !ds) return "";
    const w = /width\s*:\s*([\d.]+%)/i.exec(node.getAttribute("style") || "")?.[1] || "";
    const style = `${w ? `width:${w};` : ""}height:auto;display:block;margin:0 auto;`;
    return `<img src="${escapeAttr(src)}" data-wx-src="${escapeAttr(ds)}" alt="${escapeAttr(alt)}" style="${style}">`;
  }
  if (tag === "script" || tag === "style" || tag === "template") return "";
  const inner = [...node.childNodes].map(toutiaoInlineHtml).join("");
  if (!inner.trim() && tag !== "br") return inner;
  if (tag === "strong" || tag === "b") return `<strong>${inner}</strong>`;
  if (tag === "em" || tag === "i") return `<em>${inner}</em>`;
  if (tag === "u") return `<u>${inner}</u>`;
  if (tag === "s" || tag === "strike" || tag === "del") return `<s>${inner}</s>`;
  if (tag === "code") return `<code>${inner}</code>`;
  return inner;
}
function escHtmlText(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function canonicalImageBlock(b, box) {
  const img = box.querySelector("img");
  if (!img) return null;
  const src = img.getAttribute("data-wx-src") || img.getAttribute("src") || "";
  if (!src) return null;
  const wRaw = parseFloat(img.style.width || "") || 100;
  const width = Math.min(100, Math.max(20, Math.round(wRaw)));
  const ml = (img.style.marginLeft || "").trim().toLowerCase();
  const mr = (img.style.marginRight || "").trim().toLowerCase();
  let align = "center";
  if (ml === "0" || ml === "0px") align = "left";
  else if (mr === "0" || mr === "0px") align = "right";
  else {
    const ta = (img.parentElement?.style?.textAlign || box.style.textAlign || "").trim().toLowerCase();
    if (ta === "left" || ta === "right") align = ta;
  }
  const margin = align === "left" ? "0 auto 0 0" : align === "right" ? "0 0 0 auto" : "0 auto";
  const style = `width:${width}%;height:auto;display:block;margin:${margin};`;
  const pStyle = S.img + (align === "left" ? "text-align:left;" : align === "right" ? "text-align:right;" : "text-align:center;");
  return {
    ...b,
    type: "image",
    pal: DEFAULT_PAL,
    size: DEFAULT_SIZE,
    html: `<p style="${pStyle}"><img src="${escapeAttr(src)}" data-wx-src="${escapeAttr(src)}" alt="${escapeAttr(img.getAttribute("alt") || "")}" style="${style}"></p>`,
  };
}
function canonicalBlock(b) {
  if (!b || typeof b !== "object") return null;
  const type = String(b.type || "p");
  const html = String(b.html || "");
  const box = document.createElement("div");
  box.innerHTML = html;
  const text = String(box.textContent || "").replace(/\u00a0/g, " ").trim();
  const top = box.firstElementChild;
  const topTag = top ? top.tagName.toLowerCase() : "";
  /* 图片块：只认图；非图片块里夹带的装饰性图片不单独拆块 */
  if (type === "image" || type === "img" || (box.querySelector("img") && !text)) {
    return canonicalImageBlock(b, box);
  }
  if (!text && type !== "pre" && type !== "code") return null; /* 分隔线、空装饰块直接丢掉 */
  /* 列表：统一成 ul/ol + li */
  if (type === "ul" || type === "ol" || box.querySelector("ul,ol")) {
    const listEl = box.querySelector("ul,ol");
    if (listEl) {
      const ordered = type === "ol" || (type !== "ul" && listEl.tagName.toLowerCase() === "ol");
      const items = [...listEl.children].filter((li) => li.tagName.toLowerCase() === "li");
      if (items.length) {
        const tag = ordered ? "ol" : "ul";
        return {
          ...b, type: tag, pal: DEFAULT_PAL, size: DEFAULT_SIZE,
          html: `<${tag} style="${S.list}">${items.map((li) => `<li>${toutiaoInlineHtml(li)}</li>`).join("")}</${tag}>`,
        };
      }
    }
  }
  /* 表格：保留行/列结构与 th/td 标签，单元格内只保留文字与行内格式；样式交给统一 CSS 与 Word 导出。
     每行列数按最宽一行补齐，保证编辑/保存/重开后行列数一致 */
  if (type === "table" || box.querySelector("table")) {
    const tbl = box.querySelector("table") || top;
    if (!tbl) return null;
    const grid = [...tbl.querySelectorAll("tr")].map((tr) =>
      [...tr.children]
        .filter((c) => ["td", "th"].includes(c.tagName.toLowerCase()))
        .map((c) => ({ tag: c.tagName.toLowerCase(), inner: toutiaoInlineHtml(c) || "&nbsp;" })))
      .filter((r) => r.length);
    if (!grid.length) return null;
    const cols = grid.reduce((m, r) => Math.max(m, r.length), 0);
    const rows = grid.map((cells) => {
      const out = cells.map((c) => `<${c.tag}>${c.inner}</${c.tag}>`);
      while (out.length < cols) out.push("<td>&nbsp;</td>");
      return `<tr>${out.join("")}</tr>`;
    });
    return { ...b, type: "table", pal: DEFAULT_PAL, size: DEFAULT_SIZE, html: `<table style="${S.table}"><tbody>${rows.join("")}</tbody></table>` };
  }
  /* 代码块：保留换行与空白 */
  if (type === "pre" || type === "code" || topTag === "pre") {
    const raw = String((box.querySelector("pre") || box).textContent || "").replace(/\r/g, "").replace(/\u00a0/g, " ");
    if (!raw.trim()) return null;
    return { ...b, type: "pre", pal: DEFAULT_PAL, size: DEFAULT_SIZE, html: `<pre style="${S.pre}"><code>${escHtmlText(raw)}</code></pre>` };
  }
  /* 标题 / 引用 */
  let target = "p";
  /* 头条只认一种原生标题（加粗、固定字号、左对齐）：旧的大/中/小标题、
     居中标题、编号标题一律归一成 h2 标题块，字号与对齐不入库 */
  const isTitleType = type === "h1" || type === "h2" || type === "h3" || type === "centerHeading" || type === "numTitle";
  if (isTitleType || topTag === "h1" || topTag === "h2" || topTag === "h3") target = "h2";
  else if (type === "quote" || topTag === "blockquote") target = "quote";
  if (target === "quote") {
    const q = box.querySelector("blockquote") || top || box;
    const inner = toutiaoInlineHtml(q) || escHtmlText(text);
    return { ...b, type: "quote", pal: DEFAULT_PAL, size: DEFAULT_SIZE, html: `<blockquote style="${S.quote}">${inner}</blockquote>` };
  }
  let inner = toutiaoInlineHtml(top && ["p", "h1", "h2", "h3", "div", "section"].includes(topTag) ? top : box) || escHtmlText(text);
  if (!inner.trim()) return null;
  if (target === "h2") {
    return { ...b, type: "h2", pal: DEFAULT_PAL, size: DEFAULT_SIZE, html: `<h2 style="${S.h2}">${inner}</h2>` };
  }
  let align = "";
  const origAlign = (top?.style?.textAlign || "").trim().toLowerCase();
  if (["center", "right", "left"].includes(origAlign)) align = origAlign;
  if (type === "gold") align = "center";
  if ((type === "gold" || type === "follow") && !/<(strong|b)\b/i.test(inner)) inner = `<strong>${inner}</strong>`;
  const pInd = /text-indent\s*:\s*2em/i.test(top?.getAttribute?.("style") || "") ? S.pInd : "";
  const pStyle = S.p + pInd + (align ? `text-align:${align};` : "");
  return { ...b, type: "p", pal: DEFAULT_PAL, size: DEFAULT_SIZE, html: `<p style="${pStyle}">${inner}</p>` };
}
function canonicalizeBlocks(blocks) {
  const out = [];
  let changed = false;
  for (const b of Array.isArray(blocks) ? blocks : []) {
    const c = canonicalBlock(b);
    if (!c) { changed = true; continue; }
    if (c.html !== b.html || c.type !== b.type || c.pal !== b.pal || c.size !== b.size) changed = true;
    out.push(c);
  }
  return { blocks: out, changed };
}

/* 打开时读文件：解析 JSON 拿回 title / blocks；空文件或老数据用 defaultTtArticle。
   文件里块 html 是带 wxasset 占位的小 JSON，图片另从 wx-assets/<块id>/ 取回并还原成
   data URL；同时保留一份带占位的小 JSON 片段当保存缓存（未改动的块直接复用）。 */
async function loadArticle(item) {
  const canvasId = deps.canvasIdOf?.();
  resetArticleAssets();
  if (!canvasId || !deps.ttArticleRead || !item.src) {
    return defaultTtArticle();
  }
  try {
    const body = await deps.ttArticleRead(canvasId, item.id);
    articleBody = { format: body.format, crlf: body.crlf, stamp: body.stamp };
    const text = String(body.text || "").trim();
    if (!text) return defaultTtArticle();
    const data = JSON.parse(text);
    const blocks = Array.isArray(data.blocks) ? data.blocks : [];
    /* 清理之前版本把 `_elSig` / `_elSigHtml` 等运行期缓存字段写进文件的脏数据（曾把文件撑大） */
    articleHadPrivateKeys = false;
    for (const b of blocks) {
      if (!b || typeof b !== "object") continue;
      for (const k of Object.keys(b)) {
        if (!k.startsWith("_")) continue;
        delete b[k];
        articleHadPrivateKeys = true;
      }
    }
    let assetMap = {};
    if (deps.ttArticleAssets) {
      try {
        assetMap = (await deps.ttArticleAssets(canvasId, item.id)) || {};
      } catch {
        assetMap = {};
      }
    }
    for (const [token, url] of Object.entries(assetMap)) {
      if (typeof url !== "string" || !url) continue;
      articleAssets.set(token, url);
      if (!assetTokenBySrc.has(url)) assetTokenBySrc.set(url, token);
    }
    for (const b of blocks) {
      if (!b || typeof b !== "object") continue;
      const rawHtml = typeof b.html === "string" ? b.html : "";
      if (rawHtml.includes(TT_ASSET_PREFIX)) b.html = expandAssetTokens(rawHtml);
    }
    /* 旧版带颜色/边框/卡片的块统一迁移成头条支持的纯结构块（保留文字、加粗、图片） */
    const canon = canonicalizeBlocks(blocks);
    if (canon.changed) articleHadPrivateKeys = true;
    return {
      version: data.version || 1,
      title: typeof data.title === "string" && data.title.trim() ? data.title : TT.defaultTitle,
      extendLink: typeof data.extendLink === "string" ? data.extendLink : "",
      blocks: canon.blocks,
    };
  } catch (err) {
    articleBody = null;
    /* 读盘失败（超大 / 文件损坏 / 权限）不能悄悄当成空文章：否则退出时会把空正文写回去覆盖原文件 */
    throw new Error(`读取文章失败：${err?.message || err || "未知错误"}`);
  }
}
let lastRange = null;
/* 输入时只记下「哪一块脏了」，真正序列化 html 推迟到保存 / 切态 / 退出时再做：
   长图文的块 html 里带几百 KB 内联 base64，每敲一个字就 innerHTML 复制一遍会卡 */
const dirtyBlockIds = new Set();
let dirtyFallback = false;
let articleHadPrivateKeys = false; /* 读到的旧文件里混了运行期缓存字段：打开后顺手重写一份干净文件 */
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
  /* 只把新插入的块并进 host.blocks，旧块沿用原对象：
     长图文每次插入都全量序列化 80 个块（几十 MB）会卡住 */
  {
    const prevBlocks = new Map((host.blocks || []).map((x) => [x.id, x]));
    const newById = new Map(blocks.map((x) => [x.id, x]));
    const next = [];
    let ok = true;
    for (const n of [...ui.paper.children]) {
      if (!n.hasAttribute?.("data-wxblock")) continue;
      const id = n.getAttribute("data-wxblock-id") || "";
      const nb = newById.get(id);
      if (nb) { next.push(nb); continue; }
      const old = prevBlocks.get(id);
      if (old) { next.push(old); continue; }
      ok = false; break;
    }
    if (ok) host.blocks = next;
    else syncFromPaper();
  }
  schedulePersist();
  ui.paper.focus();
  /* 插入/粘贴后把选中态移到最后插入的块，让配色工具条跟着新块走。
     否则 selBlockId 还指向插入前选中的旧块（或为 null 但工具条残留旧位置），
     表现为「粘贴后配色工具条还在原来那个元素上」。 */
  if (last?.getAttribute?.("data-wxblock-id")) selectBlock(last.getAttribute("data-wxblock-id"));
}

/* ---------------- 头条兼容过滤：阅读态 / 复制 / 导出共用 ----------------
   头条编辑器接受常见的行内排版（颜色、字号、字重、行高、对齐、缩进、背景色、
   简单边框、圆角、图片），但不认弹性/网格布局、绝对定位、transform、渐变、
   CSS 变量、SVG 图标和正文外链。这里按白名单清洗：
   - 标签：只留常见块级/行内标签，未知标签拆壳保留文字；标题标签降成 <p>；
   - 属性：只留 img 的 src/alt、表格单元格的 colspan/rowspan 与 style；
   - 样式：只留安全属性；display:flex/grid、position、transform、渐变/背景图、
     CSS 变量直接丢弃并记进降级提示；
   - 链接 <a> 降级成纯文本 span 并计数（头条正文不支持外链，提示挪到扩展链接）；
   - SVG 直接移除并记录（替代文字由兼容检查提示）。 */
const TT_DROP_TAGS = new Set([
  "script", "style", "link", "meta", "noscript", "template",
  "iframe", "object", "embed", "video", "audio", "canvas",
  "form", "input", "button", "select", "textarea",
]);
const TT_KEEP_TAGS = new Set([
  "section", "p", "div", "blockquote", "span", "strong", "b", "em", "i", "u", "s", "del",
  "br", "hr", "img", "figure", "figcaption",
  "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "th", "td",
]);
const TT_STYLE_KEYS = new Set([
  "color", "background-color",
  "font-size", "font-weight", "font-style", "text-decoration", "text-decoration-line",
  "line-height", "letter-spacing", "text-align", "text-indent",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border", "border-top", "border-right", "border-bottom", "border-left",
  "border-color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-width", "border-style", "border-radius",
  "width", "max-width", "height", "vertical-align",
  "white-space", "word-break", "overflow-wrap", "display",
]);
function newToutiaoStats() {
  return { degraded: new Set(), links: 0, images: 0 };
}
/* 把一段内联 style 按白名单清洗；不支持的属性丢弃，并把降级原因记进 stats */
function cleanToutiaoStyle(style, stats) {
  const out = [];
  String(style || "").split(";").forEach((part) => {
    const idx = part.indexOf(":");
    if (idx <= 0) return;
    const prop = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (!prop || !val) return;
    /* 头条会统一成自己的字体：不写死 font-family，预览/导出由容器统一系统字体 */
    if (prop === "font-family") return;
    if (prop.startsWith("-webkit") || prop.startsWith("--")) return;
    if (/\bvar\(/i.test(val)) { stats.degraded.add("CSS 变量"); return; }
    if (prop === "background" || prop === "background-image") {
      if (/gradient|url\(/i.test(val)) { stats.degraded.add("渐变 / 背景图"); return; }
      if (prop === "background") out.push(`background-color:${val}`);
      return;
    }
    if (prop === "display") {
      if (/flex|grid/i.test(val)) { stats.degraded.add("弹性 / 网格布局"); return; }
      if (/^inline-block$/i.test(val)) out.push("display:inline-block");
      return;
    }
    if (prop === "position") { stats.degraded.add("绝对定位"); return; }
    if (prop === "transform") { stats.degraded.add("位移变换"); return; }
    if (["animation", "transition", "filter", "clip-path", "z-index", "float", "overflow",
      "overflow-x", "overflow-y", "box-shadow", "text-shadow", "opacity", "cursor",
      "pointer-events", "user-select"].includes(prop)) return;
    if (!TT_STYLE_KEYS.has(prop)) return;
    if (prop.startsWith("border") && /gradient|url\(/i.test(val)) { stats.degraded.add("渐变 / 背景图"); return; }
    out.push(`${prop}:${val}`);
  });
  return out.join(";");
}
function cleanToutiaoAttrs(el, stats) {
  const tag = el.tagName.toLowerCase();
  const fallbackImg = tag === "img" ? (el.getAttribute("src") || el.getAttribute("data-wx-src") || "") : "";
  [...el.attributes].forEach((a) => {
    const n = a.name.toLowerCase();
    if (n === "style") return;
    if (tag === "img" && (n === "src" || n === "alt")) return;
    if ((tag === "td" || tag === "th") && (n === "colspan" || n === "rowspan")) return;
    el.removeAttribute(a.name);
  });
  if (tag === "img") {
    if (!el.getAttribute("src") && fallbackImg) el.setAttribute("src", fallbackImg);
    const src = el.getAttribute("src") || "";
    if (!src || !/^(data:image\/|ttasset:\/\/|https?:\/\/|images\/)/i.test(src)) {
      el.remove();
      stats.degraded.add("图片地址");
      return;
    }
    stats.images += 1;
  }
  const style = el.getAttribute("style");
  if (style != null) {
    const cleaned = cleanToutiaoStyle(style, stats);
    if (cleaned) el.setAttribute("style", cleaned);
    else el.removeAttribute("style");
  }
}
function cleanToutiaoTree(rootEl, stats) {
  const all = [...rootEl.querySelectorAll("*")];
  for (const el of all) {
    /* 这里处理的是脱离 document 的克隆树（预览/导出/检查都是），isConnected 恒为 false；
       只能按是否仍在根节点内判断：被删掉或拆壳掉的祖先会让后面的子节点跟着出局 */
    if (!rootEl.contains(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (tag === "svg") { el.remove(); stats.degraded.add("SVG 图标"); continue; }
    if (TT_DROP_TAGS.has(tag)) { el.remove(); stats.degraded.add("不支持的标签"); continue; }
    if (tag === "a") {
      const href = (el.getAttribute("href") || "").trim();
      const span = document.createElement("span");
      while (el.firstChild) span.appendChild(el.firstChild);
      el.replaceWith(span);
      if (href) stats.links += 1;
      cleanToutiaoAttrs(span, stats);
      continue;
    }
    if (/^h[1-6]$/.test(tag)) {
      const p = document.createElement("p");
      const st = cleanToutiaoStyle(el.getAttribute("style") || "", stats);
      if (st) p.setAttribute("style", st);
      while (el.firstChild) p.appendChild(el.firstChild);
      el.replaceWith(p);
      continue;
    }
    if (!TT_KEEP_TAGS.has(tag)) {
      /* 未知标签拆壳：子节点原地保留并继续走后面的清洗 */
      const frag = document.createDocumentFragment();
      while (el.firstChild) frag.appendChild(el.firstChild);
      el.replaceWith(frag);
      continue;
    }
    const rawStyle = el.getAttribute("style") || "";
    if (/(?:^|;)\s*position\s*:\s*(?:absolute|fixed)/i.test(rawStyle)
      && !el.textContent.trim() && !el.querySelector("img")) {
      el.remove();
      stats.degraded.add("绝对定位");
      continue;
    }
    cleanToutiaoAttrs(el, stats);
  }
}
function cleanToutiaoBlock(el, stats) {
  cleanToutiaoAttrs(el, stats);
  cleanToutiaoTree(el, stats);
  return el;
}
function toutiaoFilter(html) {
  const box = document.createElement("div");
  box.innerHTML = String(html || "");
  cleanToutiaoTree(box, newToutiaoStats());
  return box.innerHTML;
}
/* 阅读态预览：首行文字做顶部标题 + 其余正文 + 底部扩展链接。
   头条后台「文档导入」会把文档第一行文字当成文章标题，正文从第二行开始；
   预览按同样规则渲染，标题不在正文里重复出现。 */
function buildToutiaoPreview() {
  const frag = document.createDocumentFragment();
  /* 空文章：预览留白 */
  const blocks = Array.isArray(host?.blocks) ? host.blocks : [];
  if (!blocks.length) return frag;
  /* 找第一个有文字的块（跳过纯图片块）当标题，避免把图片吞进标题里 */
  let titleIdx = -1;
  let titleText = "";
  for (let i = 0; i < blocks.length; i++) {
    const probe = document.createElement("div");
    probe.innerHTML = String(blocks[i]?.html || "");
    if (probe.querySelector("img")) continue;
    const t = String(probe.textContent || "").replace(/\s+/g, " ").trim();
    if (t) { titleIdx = i; titleText = t; break; }
  }
  if (titleText) {
    const head = document.createElement("div");
    head.className = "tta-preview-head";
    const h = document.createElement("h1");
    h.className = "tta-preview-title";
    h.textContent = titleText;
    head.append(h);
    frag.append(head);
  }
  const body = document.createElement("div");
  body.className = "tta-preview-body";
  /* 正文已经是规范化后的头条结构（h1-h3/p/blockquote/ul/ol/pre/img），
     直接原样渲染，和编辑态、Word 文档三处保持一致 */
  blocks.forEach((b, i) => {
    if (i === titleIdx) return; /* 首行已作标题，正文不重复 */
    const wrap = document.createElement("div");
    wrap.className = "tta-preview-blk";
    wrap.innerHTML = String(b?.html || "");
    body.append(wrap);
  });
  frag.append(body);
  const ext = String(host?.extendLink || "").trim();
  if (ext) {
    const foot = document.createElement("div");
    foot.className = "tta-preview-extend";
    foot.textContent = "扩展链接：" + ext;
    frag.append(foot);
  }
  return frag;
}
function cleanForToutiao() {
  const box = document.createElement("div");
  if (!host || !Array.isArray(host.blocks) || !host.blocks.length) return box;
  const stats = newToutiaoStats();
  const live = mode === "edit"
    ? [...ui.paper.children].filter((n) => n.hasAttribute?.("data-wxblock"))
    : [];
  const roots = live.length ? live : host.blocks.map((b) => nodeOf(b));
  roots.forEach((n) => {
    const c = n.cloneNode(true);
    cleanToutiaoBlock(c, stats);
    box.append(c);
  });
  liftToutiaoInlineStyles(box);
  return box;
}
/* 头条编辑器（ProseMirror 类）把文字颜色/底色当成「行内标记」识别：
   写在块级 p/section 上的 color、background-color 粘贴时会被丢掉（截图里只剩黑字），
   必须下放到包住文字的 span 上。这里沿祖先链收集文字级样式，给每个文本节点包一层
   span；块级样式原样保留，浏览器预览/导出页面显示不受影响。 */
const LIFT_STYLE_PROPS = [
  "color", "background-color", "font-size", "font-weight", "font-style",
  "text-decoration", "text-decoration-line", "letter-spacing",
];
function liftToutiaoInlineStyles(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (!n.nodeValue || !n.nodeValue.trim()) continue;
    /* 已经在行内标签里的纯文字才需要包；直接挂在块级标签上的文字同样要包 */
    nodes.push(n);
  }
  for (const node of nodes) {
    const picked = new Map();
    const chain = [];
    for (let el = node.parentElement; el && el !== root; el = el.parentElement) chain.unshift(el);
    for (const el of chain) {
      const st = el.style;
      if (!st) continue;
      for (const prop of LIFT_STYLE_PROPS) {
        const v = st.getPropertyValue(prop);
        if (v) picked.set(prop, v);
      }
    }
    if (!picked.size) continue;
    const span = document.createElement("span");
    span.setAttribute("style", [...picked].map(([k, v]) => `${k}:${v}`).join(";"));
    node.parentNode.insertBefore(span, node);
    span.appendChild(node);
  }
}
/* 兼容检查清单：标题字数、扩展链接格式、正文外链/降级项、图片与封面提示 */
function computeToutiaoChecks() {
  const out = [];
  const title = String(host?.title || "").trim();
  const len = titleLen(title);
  if (!title) out.push({ level: "warn", text: "还没有填写标题（头条标题独立于正文，请先在编辑态填写）" });
  else if (len > TITLE_MAX) out.push({ level: "warn", text: `标题 ${len} 字，超过头条 ${TITLE_MAX} 字上限，请精简（仍可保存）` });
  else out.push({ level: "ok", text: `标题 ${len}/${TITLE_MAX} 字` });

  const ext = String(host?.extendLink || "").trim();
  if (ext && !/^https?:\/\/\S+$/i.test(ext)) out.push({ level: "warn", text: "扩展链接不是有效的 http(s) 地址" });
  else if (ext) out.push({ level: "ok", text: "已填写扩展链接（导出时写入发布信息.txt）" });

  const blocks = Array.isArray(host?.blocks) ? host.blocks : [];
  if (!blocks.length) {
    out.push({ level: "warn", text: "正文还是空的" });
    return out;
  }
  const stats = newToutiaoStats();
  blocks.forEach((b) => {
    const node = nodeOf(b);
    cleanToutiaoBlock(node, stats);
  });
  if (stats.links > 0) {
    out.push({ level: "warn", text: `正文里有 ${stats.links} 个链接，头条不支持正文外链，已降级成纯文字；请挪到「扩展链接」` });
  }
  if (stats.degraded.size) {
    out.push({ level: "warn", text: `以下排版头条不支持，预览与导出时已降级：${[...stats.degraded].join("、")}` });
  }
  if (stats.images === 0) {
    out.push({ level: "warn", text: "正文里还没有图片，导出不会生成封面（封面按 16:9 居中裁切，建议原图 ≥ 660×370）" });
  } else {
    out.push({ level: "ok", text: `正文含 ${stats.images} 张图片；导出会用前 ${Math.min(stats.images, 3)} 张图自动裁 16:9 封面（建议 ≥ 660×370）` });
  }
  const chars = Array.from(blocks.map((b) => stripTags(b.html || "")).join("").replace(/\s+/g, "")).length;
  out.push({ level: "ok", text: `正文 ${blocks.length} 个块 · 约 ${chars} 字` });
  if (!out.some((x) => x.level === "warn")) out.unshift({ level: "ok", text: "头条兼容检查通过" });
  return out;
}
/* 粘贴进来的富文本 HTML 拆成正文块（老逻辑保留给粘贴用：每个顶层元素一块 text）。
   公众号链接导入走下面的 domToBlocks，会按语义拆块并识别类型。 */
function htmlToBlocks(html) {
  const box = document.createElement("div");
  box.innerHTML = String(html || "");
  const out = [];
  [...box.children].forEach((el) => {
    const tag = el.tagName?.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "meta") return;
    const keepOuter = ["img", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "table"].includes(tag);
    const inner = (keepOuter ? el.outerHTML : el.innerHTML).trim();
    if (!inner || /^<br\s*\/?>$/i.test(inner)) return;
    const keep = el.getAttribute("style") || "";
    const wrap = document.createElement("div");
    wrap.innerHTML = inner;
    wrap.querySelectorAll("*").forEach((n) => {
      [...n.attributes].forEach((a) => {
        const k = a.name.toLowerCase();
        if (k === "class" || k === "contenteditable" || (k.startsWith("data-") && k !== "data-wx-src")) n.removeAttribute(a.name);
      });
    });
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
  const reading = m === "read";
  /* 先 flush 再改 mode：flushDirtyBlocks 只在 edit 态生效，若先把 mode 改成 read，
     编辑态里刚做的改动（尤其是全选删空正文）就同步不进去，切预览还会按旧 blocks 渲染。 */
  if (reading && mode === "edit") flushDirtyBlocks();
  mode = m;
  if (reading) {
    schedulePersist();
    /* 不序列化 innerHTML：先从编辑态节点克隆出预览，再把编辑态节点原样收进 DocumentFragment */
    const preview = buildToutiaoPreview();
    const frag = document.createDocumentFragment();
    for (const n of [...ui.paper.childNodes]) frag.append(n);
    editorBackupFrag = frag;
    editorHtmlBackup = null;
    ui.paper.replaceChildren(preview);
  } else {
    /* 绝不 syncFromPaper()：过滤版已剥掉 data-wxblock，同步会把 blocks 污染成裸 text */
    if (editorBackupFrag) {
      ui.paper.replaceChildren(editorBackupFrag);
      editorBackupFrag = null;
    } else if (editorHtmlBackup !== null) {
      ui.paper.innerHTML = editorHtmlBackup;
      editorHtmlBackup = null;
    } else renderPaper();
  }
  root.classList.toggle("is-reading", reading);
  if (reading) {
    clearBlockSelection(); closeEditorOverlays(); hideElPreview();
  } else {
    paintVisible(); /* 阅读态隐藏选区后重新显示，补铺当前视口里的元素行 */
  }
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
function isTitleBlock(b, node = null) {
  if (b && ["h1", "h2", "h3", "centerHeading", "numTitle"].includes(b.type)) return true;
  const wrap = node || ui.paper.querySelector(`[data-wxblock-id="${selBlockId}"]`);
  return !!wrap?.querySelector?.("h1,h2,h3");
}
function applyTextAlign(align) {
  const b = host?.blocks?.find((x) => x.id === selBlockId);
  /* 头条标题固定左对齐：对齐对标题无效，直接拒绝（工具条也不会显示对齐按钮） */
  if (isTitleBlock(b)) return false;
  const target = selectedTextTarget();
  const a = String(align || "").trim().toLowerCase();
  if (!target || !["left", "center", "right"].includes(a)) return false;
  target.style.textAlign = a;
  if (selBlockId) dirtyBlockIds.add(selBlockId);
  flushDirtyBlocks();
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
  if (selBlockId) dirtyBlockIds.add(selBlockId);
  flushDirtyBlocks();
  schedulePersist();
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
  if (selBlockId) dirtyBlockIds.add(selBlockId);
  flushDirtyBlocks();
  schedulePersist();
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
/* ---------- 表格：行列数查看与增删行列（格式条按钮） ---------- */
function selectedTable() {
  if (!selBlockId) return null;
  const node = ui.paper.querySelector(`[data-wxblock-id="${selBlockId}"]`);
  return node?.querySelector("table") || null;
}
function tableDim(tbl) {
  const rows = [...tbl.querySelectorAll("tr")];
  const cols = rows.reduce((m, tr) => Math.max(m, [...tr.children].filter((c) => ["td", "th"].includes(c.tagName.toLowerCase())).length), 0);
  return { rows: rows.length, cols };
}
/* 当前光标/选区落在表格里的哪个单元格：{ row, col, cell }，找不到返回 null */
function tableFocusCell(tbl) {
  const sel = window.getSelection();
  let node = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
  if ((!node || !tbl.contains(node)) && lastRange) node = lastRange.startContainer;
  const el = node && node.nodeType === 1 ? node : node?.parentElement;
  const cell = el?.closest?.("td,th");
  if (!cell || !tbl.contains(cell)) return null;
  const rows = [...tbl.querySelectorAll("tr")];
  const ri = rows.indexOf(cell.parentElement);
  const cells = ri >= 0 ? [...rows[ri].children].filter((c) => ["td", "th"].includes(c.tagName.toLowerCase())) : [];
  const ci = cells.indexOf(cell);
  return ri >= 0 && ci >= 0 ? { row: ri, col: ci, cell } : null;
}
function makeTableCell(tag) {
  const c = document.createElement(tag === "th" ? "th" : "td");
  c.innerHTML = "&nbsp;";
  return c;
}
/* 表格增删：add-row / del-row / add-col / del-col。删行删列以光标所在行/列为准，没定位到就删最后一行/列 */
function tableOp(op) {
  if (mode !== "edit" || !selBlockId) return false;
  const tbl = selectedTable();
  if (!tbl) return false;
  const rows = [...tbl.querySelectorAll("tr")];
  if (!rows.length) return false;
  const dim = tableDim(tbl);
  const foc = tableFocusCell(tbl);
  const tagOf = (c) => c.tagName.toLowerCase();
  const cellsOf = (tr) => [...tr.children].filter((c) => ["td", "th"].includes(tagOf(c)));
  if (op === "add-row") {
    const tr = document.createElement("tr");
    for (let i = 0; i < Math.max(1, dim.cols); i += 1) tr.append(makeTableCell("td"));
    const ref = rows[foc ? foc.row + 1 : rows.length] || null;
    if (ref && ref.parentElement) ref.parentElement.insertBefore(tr, ref);
    else (rows[rows.length - 1].parentElement || tbl).appendChild(tr);
  } else if (op === "del-row") {
    if (dim.rows <= 1) { toast("表格至少要保留 1 行"); return false; }
    const ri = foc ? foc.row : rows.length - 1;
    rows[ri]?.remove();
  } else if (op === "add-col") {
    rows.forEach((tr) => {
      const cells = cellsOf(tr);
      /* 新列的单元格标签跟着本行最后一个：表头行继续 th，内容行用 td */
      const tag = cells.length ? tagOf(cells[cells.length - 1]) : "td";
      const ref = cells[foc ? Math.min(foc.col + 1, cells.length) : cells.length] || null;
      const nc = makeTableCell(tag);
      if (ref) tr.insertBefore(nc, ref);
      else tr.appendChild(nc);
    });
  } else if (op === "del-col") {
    if (dim.cols <= 1) { toast("表格至少要保留 1 列"); return false; }
    const ci = foc ? foc.col : dim.cols - 1;
    rows.forEach((tr) => { cellsOf(tr)[ci]?.remove(); });
  } else {
    return false;
  }
  dirtyBlockIds.add(selBlockId);
  flushDirtyBlocks();
  schedulePersist();
  renderFmtControls();
  selectBlock(selBlockId);
  return true;
}
function renderFmtControls() {
  const b = host?.blocks?.find((x) => x.id === selBlockId);
  /* 已经在元素列表里的块不显示「收藏为元素」 */
  if (ui.saveElBtn) {
    const hide = !b || blockInElementList(b);
    ui.saveElBtn.style.display = hide ? "none" : "inline-flex";
  }
  const img = selectedImg();
  if (img) {
    /* 图片块：只显示尺寸/对齐，隐藏配色/字号（对图片无意义） */
    ui.fmtTextCtl.style.display = "none";
    ui.fmtImgCtl.style.display = "inline-flex";
    if (ui.fmtTableCtl) ui.fmtTableCtl.style.display = "none";
    ui.fmt.classList.remove("rule-mode");
    const pct = Math.min(100, Math.max(20, Math.round(parseFloat(img.style.width) || 100)));
    ui.fmtImgSize.value = String(pct);
    const align = imgAlignOf(img);
    ui.fmtImgAligns.innerHTML = imgAlignHtml(["left", "center", "right"].includes(align) ? align : "center");
    return;
  }
  const tbl = selectedTable();
  if (tbl) {
    /* 表格块：显示行列数与增删行/列按钮，其余控件隐藏 */
    ui.fmtTextCtl.style.display = "none";
    ui.fmtImgCtl.style.display = "none";
    if (ui.fmtTableCtl) ui.fmtTableCtl.style.display = "inline-flex";
    ui.fmt.classList.remove("rule-mode");
    const dim = tableDim(tbl);
    if (ui.fmtTblSize) ui.fmtTblSize.textContent = `${dim.rows} 行 × ${dim.cols} 列`;
    return;
  }
  /* 文字块：只留对齐控件（配色/字号头条不认，已去掉），隐藏图片/表格控件 */
  ui.fmtImgCtl.style.display = "none";
  if (ui.fmtTableCtl) ui.fmtTableCtl.style.display = "none";
  /* 分隔线没有文字，字号对它无意义：整组（标签+按钮+尾部分隔）隐藏 */
  ui.fmt.classList.toggle("rule-mode", b?.type === "rule");
  const node = ui.paper.querySelector(`[data-wxblock-id="${selBlockId}"]`);
  /* 头条标题样式固定（加粗、固定字号、左对齐）：选中标题时不给对齐控件，给了也无效 */
  const isTitle = isTitleBlock(b, node);
  ui.fmtTextCtl.style.display = isTitle ? "none" : "inline-flex";
  if (!isTitle) ui.fmtTextAligns.innerHTML = textAlignHtml(textAlignOf(node));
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
    const nid = node.getAttribute("data-wxblock-id");
    const bb = host.blocks.find((x) => x.id === nid);
    if (bb) { bb.pal = palSpec; bb.size = sizeId; }
    dirtyBlockIds.add(nid);
  });
  flushDirtyBlocks();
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
    ? buildGradient(gradSpec.angle, gradSpec.from, gradSpec.to, gradSpec.l, gradSpec.r)
    : cur.startsWith("custom:") ? "#" + cur.slice(7) : paletteOf(cur).accent;
  const startSpec = cur; // 取消时还原
  const apply = (color) => {
    const b = host?.blocks?.find((x) => x.id === selBlockId);
    const size = b?.size || DEFAULT_SIZE;
    if (!color) { restyleSelected(startSpec, size); return; }
    const g = parseGradient(color);
    const spec = g
      ? `grad:${Math.round(g.angle)}:${g.from.replace("#", "")}:${g.to.replace("#", "")}:${g.l}:${g.r}`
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
    allowGradient: false,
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
  const groups = elementGroups();
  for (let gi = 0; gi < groups.length; gi++) {
    const ei = groups[gi].items.findIndex((it) => it.name === name);
    if (ei >= 0) return { gi, ei, el: groups[gi].items[ei], group: groups[gi] };
  }
  return null;
}
function allElements() {
  const out = [];
  elementGroups().forEach((g, gi) => g.items.forEach((el, ei) => out.push({ gi, ei, el, group: g.group, icon: g.icon })));
  return out;
}
/* 元素悬停预览：鼠标停在左侧元素卡片上，右侧浮出这块元素渲染后的样子 */
let elPreviewTimer = 0;
let elPreviewCard = null;
const EL_PREVIEW_MAX_HTML = 20000000; /* 极端超大元素（>20M 字符）不做预览，避免悬停解析卡顿 */
function hideElPreview() {
  clearTimeout(elPreviewTimer);
  elPreviewTimer = 0;
  elPreviewCard = null;
  if (ui?.elPreview) ui.elPreview.hidden = true;
}
function scheduleHideElPreview() {
  clearTimeout(elPreviewTimer);
  elPreviewTimer = setTimeout(hideElPreview, 140);
}
function showElPreview(card) {
  if (!card || !ui?.elPreview) return;
  clearTimeout(elPreviewTimer);
  /* 同一张卡片已经处理过（显示中或已判定不预览）：pointermove 很密，别反复 build */
  if (elPreviewCard === card) return;
  const el = card._el;
  if (!el || typeof el.build !== "function" || el.pick || el.local) { hideElPreview(); return; }
  let blocks = [];
  try { blocks = el.build() || []; } catch { hideElPreview(); return; }
  if (!blocks.length) { hideElPreview(); return; }
  const html = blocks.map((b) => String(b?.html || "")).join("");
  elPreviewCard = card;
  if (!html.trim() || html.length > EL_PREVIEW_MAX_HTML) { ui.elPreview.hidden = true; return; }
  ui.elPreviewName.textContent = el.name || "元素预览";
  ui.elPreviewPaper.innerHTML = html;
  ui.elPreviewPaper.scrollTop = 0;
  ui.elPreview.hidden = false;
  /* 贴着卡片右侧浮出；右侧放不下（或选区翻到右边）就放左侧，上下夹在窗口内 */
  const r = card.getBoundingClientRect();
  const pw = ui.elPreview.offsetWidth || 677;
  const ph = ui.elPreview.offsetHeight || 320;
  let left = r.right + 12;
  if (left + pw > window.innerWidth - 8) left = r.left - pw - 12;
  if (left < 8) left = 8;
  let top = r.top - 6;
  if (top + ph > window.innerHeight - 8) top = window.innerHeight - ph - 8;
  if (top < 8) top = 8;
  ui.elPreview.style.left = `${Math.round(left)}px`;
  ui.elPreview.style.top = `${Math.round(top)}px`;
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
    (noFav ? "" : `<button type="button" class="wxa-el-fav ${on ? "is-on" : ""}" data-act="pal-fav" data-wxname="${escapeAttr(el.name)}" title="${on ? "取消收藏" : "收藏"}">${on ? "★" : "☆"}</button>`) +
    (el.customId ? `<button type="button" class="wxa-el-edit" data-act="pal-edit-el" data-cid="${escapeAttr(el.customId)}" title="修改名称和分类">✎</button>` : "") +
    (el.customId ? `<button type="button" class="wxa-el-del" data-act="pal-del-el" data-cid="${escapeAttr(el.customId)}" title="从「我的元素」删除">×</button>` : "");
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
    String(r.el.category || "").toLowerCase().includes(q) ||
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
  elementGroups().forEach((g) => tabs.push({ f: "g:" + g.group, label: g.group }));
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
    /* 我的模板（清单来自数据根 tt-templates/，见 ensureTemplatesReady） */
    const tpls = templateCache;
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
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          void deleteTemplateById(t.id)
            .then(() => toast("模板已删除"))
            .catch((err) => toast(`删除模板失败：${err?.message || err || "未知错误"}`));
        });
        it.append(del);
        it.addEventListener("click", () => {
          void applyTemplateById(t.id)
            .then((r) => toast(`已套用模板「${r.name}」，可继续编辑`))
            .catch((err) => toast(`套用模板失败：${err?.message || err || "未知错误"}`));
        });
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
  hideElPreview();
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
function stopPickThumbObserver() {
  if (pickThumbObserver) {
    pickThumbObserver.disconnect();
    pickThumbObserver = null;
  }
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
        console.warn("[tt-article] 缩略图生成失败", err);
      }
    }
    next();
  };
  next();
}
function renderPanelResults() {
  const list = filteredPanels();
  const seq = ++pickRenderSeq;
  stopPickThumbObserver();
  pickThumbQ = []; /* 作废上一轮排队中的缩略图任务 */
  if (pickIndex >= list.length) pickIndex = Math.max(0, list.length - 1);
  ui.picklist.innerHTML = "";
  if (!list.length) {
    ui.picklist.innerHTML = `<div class="wxa-pick-empty">没有匹配的面板。<br>换个关键词，或确认画布里有图片 / 图表。</div>`;
    return;
  }
  /* 图片很多时不要一上来就把所有卡片的缩略图全排队：每张都要读原图、解码、重压，
     屏外的也做既拖慢首屏又把内存撑大。先记下任务，滚进可视区再入队。 */
  const pendingThumbs = [];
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
    pendingThumbs.push({ seq, thumbEl: thumb, item: p.item, label: p.label });
  });
  if ("IntersectionObserver" in window && ui.picklist) {
    pickThumbObserver = new IntersectionObserver(
      (entries) => {
        if (seq !== pickRenderSeq) return;
        let queued = false;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          pickThumbObserver?.unobserve(entry.target);
          const job = entry.target._pickThumbJob;
          if (!job) continue;
          entry.target._pickThumbJob = null;
          pickThumbQ.push(job);
          queued = true;
        }
        if (queued) drainPickThumbs();
      },
      { root: ui.picklist, rootMargin: "160px 0px" },
    );
    for (const job of pendingThumbs) {
      job.thumbEl._pickThumbJob = job;
      pickThumbObserver.observe(job.thumbEl);
    }
  } else {
    pickThumbQ = pendingThumbs;
    drainPickThumbs();
  }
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
function escHtml(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

/* ---------------- 导入解析辅助：样式判定 / 降级 / 语义分块 ---------------- */
const IMPORT_WRAPPER_TAGS = new Set(["section", "div", "article", "main", "header", "footer", "aside", "figure", "center"]);
const IMPORT_SKIP_TAGS = new Set(["script", "style", "meta", "link", "noscript", "title", "template"]);
const IMPORT_MEDIA_TAGS = new Map([
  ["video", "视频"], ["audio", "音频"], ["iframe", "嵌入内容"], ["embed", "嵌入内容"], ["object", "嵌入内容"],
  ["mpvideo", "视频"], ["mpvoice", "音频"], ["mp-miniprogram", "小程序"], ["mp-common-videosnap", "视频号"],
  ["mp-common-profile", "公众号名片"], ["mp-common-product", "商品卡"], ["mp-common-mpproduct", "商品卡"],
  ["mp-common-mpaudio", "音频"], ["mp-common-mpvideo", "视频"], ["mpprofile", "公众号名片"],
]);

function styleLook(el) {
  const s = el?.style || {};
  const bg = String(s.backgroundColor || "").trim();
  const bgImage = Boolean(s.backgroundImage && s.backgroundImage !== "none");
  /* 近白色（如 rgb(252,254,255)）看着就是页面底色，不能当成「装饰卡片」，
     否则公众号文章外层那个通体淡白的 section 会把整篇吞成一个块 */
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(bg);
  const nearWhite = Boolean(rgb) && (rgb[4] !== undefined && Number(rgb[4]) === 0
    || (Number(rgb[1]) >= 246 && Number(rgb[2]) >= 246 && Number(rgb[3]) >= 246));
  const isTransparent = nearWhite || /^(transparent|white|rgba?\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)|rgba?\(\s*255\s*,\s*255\s*,\s*255(?:\s*,\s*1(?:\.0+)?)?\s*\)|#fff(?:fff)?)$/i.test(bg);
  const hasBg = Boolean(bg && !isTransparent) || bgImage;
  const borderLeft = (s.borderLeftWidth && parseFloat(s.borderLeftWidth) > 0) || Boolean(s.borderLeft && s.borderLeft !== "none");
  const border = (s.borderWidth && parseFloat(s.borderWidth) > 0) || Boolean(s.border && s.border !== "none") || Boolean(s.borderTopWidth && parseFloat(s.borderTopWidth) > 0);
  const radius = parseFloat(s.borderRadius) || 0;
  const pad = parseFloat(s.paddingTop || s.padding) || 0;
  const fontSize = parseFloat(s.fontSize) || 0;
  const weight = String(s.fontWeight || "");
  const bold = weight === "bold" || Number(weight) >= 600;
  const align = String(s.textAlign || "").toLowerCase();
  const display = String(s.display || "").toLowerCase();
  const pos = String(s.position || "").toLowerCase();
  const shadow = Boolean(s.boxShadow && s.boxShadow !== "none");
  return { hasBg, bgImage, borderLeft, border, radius, pad, fontSize, bold, align, display, pos, shadow };
}
function isDecoratedLook(look) {
  return look.hasBg || look.borderLeft || look.border || look.radius >= 6 || look.shadow ||
    look.display === "flex" || look.display === "inline-flex" || look.display === "grid" ||
    look.pos === "absolute" || look.pos === "fixed";
}
/* 行内/装饰性标签：拆块时不算「文字段落」 */
const INLINE_TEXT_TAGS = new Set([
  "span", "strong", "b", "em", "i", "u", "s", "del", "sub", "sup", "a", "font", "small", "mark",
  "code", "br", "img", "svg", "label", "abbr", "time", "wbr",
]);
/* 数一个容器里「独立文字段落」的数量与总字数：区分「一张卡片 / 一个装饰条」
   和「包着整篇正文的排版外壳」。纯图片、纯装饰子树不计。 */
function textUnitStats(root) {
  let count = 0;
  let chars = 0;
  const add = (txt) => {
    const t = String(txt || "").replace(/\s+/g, " ").trim();
    if (t) { count += 1; chars += t.length; }
  };
  const visit = (el) => {
    const kids = [...el.children].filter((c) => !IMPORT_SKIP_TAGS.has(c.tagName.toLowerCase()));
    const blockKids = kids.filter((c) => !INLINE_TEXT_TAGS.has(c.tagName.toLowerCase()));
    if (!blockKids.length) { add(el.textContent); return; }
    for (const c of blockKids) visit(c);
  };
  for (const n of root.childNodes) {
    if (n.nodeType === 3) { add(n.textContent); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName.toLowerCase();
    if (IMPORT_SKIP_TAGS.has(tag)) continue;
    if (INLINE_TEXT_TAGS.has(tag)) { add(n.textContent); continue; }
    visit(n);
  }
  return { count, chars };
}
/* 带背景/边框/flex/grid 的容器，如果里面其实是多段正文（≥2 段且有点字数），
   就当成排版外壳拆开继承样式，而不是整块塞成一个卡片——否则点哪都选中整篇。
   单段卡片、标题条、纯图装饰仍保留成一块。 */
function isLayoutShell(node) {
  const { count, chars } = textUnitStats(node);
  return count >= 2 && chars >= 40;
}
function inheritStyleOf(el) {
  const s = el?.style || {};
  const out = [];
  for (const prop of ["color", "fontSize", "fontFamily", "fontWeight", "lineHeight", "letterSpacing", "textAlign"]) {
    const v = s[prop];
    if (v) out.push(`${prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())}:${v}`);
  }
  return out.join(";");
}
function mergeInherited(a, b) {
  return [a, b].filter(Boolean).join(";");
}
function withInherited(html, inherited) {
  if (!inherited) return html;
  const box = document.createElement("div");
  box.innerHTML = html;
  const root = box.firstElementChild;
  if (!root) return html;
  root.style.cssText = `${inherited};${root.getAttribute("style") || ""}`;
  return root.outerHTML;
}

/* svg 转成 data URL 图片：公众号会过滤 <svg> 标签，转成 <img> 才可能保留下来 */
function svgToDataUrl(svg) {
  try {
    const clone = svg.cloneNode(true);
    clone.querySelectorAll("script,foreignObject").forEach((n) => n.remove());
    if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    let w = parseFloat(clone.getAttribute("width")) || 0;
    let h = parseFloat(clone.getAttribute("height")) || 0;
    const vb = (clone.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    if ((!w || !h) && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
      w = w || vb[2];
      h = h || vb[3];
      if (!clone.getAttribute("width")) clone.setAttribute("width", String(w));
      if (!clone.getAttribute("height")) clone.setAttribute("height", String(h));
    }
    if (!w || !h) { w = 120; h = 32; }
    if (w > 1200 || h > 1200) { const r = Math.min(1200 / w, 1200 / h); w *= r; h *= r; }
    const xml = new XMLSerializer().serializeToString(clone);
    const bytes = new TextEncoder().encode(xml);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return { url: `data:image/svg+xml;base64,${btoa(bin)}`, width: Math.round(w), height: Math.round(h) };
  } catch { return null; }
}

/* 视频 / 音频 / 视频号 / 小程序 / 名片 / 商品卡等平台组件：降级成「封面+标题+原链接」占位卡 */
function degradeMediaNode(node, label) {
  const img = node.querySelector?.("img") || null;
  const cover = node.getAttribute("data-cover") || node.getAttribute("data-cover-url") || img?.getAttribute("data-src") || img?.getAttribute("src") || "";
  const title = (node.getAttribute("data-title") || node.getAttribute("data-nickname") || node.getAttribute("aria-label") || node.textContent || "")
    .replace(/\s+/g, " ").trim().slice(0, 80);
  const dataSrc = node.getAttribute("data-src") || "";
  const link = node.getAttribute("data-url") || node.getAttribute("data-link") ||
    (/^https?:\/\//i.test(dataSrc) ? dataSrc : "") || node.querySelector?.("a[href]")?.getAttribute("href") || "";
  const box = document.createElement("section");
  box.setAttribute("data-wx-degrade", label);
  box.setAttribute("style", S.media);
  const parts = [];
  if (cover && /^https?:\/\//i.test(cover)) {
    parts.push(`<img src="${escHtml(cover)}" alt="${escHtml(label)}" style="width:100%;max-width:100%;height:auto;display:block;border-radius:6px;margin:0 0 8px;">`);
  }
  parts.push(`<p style="margin:0 0 4px;font-size:13px;font-weight:700;color:#9c3b1f;">【${escHtml(label)}】${escHtml(title || "（无标题）")}</p>`);
  parts.push(`<p style="margin:0;font-size:12px;color:#8a7f70;line-height:1.6;">原公众号里的${escHtml(label)}组件无法直接编辑，已保留为占位卡${link ? `；<a href="${escHtml(link)}" style="color:#2f5597;word-break:break-all;">查看原内容</a>` : ""}。</p>`);
  box.innerHTML = parts.join("");
  node.replaceWith(box);
  return box;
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
  if (!content) return { title, box: null, images: [], degraded: [] };
  const box = document.createElement("div");
  box.innerHTML = content.innerHTML;
  box.querySelectorAll("script,style,noscript,meta,link,template,form,input,button,select,textarea").forEach((n) => n.remove());
  box.querySelectorAll("[hidden]").forEach((n) => n.remove());
  /* 隐藏装饰层：display:none / visibility:hidden / opacity:0 直接摘掉 */
  for (const el of [...box.querySelectorAll("*")]) {
    if (!box.contains(el)) continue;
    const st = el.style;
    if (st && (st.display === "none" || st.visibility === "hidden" || st.opacity === "0")) el.remove();
  }
  /* 平台媒体组件 → 占位卡（必须在属性清洗前做，才能读到 data-*） */
  const degraded = [];
  for (const el of [...box.querySelectorAll("*")]) {
    if (!box.contains(el)) continue;
    const tag = el.tagName.toLowerCase();
    const label = IMPORT_MEDIA_TAGS.get(tag) ||
      (tag.startsWith("mp-") || el.hasAttribute("data-pluginname") ? "平台组件" : "");
    if (!label) continue;
    degradeMediaNode(el, label);
    degraded.push(label);
  }
  /* svg → data URL 图片；转不了就留文字占位 */
  for (const svg of [...box.querySelectorAll("svg")]) {
    if (!box.contains(svg)) continue;
    const got = svgToDataUrl(svg);
    if (got) {
      const img = document.createElement("img");
      img.setAttribute("src", got.url);
      img.setAttribute("alt", "图标");
      img.setAttribute("data-wx-svg", "1");
      img.setAttribute("style", `width:${Math.min(got.width, 600)}px;max-width:100%;height:auto;display:inline-block;vertical-align:middle;`);
      svg.replaceWith(img);
    } else {
      const span = document.createElement("span");
      span.textContent = "【图标】";
      svg.replaceWith(span);
    }
  }
  /* 收集图片地址（含 data-original 等懒加载属性）与背景图 url，统一转 data URL */
  const images = [];
  for (const img of box.querySelectorAll("img")) {
    const url = img.getAttribute("data-src") || img.getAttribute("data-original") || img.getAttribute("src") || "";
    if (!url) continue;
    if (!/^data:/i.test(url)) {
      images.push({ kind: "img", el: img, url });
      if (/^https?:\/\//i.test(url)) img.setAttribute("src", url); /* 抓取失败时还有远程地址可显示 */
    }
  }
  const seenBg = new Set();
  for (const el of box.querySelectorAll("[style]")) {
    const st = el.getAttribute("style") || "";
    const re = /url\(\s*(['"]?)(https?:\/\/[^'")]+)\1\s*\)/gi;
    let m;
    while ((m = re.exec(st))) {
      if (seenBg.has(el)) break;
      seenBg.add(el);
      images.push({ kind: "bg", el, url: m[2] });
    }
  }
  /* 属性清洗：保留排版/链接/图片锚点，剥掉 class、微信私有 data-* 和事件 */
  const keepAttrs = new Set([
    "style", "href", "src", "alt", "title", "width", "height", "colspan", "rowspan",
    "data-wx-src", "data-wx-degrade", "data-wx-svg", "data-wx-bg",
  ]);
  box.querySelectorAll("*").forEach((el) => {
    [...el.attributes].forEach((a) => {
      if (!keepAttrs.has(a.name.toLowerCase())) el.removeAttribute(a.name);
    });
  });
  return { title, box, images, degraded };
}

function blockSafe(html, type) {
  const h = String(html || "").toLowerCase();
  if (type === "media" || h.includes("data-wx-degrade")) return "warn";
  if (h.includes("data-wx-svg") || h.includes("data-wx-bg")) return "warn";
  if (/display\s*:\s*(inline-)?(flex|grid)/.test(h) || /position\s*:\s*(absolute|fixed)/.test(h) ||
      /transform\s*:/.test(h) || /(linear|radial)-gradient/.test(h) || /background-image\s*:/.test(h) ||
      /clip-path\s*:/.test(h) || /float\s*:/.test(h)) return "warn";
  return "ok";
}
function makeImportedBlock(type, html, extra = {}) {
  const safe = extra.safe || blockSafe(html, type);
  return block(type, extra.source || "", html, safe, extra.note || "");
}

function contentImages(el) {
  const imgs = [...el.querySelectorAll("img")];
  if (!imgs.length) return [];
  const clone = el.cloneNode(true);
  clone.querySelectorAll("img,br").forEach((n) => n.remove());
  if ((clone.textContent || "").trim()) return [];
  return imgs;
}
/* 图片被拆成独立块时，把祖先容器上的宽度约束（如 25%、40px）折算成图片自身宽度，
   否则公众号里的小装饰图（星形、圆环等 15%~25% 宽）会被撑成整屏大图 */
function imageWidthHint(img) {
  let pct = 1;
  let px = 0;
  for (let el = img.parentElement; el && el.tagName; el = el.parentElement) {
    const tag = el.tagName.toLowerCase();
    if (tag === "body" || tag === "html") break;
    const w = String(el.style?.width || "").trim();
    const m = /^([\d.]+)%$/.exec(w);
    if (m) {
      pct *= Number(m[1]) / 100;
    } else if (/^[\d.]+px$/i.test(w)) {
      const v = parseFloat(w);
      if (v > 0 && v <= 200) { px = Math.max(px, v); break; }
    }
    if (pct <= 0.05) break;
  }
  if (px) return { px: Math.round(px) };
  const p = Math.round(pct * 100);
  return p > 0 && p < 100 ? { pct: p } : null;
}
function makeImageBlock(img, parentStyle = "") {
  const clone = img.cloneNode(true);
  if (!clone.getAttribute("data-wx-src") && clone.getAttribute("src")) clone.setAttribute("data-wx-src", clone.getAttribute("src"));
  const st = clone.getAttribute("style") || "";
  if (!/max-width/i.test(st) && !/width\s*:/i.test(st)) {
    clone.setAttribute("style", `${st ? st.replace(/;?\s*$/, ";") : ""}max-width:100%;height:auto;`);
  }
  const hint = imageWidthHint(img);
  if (hint?.px) clone.style.width = `${hint.px}px`;
  else if (hint?.pct) clone.style.width = `${hint.pct}%`;
  const align = /text-align\s*:\s*(left|right)/i.exec(parentStyle)?.[1] || "center";
  return `<p style="${S.img}${align !== "center" ? `text-align:${align};` : ""}">${clone.outerHTML}</p>`;
}
function makeListHtml(el) {
  if (el.getAttribute("style")) return el.outerHTML;
  const clone = el.cloneNode(true);
  clone.setAttribute("style", S.list);
  return clone.outerHTML;
}
function makeCodeHtml(el) {
  if (el.getAttribute("style")) return el.outerHTML;
  const clone = el.cloneNode(true);
  clone.setAttribute("style", S.code);
  return clone.outerHTML;
}
function classifyTextType(el, look) {
  const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
  const fs = look.fontSize;
  if (look.align === "center" && (fs >= 24 || (!fs && look.bold && txt.length <= 30))) return "h1";
  if (fs >= 26) return "h1";
  if (look.borderLeft && (fs >= 18 || look.bold)) return "h2";
  if (fs >= 20 || (look.bold && fs >= 18)) return "h2";
  return "p";
}
function classifyDecorated(el, look) {
  if (el.hasAttribute("data-wx-degrade")) return "media";
  const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
  if (look.align === "center" && (look.hasBg || look.border) && txt.length <= 120) return "gold";
  if (look.borderLeft && !look.shadow && (look.hasBg || look.pad > 0)) return "quote";
  return "card";
}

/* 把清洗后的正文 DOM 拆成语义块：标题 / 段落 / 图片 / 引用 / 列表 / 表格 / 代码 / 卡片 / 分隔线 / 媒体占位卡 */
function domToBlocks(root) {
  const out = [];
  const push = (type, html, extra) => {
    if (!html || !String(html).trim()) return;
    out.push(makeImportedBlock(type, html, extra));
  };
  const walk = (parent, inherited = "") => {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === 3) {
        const text = node.textContent.replace(/\s+/g, " ").trim();
        if (text) push("p", withInherited(`<p style="${S.p}">${escHtml(text)}</p>`, inherited));
        continue;
      }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName.toLowerCase();
      if (IMPORT_SKIP_TAGS.has(tag)) continue;
      if (node.hasAttribute("data-wx-degrade")) {
        push("media", node.outerHTML, { note: node.getAttribute("data-wx-degrade") || "平台组件" });
        continue;
      }
      if (tag === "svg") continue;
      if (tag === "hr") { push("rule", `<div style="${S.rule}"></div>`); continue; }
      if (tag === "img") { push("image", makeImageBlock(node)); continue; }
      if (tag === "picture") {
        const img = node.querySelector("img");
        if (img) push("image", makeImageBlock(img));
        continue;
      }
      if (/^h[1-6]$/.test(tag)) {
        const look = styleLook(node);
        const type = look.fontSize >= 26 || tag === "h1" ? "h1" : tag === "h2" || look.fontSize >= 20 ? "h2" : "h3";
        push(type, withInherited(node.outerHTML, inherited));
        continue;
      }
      if (tag === "blockquote") { push("quote", withInherited(node.outerHTML, inherited)); continue; }
      if (tag === "ul" || tag === "ol") { push("list", withInherited(makeListHtml(node), inherited)); continue; }
      if (tag === "table") {
        push("table", withInherited(`<div style="margin:16px 0;max-width:100%;overflow-x:auto;">${node.outerHTML}</div>`, inherited));
        continue;
      }
      if (tag === "pre") { push("code", withInherited(makeCodeHtml(node), inherited)); continue; }
      if (tag === "figure") {
        const imgs = contentImages(node);
        if (imgs.length) imgs.forEach((img) => push("image", makeImageBlock(img, node.getAttribute("style") || "")));
        else walk(node, mergeInherited(inherited, inheritStyleOf(node)));
        continue;
      }
      if (IMPORT_WRAPPER_TAGS.has(tag) || tag === "p") {
        const look = styleLook(node);
        /* 带装饰/布局的容器（含「一行小装饰图」的 flex 行）优先整块保留：
           先拆图片会把 25% 宽的小图标撑成整屏大图，布局也没了 */
        if (isDecoratedLook(look) && !isLayoutShell(node)) {
          const type = classifyDecorated(node, look);
          push(type, withInherited(node.outerHTML, inherited));
          continue;
        }
        const imgs = contentImages(node);
        if (imgs.length) {
          const parentStyle = node.getAttribute("style") || "";
          imgs.forEach((img) => push("image", makeImageBlock(img, parentStyle)));
          continue;
        }
        if (tag === "p") {
          /* 空段落（只有 <br> / 空白）不落块，否则导入后会多出一堆空白块 */
          if (!(node.textContent || "").trim() && !node.querySelector("img,svg")) continue;
          push(classifyTextType(node, look), withInherited(node.outerHTML, inherited));
          continue;
        }
        /* 普通容器：把文字类样式继承下去再拆子节点 */
        walk(node, mergeInherited(inherited, inheritStyleOf(node)));
        continue;
      }
      /* 其他顶层内联元素：包成段落 */
      const p = document.createElement("p");
      p.setAttribute("style", S.p);
      p.append(node.cloneNode(true));
      push("p", withInherited(p.outerHTML, inherited));
    }
  };
  walk(root, "");
  return out;
}

/* 结构签名：用来去重「新样式候选」，并把收藏过的自定义元素和后续导入对上 */
function blockSignature(type, html) {
  const box = document.createElement("div");
  box.innerHTML = String(html || "");
  const el = box.firstElementChild;
  if (!el) return `${type}|`;
  const look = styleLook(el);
  const bits = [
    type,
    el.tagName.toLowerCase(),
    look.hasBg ? "bg" : "",
    look.bgImage ? "bgimg" : "",
    look.borderLeft ? "bleft" : "",
    look.border ? "border" : "",
    look.radius >= 12 ? "r12" : look.radius >= 6 ? "r6" : "",
    look.align || "",
    look.display || "",
    look.shadow ? "shadow" : "",
  ].filter(Boolean);
  return bits.join("|");
}
/* ---------------- 导入报告 & 我的元素 ---------------- */
let lastImportReport = null;
function openReportModal(report) {
  lastImportReport = report;
  renderReportBody();
  ui.reportModal?.classList.add("is-on");
}
function closeReportModal() {
  ui.reportModal?.classList.remove("is-on");
}
function renderReportBody() {
  const r = lastImportReport;
  const hostEl = ui?.reportBody;
  if (!hostEl) return;
  if (!r) { hostEl.innerHTML = ""; return; }
  const rows = [];
  rows.push(`<div class="wxa-report-row"><span>正文块</span><b>${r.blocks} 个</b></div>`);
  rows.push(`<div class="wxa-report-row"><span>图片</span><b>${r.images} 张${r.failedImages ? `（${r.failedImages} 张未取到）` : ""}</b></div>`);
  if (r.degraded?.length) {
    rows.push(`<div class="wxa-report-row"><span>降级占位</span><b>${r.degraded.length} 个：${escHtml([...new Set(r.degraded)].join("、"))}</b></div>`);
  }
  if (r.warnCount) {
    rows.push(`<div class="wxa-report-row"><span>含增强样式</span><b>${r.warnCount} 块（复制到公众号时会自动降级）</b></div>`);
  }
  hostEl.innerHTML = `<div class="wxa-report-rows">${rows.join("")}</div>`;
}
/* 当前块是否已经在元素列表里（内置元素或「我的元素」）：按结构签名比对，
   命中就不显示「收藏为元素」，避免重复收藏同一类样式 */
let elementSigCache = null;
function invalidateElementSigCache() { elementSigCache = null; }
function elementSignatures() {
  if (elementSigCache) return elementSigCache;
  const set = new Set();
  for (const g of elementGroups()) {
    for (const it of g.items) {
      if (it.pick || it.local || it.type === "tpl") continue;
      if (it.sig) { set.add(it.sig); continue; } /* 自定义元素保存时已算好签名，别重复解析大 html */
      if (typeof it.build !== "function") continue;
      let list = [];
      try { list = it.build() || []; } catch { continue; }
      for (const eb of list) {
        if (eb?.html) set.add(blockSignature(eb.type || "text", eb.html));
      }
    }
  }
  elementSigCache = set;
  return set;
}
function blockInElementList(b) {
  if (!b?.html) return false;
  /* 选中块每次点选都会走到这里：块签名按 html 引用缓存，元素签名集合只算一次 */
  let hit = blockSigCache.get(b);
  if (!hit || hit.html !== b.html) {
    hit = { sig: blockSignature(b.type || "text", b.html), html: b.html };
    blockSigCache.set(b, hit);
  }
  return elementSignatures().has(hit.sig);
}
async function saveSelectedAsElement() {
  if (!host || !selBlockId) { toast("先选中一个块"); return; }
  const b = host.blocks?.find((x) => x.id === selBlockId);
  if (!b) return;
  dirtyBlockIds.add(selBlockId);
  flushDirtyBlocks();
  const text = (stripTags(b.html) || "").replace(/\s+/g, " ").slice(0, 10).trim();
  const name = text ? `${typeLabel(b.type)} · ${text}` : typeLabel(b.type);
  const item = await addCustomElement({
    name, type: b.type || "text", html: b.html, safe: b.safe || "ok", note: "来自选中块",
    sig: blockSignature(b.type || "text", b.html),
  });
  if (!item) return; /* addCustomElement 已经给过失败提示 */
  renderPalTabs();
  renderPalette();
  toast(`已收藏到「我的元素」：${item.name}`);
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
    let fetchedImages = 0;
    if (deps.fetchWxImage && cleaned.images.length) {
      await mapLimit(cleaned.images, 3, async (entry) => {
        if (!/^https?:\/\//i.test(entry.url)) return;
        try {
          const got = await deps.fetchWxImage(entry.url);
          if (entry.kind === "bg") {
            entry.el.style.backgroundImage = `url("${got.data_url}")`;
            entry.el.setAttribute("data-wx-bg", "1");
          } else {
            entry.el.setAttribute("src", got.data_url);
            entry.el.setAttribute("data-wx-src", got.data_url); /* 写盘锚点：data URL 原样保留 */
            if (!entry.el.getAttribute("alt")) entry.el.setAttribute("alt", "公众号图片");
          }
          fetchedImages += 1;
        } catch {
          /* 取不到就保留远程 src / 原背景地址，用户还能看见原图，只是文章不自包含 */
          failedImages += 1;
        }
      });
    }
    const blocks = domToBlocks(cleaned.box);
    if (!blocks.length) throw new Error("正文里没有可导入的段落或图片");
    if (seq !== wxImportSeq || !active || !host) return { cancelled: true, blocks: 0, images: 0 };
    const warnCount = blocks.filter((b) => b.safe === "warn").length;
    if (!append) {
      host.blocks = [];
      lastRange = null;
      renderPaper();
      if (cleaned.title) host.title = cleaned.title;
      host.coverKey = "";
    }
    insertBlocks(blocks, { keepStyle: true });
    const report = {
      mode: append ? "append" : "replace",
      title: cleaned.title || host.title || "",
      blocks: blocks.length,
      images: fetchedImages,
      failedImages,
      degraded: cleaned.degraded || [],
      warnCount,
    };
    return {
      cancelled: false,
      mode: report.mode,
      title: report.title,
      blocks: report.blocks,
      images: report.images,
      failedImages,
      degraded: report.degraded.length,
      warnCount,
      report,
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
    if (r.report) openReportModal(r.report);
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
      const html = `<p style="${S.img}"><img src="${escapeAttr(dataUrl)}" data-wx-src="${escapeAttr(dataUrl)}" alt="${escapeAttr(label)}" style="width:100%;height:auto;display:block;margin:0 auto;"></p>`;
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
  stopPickThumbObserver();
  pickRenderSeq += 1;
  pickThumbQ = [];
  ui.picksearch.value = "";
  [...ui.pickfilters.querySelectorAll("button")].forEach((b) => b.classList.toggle("is-on", b.dataset.filter === "all"));
  ui.picklist.innerHTML = `<div class="wxa-pick-empty">正在扫描全部画布…</div>`;
  ui.picker.classList.add("is-on");
  setTimeout(() => ui.picksearch.focus(), 40);
  /* 跨画布扫盘可能要点时间：结果回来时若弹窗已被关/切了态，就别再渲染 */
  const stamp = ++pickerOpenSeq;
  let rows;
  try {
    rows = await deps.listPanels();
  } catch (err) {
    if (stamp !== pickerOpenSeq || !ui.picker.classList.contains("is-on")) return;
    pickItems = [];
    ui.picklist.innerHTML = `<div class="wxa-pick-empty">读取画布图片失败：${escapeHtml(err?.message || err || "未知错误")}<br>请稍后再试，或检查画布数据目录是否可读。</div>`;
    return;
  }
  if (stamp !== pickerOpenSeq || !ui.picker.classList.contains("is-on")) return;
  pickItems = rows || [];
  renderPanelResults();
}
function closePanelPicker() {
  pickerOpenSeq += 1; /* 作废还没扫完的跨画布结果 */
  pickRenderSeq += 1; /* 作废排队中/正在生成的缩略图 */
  stopPickThumbObserver();
  pickThumbQ = [];
  ui.picker.classList.remove("is-on");
}
/* 关掉所有属于编辑态的浮层。切阅读态、关闭文章、重新打开文章时都要清，
   否则「从画布插入面板」弹窗会在换画布再回来后残留到阅读态上。
   函数声明有 hoisting，setMode / openTtArticle 里可放心调用。 */
function closeEditorOverlays() {
  closePanelPicker();
  closeWxLinkModal();
  closeReportModal();
  closeCustomElementEditor();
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
    const html = `<p style="${S.img}"><img src="${escapeAttr(src)}" data-wx-src="${escapeAttr(storeKey)}" alt="${escapeAttr(p.label)}" style="width:100%;height:auto;display:block;margin:0 auto;"></p>`;
    insertBlocks([block("image", `canvas:${p.id}`, html, "ok", p.label)]);
    closePanelPicker();
    toast(`已插入「${p.label}」`);
  } catch (err) {
    console.warn("[tt-article] 面板转图失败", err);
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
  void (async () => {
    try {
      const name = await saveTemplateNamed(ui.tplname.value);
      ui.modal.classList.remove("is-on");
      toast(`已存入「我的模板」：${name}`);
    } catch (err) {
      toast(`存模板失败：${err?.message || err || "未知错误"}`);
    }
  })();
}
/* 构造给头条粘贴用的盒子：toutiaoFilter 白名单清洗后的正文，图片保留内联 data URL。
   必须以渲染后的 DOM 选区复制（不能把 HTML 字符串塞进剪贴板），头条后台才收得到排版。 */
function buildToutiaoPasteBox() {
  return cleanForToutiao();
}
/* 老通道：选中离屏盒子走 execCommand('copy')。WebView2 里它可能返回 true 却什么都没写进
   剪贴板，所以现在只当后端直写不可用时的兜底。 */
function legacyCopyRenderedBox(box) {
  if (!box) return false;
  document.body.append(box);
  box.style.cssText = "position:fixed;left:0;top:0;width:660px;z-index:-1;pointer-events:none;background:#fff";
  const range = document.createRange();
  range.selectNodeContents(box);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* 浏览器可能拦 */ }
  sel.removeAllRanges();
  box.remove();
  return ok;
}
/* 把清洗后的正文写进系统剪贴板：优先走后端 Windows 剪贴板接口（CF_HTML + 纯文本），
   保证真写进去、写失败能报错；后端不可用才退回 execCommand。 */
async function copyRenderedBox(box) {
  if (!box) return false;
  const html = box.innerHTML || "";
  if (!html.trim()) return false;
  /* 纯文本兜底：借一个离屏宿主渲染一次 innerText，段落之间才有换行 */
  let text = "";
  try {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-99999px;top:0;width:660px;opacity:0;pointer-events:none;background:#fff";
    host.append(box);
    document.body.append(host);
    text = String(box.innerText || box.textContent || "").trim();
    host.remove();
  } catch {
    text = String(box.textContent || "").trim();
  }
  if (deps.writeClipboardHtml) {
    try {
      await deps.writeClipboardHtml(html, text);
      return true;
    } catch (err) {
      console.warn("[tt-article] 后端写剪贴板失败，退回选区复制", err);
    }
  }
  return legacyCopyRenderedBox(box);
}
/* 交给后端导出的正文：清洗后的 HTML，图片改回 ttasset:// 占位（保持 IPC 体积小，
   后端导出时再展开成 data URL 并另存 images/ 原图备份）。 */
function buildToutiaoExportHtml() {
  const box = cleanForToutiao();
  box.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") || "";
    if (!/^data:image\//i.test(src)) return;
    const token = assetTokenBySrc.get(src);
    if (token) img.setAttribute("src", token);
  });
  return box.innerHTML;
}
/* 从一张图裁 16:9 中心区域，输出 1280×720 JPEG data URL（封面） */
function coverJpegFromSrc(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const W = 1280, H = 720;
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const g = c.getContext("2d");
        if (!g) { resolve(""); return; }
        g.fillStyle = "#ffffff";
        g.fillRect(0, 0, W, H);
        const sw = img.naturalWidth || img.width || 1;
        const sh = img.naturalHeight || img.height || 1;
        const target = W / H;
        let cw = sw, ch = sh, sx = 0, sy = 0;
        if (sw / sh > target) { cw = sh * target; sx = (sw - cw) / 2; }
        else { ch = sw / target; sy = (sh - ch) / 2; }
        g.drawImage(img, sx, sy, cw, ch, 0, 0, W, H);
        resolve(c.toDataURL("image/jpeg", 0.9));
      } catch { resolve(""); }
    };
    img.onerror = () => resolve("");
    img.src = src;
  });
}
/* 用正文前 3 张不同的图生成 16:9 封面（单图/三图封面都够用） */
async function buildToutiaoCovers() {
  const seen = new Set();
  const srcs = [];
  (host?.blocks || []).forEach((b) => {
    const box = document.createElement("div");
    box.innerHTML = String(b?.html || "");
    box.querySelectorAll("img").forEach((img) => {
      if (srcs.length >= 3) return;
      const src = img.getAttribute("data-wx-src") || img.getAttribute("src") || "";
      if (!/^data:image\//i.test(src) || seen.has(src)) return;
      seen.add(src);
      srcs.push(src);
    });
  });
  const out = [];
  for (const src of srcs) {
    const jpg = await coverJpegFromSrc(src);
    if (jpg) out.push(jpg);
  }
  return out;
}
/* ---------- Word（.docx）导出：给头条号后台「文档导入」用 ----------
   把规范化后的块（h1-h3/p/blockquote/ul/ol/pre/image）拆成后端能直接写 OOXML 的结构：
   runs 保留加粗/斜体/下划线/删除线/行内代码，列表拆 items，图片转 data URL。 */
function docxRunsOf(node) {
  const out = [];
  const base = { bold: false, italic: false, underline: false, strike: false, code: false };
  const pushText = (text, st) => {
    if (!text) return;
    const t = String(text).replace(/\u00a0/g, " ");
    const last = out[out.length - 1];
    if (last && !last.br && !!last.bold === st.bold && !!last.italic === st.italic
      && !!last.underline === st.underline && !!last.strike === st.strike && !!last.code === st.code) {
      last.text += t;
    } else {
      out.push({ text: t, bold: st.bold, italic: st.italic, underline: st.underline, strike: st.strike, code: st.code });
    }
  };
  const pushBr = () => {
    const last = out[out.length - 1];
    if (!last || !last.br) out.push({ br: true });
  };
  const walk = (n, st) => {
    if (n.nodeType === 3) { pushText(n.nodeValue, st); return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toLowerCase();
    if (tag === "br") { pushBr(); return; }
    if (tag === "img") return;
    const next = { ...st };
    if (tag === "strong" || tag === "b") next.bold = true;
    if (tag === "em" || tag === "i") next.italic = true;
    if (tag === "u") next.underline = true;
    if (tag === "s" || tag === "strike" || tag === "del") next.strike = true;
    if (tag === "code") next.code = true;
    for (const c of n.childNodes) walk(c, next);
  };
  if (node && node.nodeType === 1) {
    for (const c of node.childNodes) walk(c, base);
  } else if (node) {
    walk(node, base);
  }
  while (out.length && out[out.length - 1].br) out.pop();
  return out;
}
async function imageDataUrlOf(img) {
  for (const raw of [img.getAttribute("data-wx-src"), img.getAttribute("src")]) {
    const src = String(raw || "").trim();
    if (/^data:image\//i.test(src)) return src;
  }
  for (const raw of [img.getAttribute("src"), img.getAttribute("data-wx-src")]) {
    const src = String(raw || "").trim();
    if (!src) continue;
    try {
      const res = await fetch(src);
      if (!res.ok) continue;
      const blob = await res.blob();
      if (!/^image\//i.test(blob.type || "")) continue;
      const data = await new Promise((resolve) => {
        const fr = new FileReader();
        fr.onload = () => resolve(typeof fr.result === "string" ? fr.result : "");
        fr.onerror = () => resolve("");
        fr.readAsDataURL(blob);
      });
      if (data) return data;
    } catch { /* 换下一个地址源再试 */ }
  }
  return "";
}
async function buildToutiaoDocxBlocks() {
  const out = [];
  const blocks = Array.isArray(host?.blocks) ? host.blocks : [];
  for (const b of blocks) {
    const box = document.createElement("div");
    box.innerHTML = String(b?.html || "");
    const root = box.firstElementChild || box;
    const tag = String(root.tagName || "").toLowerCase();
    const type = String(b?.type || "").toLowerCase();
    const img = box.querySelector("img");
    const text = String(box.textContent || "").trim();
    if (img && (!text || type === "image")) {
      const src = await imageDataUrlOf(img);
      if (!src) continue;
      const pct = Math.min(100, Math.max(20, Math.round(parseFloat(img.style.width || "") || 100)));
      const ml = (img.style.marginLeft || "").trim().toLowerCase();
      const mr = (img.style.marginRight || "").trim().toLowerCase();
      let align = "center";
      if (ml === "0" || ml === "0px") align = "left";
      else if (mr === "0" || mr === "0px") align = "right";
      else if (["left", "right"].includes((root.style.textAlign || "").toLowerCase())) align = (root.style.textAlign || "").toLowerCase();
      out.push({ kind: "image", src, width: pct, align, alt: img.getAttribute("alt") || "" });
      continue;
    }
    if (tag === "ul" || tag === "ol" || type === "ul" || type === "ol") {
      const list = tag === "ul" || tag === "ol" ? root : box.querySelector("ul,ol");
      if (!list) continue;
      const items = [...list.children]
        .filter((li) => li.tagName.toLowerCase() === "li")
        .map((li) => ({ runs: docxRunsOf(li) }))
        .filter((it) => it.runs.length);
      if (items.length) out.push({ kind: list.tagName.toLowerCase() === "ol" ? "ol" : "ul", items });
      continue;
    }
    if (tag === "table" || type === "table") {
      const tbl = tag === "table" ? root : box.querySelector("table");
      if (!tbl) continue;
      const rows = [...tbl.querySelectorAll("tr")].map((tr) =>
        [...tr.children]
          .filter((c) => ["td", "th"].includes(c.tagName.toLowerCase()))
          .map((c) => ({ runs: docxRunsOf(c), header: c.tagName.toLowerCase() === "th" })))
        .filter((r) => r.length);
      if (rows.length) out.push({ kind: "table", rows });
      continue;
    }
    if (tag === "pre" || type === "pre" || type === "code") {
      const pre = tag === "pre" ? root : box.querySelector("pre") || root;
      const raw = String(pre.textContent || "").replace(/\r/g, "");
      if (!raw.trim()) continue;
      const runs = [];
      raw.split("\n").forEach((line, i) => {
        if (i) runs.push({ br: true });
        if (line) runs.push({ text: line });
      });
      out.push({ kind: "pre", runs });
      continue;
    }
    const runs = docxRunsOf(root);
    if (!runs.length) continue;
    const alignRaw = String(root.style?.textAlign || "").toLowerCase();
    const align = ["center", "right", "left", "justify"].includes(alignRaw) ? alignRaw : "";
    if (tag === "h1") { out.push({ kind: "h1", runs, align }); continue; }
    if (tag === "h2") { out.push({ kind: "h2", runs, align }); continue; }
    if (tag === "h3") { out.push({ kind: "h3", runs, align }); continue; }
    if (tag === "blockquote" || type === "quote") { out.push({ kind: "quote", runs, align }); continue; }
    const indent = /text-indent\s*:\s*2em/i.test(root.getAttribute("style") || "");
    out.push({ kind: "p", runs, align, indent });
  }
  return out;
}
/* 导出主流程（工具条按钮与 MCP tt_article_export 共用）：
   1) 先把改动落盘；2) 把正文拆成结构化块 + 生成 16:9 封面；
   3) 调后端写 exports/头条文章/<标题>/<标题>.docx 与发布信息.txt，头条后台「文档导入」直接选它。 */
async function runToutiaoExport(target = "") {
  if (!host || !(host.blocks || []).length) throw new Error("还没有内容可导出");
  if (!deps.ttArticleExport) throw new Error("当前版本不支持导出");
  flushDirtyBlocks();
  await persistArticle(true);
  const canvasId = deps.canvasIdOf?.();
  const docBlocks = await buildToutiaoDocxBlocks();
  if (!docBlocks.length) throw new Error("正文为空，没有可导出的内容");
  const covers = await buildToutiaoCovers();
  const res = await deps.ttArticleExport(canvasId, host.id, { blocks: docBlocks }, covers, target || "");
  if (!res || !res.dir) {
    /* 用户在选择导出位置时点了取消：不算失败，也别提示「请去文档导入」 */
    return { exported: false, cancelled: true, dir: "", docxPath: "", docxName: "", size: 0, title: "", images: 0, covers: 0 };
  }
  return {
    exported: true,
    cancelled: false,
    dir: res.dir,
    docxPath: res.docxPath || "",
    docxName: res.docxName || "",
    size: res.size || 0,
    title: res.title || "",
    images: res.images ?? 0,
    covers: res.covers ?? 0,
  };
}
async function exportArticle() {
  if (!host || !(host.blocks || []).length) { toast("还没有内容可导出"); return; }
  try {
    const r = await runToutiaoExport();
    if (!r.exported) {
      if (r.cancelled) toast("已取消导出");
      return;
    }
    const kb = Math.max(1, Math.round((r.size || 0) / 1024));
    const big = r.size > 2 * 1024 * 1024;
    toast(big
      ? `已导出到 ${r.dir}（${kb} KB，超过 2MB 可能无法导入）· 请减少图片后重试`
      : `已导出到 ${r.dir} · 头条后台「文档导入」选择 ${r.docxName}（${kb} KB）`);
  } catch (err) {
    toast(`导出失败：${err?.message || err || "未知错误"}`);
  }
}


/* 格式条「复制」：复制整个元素（同组块一起），带完整排版数据。
   主通道：把块数据存进内存 wxaCopyBlocks，粘贴时一次性消费、原样还原
   （配色/字号/对齐都在 html 里）——本工具内复制→粘贴靠这条，完全不依赖系统剪贴板。
   兜底：同时 execCommand(copy) 选中块 html，让贴到外部编辑器时至少保留内联排版。 */
function copySelectedBlock() {
  if (mode !== "edit" || !selBlockId || !host) return;
  const b = host.blocks?.find((x) => x.id === selBlockId);
  if (!b) return;
  dirtyBlockIds.add(selBlockId);
  flushDirtyBlocks(); /* 把正在编辑的文字先写回 host.blocks，别复制旧内容 */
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
export function initTtArticle(d = {}) {
  deps = d;
  /* 头条元素库只收头条支持的格式：不再加载公众号那边的「我的元素」共享库
     （里面多是公众号专属卡片），自定义收藏入口也已从工具条去掉。 */
  customElements = [];
  customElReady = Promise.resolve();
  return true;
}
export function ttArticleActive() {
  return active;
}
let openingSeq = 0;
export async function openTtArticle(item, itemEl) {
  if (active || !item || item.type !== "ttarticle" || !ensureRoot()) return false;
  const seq = ++openingSeq;
  closeEditorOverlays(); /* 清掉上一次残留的编辑态浮层（换画布再回来时的弹窗） */
  active = true;
  host = item;
  hostEl = itemEl || null;
  mode = "edit";
  /* 上一次打开残留的脏块状态不能带进新文章（否则首次切阅读态会拿旧 DOM 覆盖刚读出的 blocks） */
  dirtyBlockIds.clear();
  dirtyFallback = false;
  editorHtmlBackup = null;
  editorBackupFrag = null;
  lastRange = null;
  articleBody = null;
  root.classList.remove("is-reading");
  /* 读盘 / 渲染期间先别显示全屏层：等全部就绪、切到阅读态后再亮出来，
     否则长图文加载慢时用户会先看到一瞬间编辑态，随后又跳成预览态 */
  root.hidden = true;
  ui.modeBtn.innerHTML = T_ICONS.read;
  ui.modeBtn.title = "阅读态";
  ui.modeBtn.setAttribute("aria-label", "阅读态");
  /* 真实文件：先读盘拿正文；老块（无 src）仍用块上的 title/blocks 兜底 */
  let data;
  if (item.src) {
    try {
      data = await loadArticle(item);
    } catch (err) {
      if (seq === openingSeq) {
        active = false;
        host = null;
        hostEl = null;
        root.hidden = true;
        document.body.classList.remove("is-ttarticle");
        toast(String(err?.message || err || "读取文章失败"));
      }
      return false;
    }
  } else {
    resetArticleAssets();
    data = {
      version: 1,
      title: item.title || TT.defaultTitle,
      extendLink: item.extendLink || "",
      blocks: Array.isArray(item.blocks) ? item.blocks : [],
    };
  }
  /* 读盘期间被关掉或又开了别的：这次结果丢弃 */
  if (seq !== openingSeq || !active || host !== item) return false;
  item.title = data.title;
  item.extendLink = typeof data.extendLink === "string" ? data.extendLink : "";
  item.blocks = data.blocks;
  /* 卡片上的摘要 / 字数 / 段数：由正文块现算后记在块上 */
  applyArticleCardMeta(item, { title: data.title, blocks: data.blocks });
  deps.scheduleItemsSave?.();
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
  /* 模板清单来自数据根 tt-templates/：异步拉取（旧 localStorage 模板先迁移成文件），不阻塞打开 */
  void ensureTemplatesReady().then(() => { if (active && palFilter === "tpl") renderPalette(); });
  renderPaper();
  /* 双击打开默认进阅读态（阅读态即头条移动端预览）；要改正文由用户点右侧工具栏的铅笔进编辑态。
     初始 mode=edit 是 setMode("read") 的前置状态，setMode 内部会备份编辑版正文并渲染过滤版，不走写盘。 */
  setMode("read");
  /* 一切就绪后才显示全屏层，直接以阅读态出现，不闪编辑态 */
  root.hidden = false;
  document.body.classList.add("is-ttarticle");
  /* 隐藏期间渲染的选区列表量不到可视高度（只铺了缓冲区的 4 行），显示后补铺满当前视口 */
  paintVisible();
  if (articleHadPrivateKeys) {
    articleHadPrivateKeys = false;
    schedulePersist(); /* 旧文件里混了缓存字段，重写一份干净且更小的 */
  }
  return true;
}
export function closeTtArticle() {
  if (!active) return;
  openingSeq += 1; /* 作废还没读完的那次 open */
  /* 阅读态下正文是过滤版，先切回编辑态恢复，再同步落盘，避免存进死数据 */
  if (mode === "read") setMode("edit");
  flushDirtyBlocks();
  clearTimeout(saveTimer);
  if (host) {
    const closing = host;
    closing.title = (closing.title || "").trim() || TT.defaultTitle;
    closing.extendLink = String(closing.extendLink || "").trim();
    /* 最后强制写回真实文件（不防抖），再落 items.json、刷新封面 */
    void persistArticle(true).then(() => {
      deps.flushItemsSave?.();
      deps.refreshTtArticleBlock?.(closing);
    });
  }
  active = false;
  host = null;
  hostEl = null;
  closeEditorOverlays();
  root.hidden = true;
  document.body.classList.remove("is-ttarticle");
}

/* 右键「设置名称」：改文章 title。title 真正存在 .ttarticle 文件的 JSON 里，
   必须同步写回文件，否则下次 openTtArticle 会用文件里的旧 title 覆盖块上的值。
   文章可能没打开（articleBody 为空），这里自己读一次文件拿基线再强写。 */
export async function renameTtArticle(item, newTitle) {
  if (!item || item.type !== "ttarticle") return false;
  const title = String(newTitle || "").trim() || TT.defaultTitle;
  item.title = title;
  item.coverKey = "";
  const canvasId = deps.canvasIdOf?.();
  if (canvasId && item.src && deps.ttArticleRead && deps.ttArticleSave) {
    try {
      const body = await deps.ttArticleRead(canvasId, item.id);
      let data = {};
      try { data = JSON.parse(String(body.text || "").trim() || "{}") || {}; } catch { /* 空/坏文件当新文章 */ }
      const extendLink = active && host === item
        ? String(item.extendLink || "")
        : (typeof data.extendLink === "string" ? data.extendLink : "");
      const text = JSON.stringify({
        version: data.version || 1,
        title,
        extendLink,
        blocks: Array.isArray(data.blocks) ? data.blocks : [],
      });
      const res = await deps.ttArticleSave(canvasId, item.id, text, {},
        { format: body.format, crlf: body.crlf, stamp: body.stamp }, true);
      if (res && Number.isFinite(res.size)) item.size = res.size;
      item.extendLink = extendLink;
      /* 若文章正开着，同步写回基线，免得退出时又把旧版正文写回去覆盖改名 */
      if (active && host === item) {
        articleBody = { format: body.format, crlf: body.crlf, stamp: res?.stamp || body.stamp };
      }
    } catch (err) {
      console.warn("[tt-article] 改名写回文件失败", err);
    }
  }
  deps.scheduleItemsSave?.();
  deps.refreshTtArticleBlock?.(item);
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
  for (const id of ids) dirtyBlockIds.delete(id);
  ui.paper.querySelectorAll("[data-wxblock-id]").forEach((node) => {
    if (ids.has(node.getAttribute("data-wxblock-id"))) node.remove();
  });
  flushDirtyBlocks();
  ensureCaretAnchor();
  clearBlockSelection();
  schedulePersist();
  return Math.max(0, before - (host.blocks || []).length);
}
/* 按元素名插入（元素选区卡片的共用逻辑）。pick 类（打开面板）不在此列。 */
function insertElementByName(name) {
  if (!active || !host) throw new Error("头条文章没打开，先调 tt_article_open");
  if (mode !== "edit") setMode("edit");
  const key = String(name || "").trim();
  let el = null;
  for (const g of elementGroups()) {
    for (const it of g.items) {
      if (it.pick) continue;
      if (it.name === key || it.name.includes(key) || (it.aliases || []).includes(key)) { el = it; break; }
    }
    if (el) break;
  }
  if (!el) throw new Error(`元素选区里没有「${key}」，可先用 tt_article_elements 列出可插入元素`);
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
  const val = String(text ?? "");
  /* 列表：按行重建 li；代码块：整段纯文本（保留换行） */
  const list = node.querySelector("ul,ol");
  if (list) {
    const lines = val.split(/\r?\n/);
    list.replaceChildren(...lines.map((line) => {
      const li = document.createElement("li");
      li.textContent = line;
      return li;
    }));
    lockDecorations(node);
    dirtyBlockIds.add(id);
    flushDirtyBlocks();
    schedulePersist();
    selectBlock(id);
    return true;
  }
  const pre = node.querySelector("pre");
  if (pre) {
    pre.textContent = val;
    lockDecorations(node);
    dirtyBlockIds.add(id);
    flushDirtyBlocks();
    schedulePersist();
    selectBlock(id);
    return true;
  }
  /* 表格：按行填单元格（\n 换行分到下一行、\t 分到下一列），保留 th/td 结构 */
  const tbl = node.querySelector("table");
  if (tbl) {
    const rows = [...tbl.querySelectorAll("tr")];
    const lines = val.split(/\r?\n/);
    rows.forEach((tr, ri) => {
      const cells = [...tr.children].filter((c) => ["td", "th"].includes(c.tagName.toLowerCase()));
      const cols = String(lines[ri] ?? "").split("\t");
      cells.forEach((c, ci) => { c.textContent = cols[ci] ?? ""; });
    });
    lockDecorations(node);
    dirtyBlockIds.add(id);
    flushDirtyBlocks();
    schedulePersist();
    selectBlock(id);
    return true;
  }
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const texts = [];
  let t;
  while ((t = walker.nextNode())) {
    if (t.parentElement?.closest("[data-wx-deco]")) continue;
    texts.push(t);
  }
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
  dirtyBlockIds.add(id);
  flushDirtyBlocks();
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
/* 模板增删套：正文快照存数据根 tt-templates/（后端把内联图片拆成同目录文件），清单走 templateCache。 */
async function saveTemplateNamed(name) {
  if (!active || !host) throw new Error("头条文章没打开");
  if (!deps.ttTemplateSave) throw new Error("当前版本不支持保存模板");
  flushDirtyBlocks();
  schedulePersist();
  const nm = String(name || "").trim() || "未命名模板";
  /* 深拷贝一份带内联 data URL 图片的正文给后端，由后端拆出图片文件、正文里改存占位 */
  const blocks = JSON.parse(JSON.stringify(host.blocks || [], publicJsonReplacer));
  const meta = await deps.ttTemplateSave({
    name: nm,
    title: host.title || "",
    extendLink: host.extendLink || "",
    blocks,
  });
  await refreshTemplateCache();
  refreshTemplateItems();
  return meta?.name || nm;
}
function listTemplateBrief() {
  return templateCache.map((t) => ({
    id: t.id, name: t.name, title: t.title || "", extendLink: t.extendLink || "", blocks: Number(t.blocks) || 0,
  }));
}
async function applyTemplateById(id) {
  if (!active || !host) throw new Error("头条文章没打开");
  if (!deps.ttTemplateRead) throw new Error("当前版本不支持读取模板");
  const t = await deps.ttTemplateRead(id);
  if (!t) throw new Error(`没有模板 ${id}`);
  if (mode === "read") setMode("edit");
  host.title = t.title || host.title;
  if (typeof t.extendLink === "string") host.extendLink = t.extendLink;
  /* 旧模板里可能是带颜色的旧版块：套用时统一转成头条支持的纯结构块 */
  host.blocks = canonicalizeBlocks(JSON.parse(JSON.stringify(t.blocks || []))).blocks;
  editorHtmlBackup = null;
  renderPaper();
  clearBlockSelection();
  deps.scheduleItemsSave?.();
  deps.refreshTtArticleBlock?.(host);
  schedulePersist();
  return { name: t.name || "未命名模板", blocks: host.blocks.length };
}
async function deleteTemplateById(id) {
  await ensureTemplatesReady();
  if (!templateCache.some((x) => String(x.id) === String(id))) await refreshTemplateCache();
  if (!templateCache.some((x) => String(x.id) === String(id))) throw new Error(`没有模板 ${id}`);
  if (!deps.ttTemplateDelete) throw new Error("当前版本不支持删除模板");
  await deps.ttTemplateDelete(id);
  await refreshTemplateCache();
  refreshTemplateItems();
  return true;
}

/* ---------------- MCP / agent 动作层 ----------------
   给无限画布的 MCP 暴露公众号文章编辑能力：这套工具此前缺失，导致 agent
   只能建画布文章块（article_* 那几个），碰不到 wx-article 全屏编辑层。
   这里只做「参数翻译 + 调已共用路径」，不产生第二套写状态逻辑：
   打开走 openTtArticle，切态走 setMode，选中走 selectBlock，其余走上面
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
/* 当前全屏层里打开的文章块 id，画布删块时用来判断要不要先关层 */
export function ttArticleHostId() {
  return active && host ? host.id : "";
}
export const ttArticleAgent = {
  /* 当前文章层状态：没打开时给 active:false，不抛错。
     blocks 从 host.blocks 读（编辑态已由 syncFromPaper 同步成 DOM 最新值）。 */
  state() {
    if (!active || !host) {
      return { active: false, mode, title: "", titleLength: 0, extendLink: "", blocks: [], checks: [] };
    }
    return {
      active: true,
      mode,
      title: host.title || "",
      titleLength: titleLen(String(host.title || "").trim()),
      extendLink: host.extendLink || "",
      src: host.src || "",
      selected: selBlockId || "",
      checks: computeToutiaoChecks().map((x) => ({ level: x.level, text: x.text })),
      blocks: (host.blocks || []).map(blockBrief),
    };
  },
  /* 打开画布上指定 id 的头条文章（item 由 agent-tools 从当前画布的 items 里找），
     打开后固定进编辑态——尺寸/对齐/改字都是编辑态功能。 */
  async open(item) {
    if (!item || item.type !== "ttarticle") throw new Error("要打开的不是头条文章块");
    if (!active || host !== item) {
      const ok = await openTtArticle(item);
      if (!ok) throw new Error("打开头条文章失败");
    }
    if (mode !== "edit") setMode("edit");
    return this.state();
  },
  close() {
    if (active) closeTtArticle();
    return this.state();
  },

  /* ===== 文章级：导出 / 新建 / 改名 / 扩展链接 ===== */
  async export(target = "") {
    if (!active || !host) throw new Error("先打开一篇头条文章（tt_article_open）");
    const r = await runToutiaoExport(target);
    return { ...r, ...this.state() };
  },
  async create() {
    const created = await deps.createTtArticle?.();
    if (!created) throw new Error("新建头条文章失败（当前画布不可用？）");
    return { id: created.id || "", name: created.name || "头条文章" };
  },
  rename(title) {
    if (!active || !host) throw new Error("头条文章没打开，先调 tt_article_open");
    const name = String(title || "").trim() || TT.defaultTitle;
    void Promise.resolve(renameTtArticle(host, name));
    host.title = name;
    schedulePersist();
    return this.state();
  },
  setExtendLink(link) {
    if (!active || !host) throw new Error("头条文章没打开，先调 tt_article_open");
    const val = String(link ?? "").trim();
    host.extendLink = val;
    schedulePersist();
    return this.state();
  },

  /* ===== 元素级：列出 / 插入 / 改文字 / 删除 / 排序 / 复制粘贴 / 配色字号 ===== */
  elements() {
    return elementGroups().map((g) => ({
      group: g.group,
      items: g.items.filter((it) => !it.pick && !it.local && typeof it.build === "function").map((it) => ({
        name: it.name, why: it.why || "", blocks: it.build().length,
      })),
    }));
  },
  insertElement(name) {
    if (!active) throw new Error("头条文章没打开，先调 tt_article_open");
    const r = insertElementByName(name);
    return { ...r, ...this.state() };
  },
  setText(id, text) {
    if (!active) throw new Error("头条文章没打开");
    setBlockText(id, text);
    return this.state();
  },
  deleteBlock(id) {
    if (!active) throw new Error("头条文章没打开");
    const n = deleteBlocksById(id);
    if (!n) throw new Error(`没删掉块 ${id}（可能不存在或不在编辑态）`);
    return { deleted: n, ...this.state() };
  },
  move(id, direction) {
    if (!active) throw new Error("头条文章没打开");
    const dir = String(direction || "").trim();
    if (!["up", "down"].includes(dir)) throw new Error("direction 只能 up 或 down");
    if (!moveBlockById(id, dir)) throw new Error(`块 ${id} 已在${dir === "up" ? "最上" : "最下"}面`);
    return this.state();
  },
  copy() {
    if (!active) throw new Error("头条文章没打开");
    if (!selBlockId) throw new Error("请先选中块（tt_article_select）");
    copySelectedBlock();
    return { copied: selBlockId };
  },
  paste() {
    if (!active) throw new Error("头条文章没打开");
    const n = pasteFromMemory();
    if (!n) throw new Error("内存里没有复制的元素，请先 tt_article_copy");
    return { pasted: n, ...this.state() };
  },
  palette() {
    throw new Error("头条文章不支持自定义配色：头条只保留标题、正文、加粗、引用、列表、图片这些结构格式");
  },
  fontSize() {
    throw new Error("头条文章不支持自定义字号：头条导入时按自己的字号规则渲染");
  },

  /* ===== 模板：列出 / 存 / 套用 / 删（存数据根 tt-templates/，异步读写文件） ===== */
  async templates() {
    await ensureTemplatesReady();
    await refreshTemplateCache();
    return { templates: listTemplateBrief() };
  },
  async saveTemplate(name) {
    const nm = await saveTemplateNamed(name);
    return { name: nm, ...(await this.templates()) };
  },
  async applyTemplate(id) {
    const r = await applyTemplateById(id);
    return { ...r, ...this.state() };
  },
  async deleteTemplate(id) {
    await deleteTemplateById(id);
    return this.templates();
  },

  /* 列出可插入的图片/图表面板，供 insertImage 选 id。 */
  async panels() {
    if (!deps.listPanels) throw new Error("当前版本不支持从画布插入图片");
    const rows = await deps.listPanels();
    return (rows || []).map((p) => ({ id: p.id, label: p.label, sub: p.sub, type: p.type }));
  },
  /* 从画布插入一张图片/图表：复用 UI 的 insertPickedPanel，插入即内联 base64。 */
  async insertImage(itemId) {
    if (!active || !host) throw new Error("头条文章没打开，先调 tt_article_open");
    if (mode !== "edit") setMode("edit");
    if (!deps.listPanels || !deps.savePanelJpeg) throw new Error("当前版本不支持从画布插入图片");
    const key = String(itemId || "").trim();
    if (!key) throw new Error("insert_image 要给面板 id，可先用 tt_article_panels 查看");
    const rows = (await deps.listPanels()) || [];
    const pick = rows.find((p) => p.id === key || p.item?.id === key || p.id.endsWith("/" + key))
      || rows.find((p) => String(p.label || "").includes(key));
    if (!pick) throw new Error(`画布上找不到可插入的图片/图表：${key}`);
    await insertPickedPanel(pick);
    return this.state();
  },
  /* 选中一个块：图片尺寸/对齐操作前要先选中它。 */
  select(id) {
    if (!active) throw new Error("头条文章没打开，先调 tt_article_open");
    if (mode !== "edit") throw new Error("要先切到编辑态（tt_article_mode edit）");
    const key = String(id || "").trim();
    if (!key) throw new Error("select 要给块 id");
    if (!(host.blocks || []).some((b) => b.id === key)) throw new Error(`文章里没有块 ${key}`);
    selectBlock(key);
    if (selBlockId !== key) throw new Error(`块 ${key} 选不中`);
    return this.state();
  },
  /* 设置选中图片块的宽度（20-100 的百分比）。 */
  imageSize(pct) {
    if (!active) throw new Error("头条文章没打开，先调 tt_article_open");
    if (mode !== "edit") throw new Error("要先切到编辑态");
    if (!selBlockId) throw new Error("请先选中图片块（tt_article_select）");
    if (!selectedImg()) throw new Error(`块 ${selBlockId} 不是图片块`);
    if (!applyImgWidth(pct)) throw new Error(`无效的宽度：${pct}（要 20-100 的百分比）`);
    return this.state();
  },
  /* 设置选中图片块的对齐：left / center / right。 */
  imageAlign(align) {
    if (!active) throw new Error("头条文章没打开，先调 tt_article_open");
    if (mode !== "edit") throw new Error("要先切到编辑态");
    if (!selBlockId) throw new Error("请先选中图片块（tt_article_select）");
    if (!selectedImg()) throw new Error(`块 ${selBlockId} 不是图片块`);
    if (!applyImgAlign(align)) throw new Error(`无效的对齐：${align}（只能 left/center/right）`);
    return this.state();
  },
  /* 切编辑/阅读态：阅读态即头条移动端预览（含兼容检查）。 */
  mode_(m) {
    if (!active) throw new Error("头条文章没打开，先调 tt_article_open");
    const target = String(m || "").trim();
    if (!["edit", "read"].includes(target)) throw new Error("mode 只能 edit 或 read");
    if (mode !== target) setMode(target);
    return this.state();
  },
};
