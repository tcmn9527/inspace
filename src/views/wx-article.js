/* wx-article.js —— 公众号文章的全屏读写层（阶段 1）。
 *
 * 形态沿用阶段 0 demo：阅读态本身就是「粘贴到公众号后读者看到的样子」——
 * 正文走 wechatFilter() 渲染（剥 class/style 标签/SVG、去复杂布局），只留内联样式；
 * 编辑态左侧是「公众号安全」的元素选区，点选插入，右侧所见即所得。
 *
 * 为什么不用 reader.js：那是为文件/EPUB/PDF 设计的 3200 行框架（目录、批注、
 * 翻页、字体），文章不需要这些，硬塞会到处加分支。这里独立轻量层，z-index 与
 * reader-root 同级（80），两者互斥不会同时打开。
 *
 * 数据：整篇存在块的 item.title + item.blocks 上，跟 items.json 走；
 * 编辑后经 deps.scheduleItemsSave() 落盘。样式常量 import 自 export/assets.js，
 * 与「公众号导出」同源，避免两处漂移（R6 一致性的技术保证）。 */

import { CARD_FILL, FONT_STACK_ATTR as FONT, WECHAT_WIDTH } from "./export/assets.js";
import { openColorPicker, closeColorPicker } from "./color-picker.js";

/* 右侧工具栏图标：跟 reader.js 的 ICONS 同一套线性 SVG 语气，viewBox 20×20。
   公众号粘到微信后字号/主题/字体/纸张底色都不保留，所以不放那几个按钮，
   只留本层用得上的：退出、阅读/编辑切换、存模板、复制全文。 */
const T_ICONS = {
  exit:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.4 5.4 14.6 14.6M14.6 5.4 5.4 14.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  edit:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 16.6l.9-3.5 9.1-9.1 2.7 2.7-9.1 9.1-3.6.8Z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M12.1 5.3l2.6 2.6" stroke="currentColor" stroke-width="1.35"/></svg>',
  read:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10C4 6.8 6.8 5 10 5s6 1.8 7.8 5c-1.8 3.2-4.6 5-7.8 5s-6-1.8-7.8-5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  tpl:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.4" y="3.2" width="13.2" height="13.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6.6 7.4h6.8M6.6 10h6.8M6.6 12.6h4.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  copy:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.6" height="9.6" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M13 7V5.1c0-.9-.7-1.6-1.6-1.6H5.1C4.2 3.5 3.5 4.2 3.5 5.1v6.3c0 .9.7 1.6 1.6 1.6H7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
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
/* 选择面板弹层：只放当前画布的可嵌入面板，图片一律先转 JPEG 落盘再插入 */
let pickItems = [];
let pickFilter = "all";
let pickIndex = 0;
let pickBusy = false;
let wxImgUrls = new Map(); // images/ 相对路径 → 可显示 URL
/* 颜色/字号：全局默认（决定新插入）+ 当前选中块（格式条改已有） */
let globalPal = "red";
let globalSize = "normal";
let selBlockId = null;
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

/* ---------------- 公众号内联样式（与 export/assets.js 同源） ---------------- */
const S = {
  p: `margin:0 0 16px;font-size:17px;line-height:1.9;color:#2b2622;letter-spacing:.4px;text-align:justify;font-family:${FONT};`,
  pInd: `text-indent:2em;`,
  h1: `margin:0 0 20px;font-size:30px;line-height:1.35;color:#9c3b1f;font-weight:700;letter-spacing:1px;text-align:center;font-family:${FONT};`,
  h2: `margin:34px 0 14px;font-size:21px;line-height:1.45;color:#2b2622;font-weight:700;letter-spacing:.5px;border-left:4px solid #9c3b1f;padding-left:12px;font-family:${FONT};`,
  h3: `display:inline-block;margin:24px 0 12px;font-size:18px;line-height:1.5;color:#9c3b1f;font-weight:700;background:#f7ece6;padding:4px 12px;border-radius:4px;font-family:${FONT};`,
  quote: `margin:18px 0;padding:14px 16px;background:${CARD_FILL};border-left:3px solid #e6d8c4;border-radius:0 6px 6px 0;font-size:16px;line-height:1.8;color:#5b5248;font-family:${FONT};`,
  gold: `margin:22px 0;padding:18px 16px;text-align:center;background:#fbf7ef;border:1px solid #e6d8c4;border-radius:10px;font-size:19px;line-height:1.7;color:#9c3b1f;font-weight:700;letter-spacing:1px;font-family:${FONT};`,
  rule: `height:0;border-top:1px solid #e6d8c4;margin:26px 0;font-size:0;line-height:0;`,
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
  black:  { name: "墨黑", accent: "#2b2622", ink: "#2b2622", soft: "#f2f0ed", soft2: "#faf8f5", line: "#d9d5cf", muted: "#7a746d" },
  navy:   { name: "藏蓝", accent: "#2f5597", ink: "#23304a", soft: "#ecf1fa", soft2: "#f5f8fd", line: "#ccd8ec", muted: "#6b7891" },
  green:  { name: "墨绿", accent: "#2f6b4f", ink: "#24382e", soft: "#ebf3ee", soft2: "#f5faf7", line: "#cfe0d5", muted: "#6d8175" },
  orange: { name: "暖橙", accent: "#c4641f", ink: "#3a2a1c", soft: "#fdf0e2", soft2: "#fff8f0", line: "#eddcc4", muted: "#8a7965" },
  purple: { name: "紫调", accent: "#6b4c8a", ink: "#2f2636", soft: "#f2ecf7", soft2: "#faf6fd", line: "#ddd0e8", muted: "#857792" },
  teal:   { name: "青灰", accent: "#2f6f76", ink: "#233638", soft: "#e9f2f3", soft2: "#f4fafa", line: "#c9dfe1", muted: "#6d8285" },
  rose:   { name: "玫红", accent: "#b23a63", ink: "#382630", soft: "#faeaf0", soft2: "#fdf4f7", line: "#eccbd8", muted: "#957383" },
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
function paletteOf(spec) {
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
  if (r !== 1) out = out.replace(/font-size:(\d+(?:\.\d+)?)px/g, (m, n) => `font-size:${Math.round(parseFloat(n) * r)}px`);
  return out;
}
/* 就地改一个已渲染块的配色/字号（当前色由 data-wxpal 指定，改完由 syncFromPaper 写回文件） */
function restyleNode(node, palSpec, sizeId) {
  const oldSpec = node.getAttribute("data-wxpal") || DEFAULT_PAL;
  const oldPal = paletteOf(oldSpec);
  const newPal = paletteOf(palSpec);
  /* 旧文章里的自定义色块：ink/muted 当初被写死成基准色，没带色相。
     把「基准色 → 目标色」也并进来，才能让这些老块第一次换色就真正生效。 */
  const pairs = colorPairs(oldPal, newPal).slice();
  if (oldSpec.startsWith("custom:")) {
    colorPairs(PALETTES[DEFAULT_PAL], newPal).forEach(([a, b]) => {
      if (!pairs.some(([x]) => String(x).toLowerCase() === String(a).toLowerCase())) pairs.push([a, b]);
    });
  }
  node.querySelectorAll("[style]").forEach((el) => {
    let st = el.getAttribute("style") || "";
    pairs.forEach(([a, b]) => { if (String(a).toLowerCase() !== String(b).toLowerCase()) st = st.split(a).join(b); });
    el.setAttribute("style", st);
  });
  const r = scaleOf(sizeId) / scaleOf(node.getAttribute("data-wxsize") || DEFAULT_SIZE);
  if (Math.abs(r - 1) > 1e-6) {
    node.querySelectorAll("[style]").forEach((el) => {
      const st = el.getAttribute("style") || "";
      el.setAttribute("style", st.replace(/font-size:(\d+(?:\.\d+)?)px/g, (m, n) => `font-size:${Math.round(parseFloat(n) * r)}px`));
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
  { group: "标题 demo", icon: "🔠", items: [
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
  { group: "段落 demo", icon: "¶", items: [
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
  { group: "选择面板", icon: "🧩", items: [
    { name: "从画布选择…", thumb: "🔎", safe: "ok", why: "搜索图片 / 图表", pick: true },
  ] },
];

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
        <div class="wxa-palette-head">元素选区<span>点选插入</span></div>
        <div class="wxa-stylebar" data-role="stylebar">
          <div class="wxa-style-row"><span class="wxa-style-lab">配色</span><span class="wxa-dots" data-role="global-dots"></span></div>
          <div class="wxa-style-row"><span class="wxa-style-lab">字号</span><span class="wxa-sizes" data-role="global-sizes"></span></div>
        </div>
        <div class="wxa-palette-body" data-role="palette"></div>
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
    </div>
    <div class="wxa-fmt" data-role="fmt">
      <span class="wxa-style-lab">配色</span><span class="wxa-dots" data-role="fmt-dots"></span>
      <span class="wxa-fmt-sep"></span>
      <span class="wxa-style-lab">字号</span><span class="wxa-sizes" data-role="fmt-sizes"></span>
      <span class="wxa-fmt-sep"></span>
      <button type="button" class="wxa-fmt-reset" data-act="fmt-reset">重置</button>
    </div>
    <div class="wxa-toast" data-role="toast"></div>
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
    <div class="wxa-modal" data-role="picker">
      <div class="wxa-modal-box wxa-picker-box">
        <h3>从画布插入面板</h3>
        <p>搜索当前画布里的图片和图表，选中后以图片插入正文。</p>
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
    palette: root.querySelector('[data-role="palette"]'),
    paper: root.querySelector('[data-role="paper"]'),
    toast: root.querySelector('[data-role="toast"]'),
    modal: root.querySelector('[data-role="modal"]'),
    tplname: root.querySelector('[data-role="tplname"]'),
    picker: root.querySelector('[data-role="picker"]'),
    picksearch: root.querySelector('[data-role="picksearch"]'),
    pickfilters: root.querySelector('[data-role="pickfilters"]'),
    picklist: root.querySelector('[data-role="picklist"]'),
    modeBtn: root.querySelector('[data-act="mode"]'),
    stylebar: root.querySelector('[data-role="stylebar"]'),
    globalDots: root.querySelector('[data-role="global-dots"]'),
    globalSizes: root.querySelector('[data-role="global-sizes"]'),
    fmt: root.querySelector('[data-role="fmt"]'),
    fmtDots: root.querySelector('[data-role="fmt-dots"]'),
    fmtSizes: root.querySelector('[data-role="fmt-sizes"]'),
  };
  bindEvents();
  return true;
}

function bindEvents() {
  root.addEventListener("click", (e) => {
    /* 全局/格式条的配色圆点 */
    const dot = e.target.closest("[data-pal]");
    if (dot) {
      e.preventDefault();
      const spec = dot.dataset.pal;
      if (spec === "custom") {
        openColorPick(ui.fmt.contains(dot) ? "fmt" : "global", dot);
      } else if (ui.fmt.contains(dot)) {
        const b = host?.blocks?.find((x) => x.id === selBlockId);
        restyleSelected(spec, b?.size || DEFAULT_SIZE);
      } else {
        setGlobalPalette(spec);
      }
      return;
    }
    /* 字号按钮 */
    const sz = e.target.closest("[data-size]");
    if (sz) {
      e.preventDefault();
      if (ui.fmt.contains(sz)) {
        const b = host?.blocks?.find((x) => x.id === selBlockId);
        restyleSelected(b?.pal || DEFAULT_PAL, sz.dataset.size);
      } else {
        setGlobalSize(sz.dataset.size);
      }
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
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "back" || act === "exit") closeWxArticle();
    else if (act === "mode") setMode(mode === "edit" ? "read" : "edit");
    else if (act === "tpl") openTemplateModal();
    else if (act === "tpl-cancel") ui.modal.classList.remove("is-on");
    else if (act === "tpl-ok") commitTemplate();
    else if (act === "copy") copyArticle();
    else if (act === "pick-cancel") closePanelPicker();
    else if (act === "fmt-reset") {
      const b = host?.blocks?.find((x) => x.id === selBlockId);
      if (b) {
        /* 重置：把该块换回默认配色/字号（文案保留） */
        restyleNode(ui.paper.querySelector(`[data-wxblock-id="${selBlockId}"]`), DEFAULT_PAL, DEFAULT_SIZE);
        const bb = host.blocks.find((x) => x.id === selBlockId);
        if (bb) { bb.pal = DEFAULT_PAL; bb.size = DEFAULT_SIZE; }
        syncFromPaper(); schedulePersist();
        selectBlock(selBlockId);
      }
    }
  });
  ui.paper.addEventListener("click", (e) => {
    if (mode !== "edit") return;
    const node = e.target.closest("[data-wxblock-id]");
    if (node && ui.paper.contains(node)) selectBlock(node.getAttribute("data-wxblock-id"));
    else clearBlockSelection();
  });
  ui.paper.addEventListener("input", () => { syncFromPaper(); schedulePersist(); });
  document.addEventListener("selectionchange", rememberRange);
  document.addEventListener("keydown", (e) => {
    if (!active) return;
    if (e.key !== "Escape") return;
    if (ui.picker.classList.contains("is-on")) { e.preventDefault(); closePanelPicker(); return; }
    if (!ui.modal.classList.contains("is-on")) { e.preventDefault(); closeWxArticle(); }
  });
  ui.modal.addEventListener("click", (e) => {
    if (e.target === ui.modal) ui.modal.classList.remove("is-on");
  });
  ui.picker.addEventListener("click", (e) => {
    if (e.target === ui.picker) closePanelPicker();
  });
  ui.picksearch.addEventListener("input", () => { pickIndex = 0; renderPanelResults(); });
  ui.picksearch.addEventListener("keydown", (e) => {
    const list = filteredPanels();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (list.length) pickIndex = (pickIndex + 1) % list.length;
      renderPanelResults();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (list.length) pickIndex = (pickIndex - 1 + list.length) % list.length;
      renderPanelResults();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (list[pickIndex]) void insertPickedPanel(list[pickIndex]);
    } else if (e.key === "Escape") {
      e.preventDefault(); closePanelPicker();
    }
  });
}

/* ---------------- 数据 <-> DOM ---------------- */
/* 光标锚点：一个不带 data-wxblock 的空段落，始终垫在正文最后。
   分隔线这种 height:0 / font-size:0 的块后面没有可落光标的文字行，
   靠它接住光标；用户真在里面打字才由 syncFromPaper() 收编为正文块，空着不落盘。 */
const CARET_CLS = "wxa-caret";
function ensureCaretAnchor() {
  let a = [...ui.paper.children].find((n) => n.classList?.contains(CARET_CLS));
  if (!a) {
    a = document.createElement("p");
    a.className = CARET_CLS;
    a.setAttribute("style", S.p);
    a.innerHTML = "<br>";
  }
  ui.paper.appendChild(a); // 始终移到末尾，全文只留一个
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
  /* 文章里只存 images/ 相对路径；显示时换成应用能加载的 URL */
  const img = div.querySelector("img[data-wx-src]");
  if (img) {
    const rel = img.getAttribute("data-wx-src");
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
  return div;
}
function serializeBlockHtml(el) {
  const box = document.createElement("div");
  box.innerHTML = el.innerHTML;
  /* 回写文件时把可显示 URL 还原成 images/ 相对路径，别把 asset:// 这类地址存进文章 */
  box.querySelectorAll("img[data-wx-src]").forEach((img) => {
    img.setAttribute("src", img.getAttribute("data-wx-src"));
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
    box.querySelectorAll("img[data-wx-src]").forEach((img) => rels.add(img.getAttribute("data-wx-src")));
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
function insertBlocks(blocks) {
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
  /* 同一批插入的块属于一组（组合块一起改样式），并套上当前全局配色/字号 */
  const group = "wg" + (++blockSeq);
  blocks.forEach((b) => {
    b.group = group;
    b.pal = globalPal;
    b.size = globalSize;
    b.html = applyStyle(b.html, globalPal, globalSize);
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
    /* 空文章的编辑引导语不是正文，别带进阅读态（公众号预览）——空文章粘过去就是白纸 */
    const ph = ui.paper.querySelector(".wxa-placeholder");
    if (ph && ui.paper.children.length === 1) return box;
    box.innerHTML = ui.paper.innerHTML;
    return box;
  }
  host.blocks.forEach((b) => {
    const c = nodeOf(b);
    [...c.attributes].forEach((a) => c.removeAttribute(a.name));
    box.append(c);
  });
  return box;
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
  if (reading) { clearBlockSelection(); closeColorPicker(false); }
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
function renderStyleControls() {
  ui.globalDots.innerHTML = PALETTE_IDS.map((id) => dotHtml(id, globalPal)).join("") + customDotHtml(globalPal);
  ui.globalSizes.innerHTML = sizesHtml(globalSize);
}
function renderFmtControls() {
  const b = host?.blocks?.find((x) => x.id === selBlockId);
  const pal = b?.pal || DEFAULT_PAL;
  const size = b?.size || DEFAULT_SIZE;
  ui.fmtDots.innerHTML = PALETTE_IDS.map((id) => dotHtml(id, pal)).join("") + customDotHtml(pal);
  ui.fmtSizes.innerHTML = sizesHtml(size);
}
function setGlobalPalette(spec) {
  globalPal = spec;
  renderStyleControls();
  refreshCardStyles();
  toast(`新插入样式：${paletteOf(spec).name}`);
}
function setGlobalSize(id) {
  globalSize = id;
  renderStyleControls();
  refreshCardStyles();
  const s = SIZE_STEPS.find((x) => x.id === id);
  toast(`新插入字号：${s?.label || id}`);
}
function selectBlock(id) {
  if (mode !== "edit") return;
  selBlockId = id;
  ui.paper.querySelectorAll(".wxa-blk.is-sel").forEach((n) => n.classList.remove("is-sel"));
  const node = ui.paper.querySelector(`[data-wxblock-id="${id}"]`);
  if (!node) { ui.fmt.classList.remove("is-on"); return; }
  node.classList.add("is-sel");
  renderFmtControls();
  /* 先显示再量高度（display:none 时 offsetHeight=0），让格式条紧贴块正上方、水平对齐块中心 */
  ui.fmt.classList.add("is-on");
  const r = node.getBoundingClientRect();
  const rr = root.getBoundingClientRect();
  const fh = ui.fmt.offsetHeight || 34;
  const gap = 8;
  let top = r.top - rr.top - fh - gap;
  if (top < 4) top = r.bottom - rr.top + gap; /* 上方没空间就落到块下方 */
  ui.fmt.style.top = Math.round(top) + "px";
  ui.fmt.style.left = Math.round(r.left - rr.left + r.width / 2) + "px";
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
function openColorPick(scope, dot) {
  const cur = scope === "fmt"
    ? (host?.blocks?.find((x) => x.id === selBlockId)?.pal || globalPal)
    : globalPal;
  const hex = cur.startsWith("custom:") ? "#" + cur.slice(7) : paletteOf(cur).accent;
  const startSpec = cur; // 取消时还原
  const apply = (color) => {
    const spec = color ? "custom:" + color.replace("#", "").slice(0, 6) : startSpec;
    if (scope === "fmt") {
      const b = host?.blocks?.find((x) => x.id === selBlockId);
      restyleSelected(spec, b?.size || globalSize);
    } else {
      setGlobalPalette(spec);
    }
  };
  const r = dot?.getBoundingClientRect();
  openColorPicker({
    x: r ? r.left - 8 : 200,
    y: r ? r.bottom + 8 : 120,
    value: hex,
    seed: "#9c3b1f",
    presets: CP_SWATCHES,
    onChange: (color) => { if (color) apply(color); },
    onClose: (commit) => { if (!commit) apply(startSpec); },
  });
}

/* ---------------- 元素选区 ---------------- */
/* 卡片缩略跟随全局配色/字号（方案 A）：缩略字用当前强调色、随字号档缩放，
   说明里的 px 数值同步按字号档换算，让用户一眼看出当前选了什么样式。 */
function styleCard(card) {
  const el = card._el;
  if (!el) return;
  const accent = paletteOf(globalPal).accent;
  const r = scaleOf(globalSize);
  const thumb = card.querySelector(".wxa-el-thumb");
  const why = card.querySelector(".wxa-el-why");
  if (thumb) {
    thumb.textContent = el.thumb;
    thumb.style.color = accent;
    thumb.style.fontSize = Math.round(18 * r) + "px";
  }
  if (why) {
    why.textContent = String(el.why || "").replace(/(\d+)px/g, (m, n) => Math.round(parseFloat(n) * r) + "px");
  }
}
function refreshCardStyles() {
  ui.palette.querySelectorAll(".wxa-el").forEach(styleCard);
}
function renderPalette() {
  ui.palette.innerHTML = "";
  ELEMENTS.forEach((g, gi) => {
    const wrap = document.createElement("div");
    wrap.className = "wxa-group";
    const head = document.createElement("div");
    head.className = "wxa-group-title";
    head.innerHTML = `<span class="wxa-caret">▾</span><span>${g.icon} ${g.group}</span>`;
    const items = document.createElement("div");
    items.className = "wxa-items";
    g.items.forEach((el, ei) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "wxa-el";
      card._el = el;
      card.innerHTML = `<span class="wxa-el-thumb"></span><span class="wxa-el-name">${el.name}</span>` +
        `<span class="wxa-el-why"></span>`;
      card.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("application/x-wx-el", `${gi}:${ei}`);
        e.dataTransfer.effectAllowed = "copy";
      });
      card.draggable = true;
      card.addEventListener("click", () => {
        if (el.pick) { openPanelPicker(); return; }
        insertBlocks(el.build());
        toast(`已插入「${el.name}」`);
      });
      styleCard(card);
      items.append(card);
    });
    head.addEventListener("click", () => wrap.classList.toggle("is-collapsed"));
    wrap.append(head, items);
    ui.palette.append(wrap);
  });

  /* 我的模板分组 */
  const g = document.createElement("div");
  g.className = "wxa-group";
  const head = document.createElement("div");
  head.className = "wxa-group-title";
  head.innerHTML = `<span class="wxa-caret">▾</span><span>🗂️ 我的模板</span>`;
  const items = document.createElement("div");
  items.className = "wxa-items";
  renderTemplateItems(items);
  head.addEventListener("click", () => g.classList.toggle("is-collapsed"));
  g.append(head, items);
  ui.palette.append(g);
}
function renderTemplateItems(host) {
  host.innerHTML = "";
  const list = loadTemplates();
  if (!list.length) {
    host.innerHTML = `<div class="wxa-empty-tpl">还没有模板。<br>编辑好一篇后点顶部「存为模板」。</div>`;
    return;
  }
  list.forEach((t) => {
    const it = document.createElement("div");
    it.className = "wxa-tpl-item";
    it.innerHTML = `<span>📄</span><span class="wxa-tpl-name"></span>`;
    it.querySelector(".wxa-tpl-name").textContent = t.name;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "wxa-tpl-del";
    del.title = "删除模板";
    del.textContent = "×";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      saveTemplates(loadTemplates().filter((x) => x.id !== t.id));
      renderTemplateItems(host);
      toast("模板已删除");
    });
    it.append(del);
    it.addEventListener("click", () => {
      if (mode === "read") setMode("edit");
      host.title = t.title || host.title;
      host.blocks = JSON.parse(JSON.stringify(t.blocks));
      editorHtmlBackup = null;
      renderPaper();
      deps.scheduleItemsSave?.();
      deps.refreshWxArticleBlock?.(host);
      toast(`已套用模板「${t.name}」，可继续编辑`);
    });
    host.append(it);
  });
}

/* ---------------- 选择画布面板 ---------------- */
function escapeAttr(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
function renderPanelResults() {
  const list = filteredPanels();
  if (pickIndex >= list.length) pickIndex = Math.max(0, list.length - 1);
  ui.picklist.innerHTML = "";
  if (!list.length) {
    ui.picklist.innerHTML = `<div class="wxa-pick-empty">没有匹配的面板。<br>换个关键词，或确认画布里有图片 / 图表。</div>`;
    return;
  }
  list.forEach((p, i) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `wxa-pick-item wxa-pick-${p.type}${i === pickIndex ? " is-sel" : ""}`;
    const icon = document.createElement("span");
    icon.className = "wxa-pick-icon";
    icon.textContent = p.type === "chart" ? "图" : "片";
    const body = document.createElement("span");
    body.className = "wxa-pick-body";
    const name = document.createElement("span");
    name.className = "wxa-pick-name";
    name.textContent = p.label;
    const sub = document.createElement("span");
    sub.className = "wxa-pick-sub";
    sub.textContent = p.sub;
    body.append(name, sub);
    row.append(icon, body);
    row.addEventListener("mouseenter", () => { pickIndex = i; });
    row.addEventListener("click", () => { void insertPickedPanel(p); });
    ui.picklist.append(row);
  });
}
function openPanelPicker() {
  if (!deps.listPanels || !deps.savePanelJpeg) { toast("当前版本还不支持从画布选面板"); return; }
  pickItems = deps.listPanels() || [];
  pickFilter = "all";
  pickIndex = 0;
  ui.picksearch.value = "";
  [...ui.pickfilters.querySelectorAll("button")].forEach((b) => b.classList.toggle("is-on", b.dataset.filter === "all"));
  renderPanelResults();
  ui.picker.classList.add("is-on");
  setTimeout(() => ui.picksearch.focus(), 40);
}
function closePanelPicker() {
  ui.picker.classList.remove("is-on");
}
async function insertPickedPanel(p) {
  if (pickBusy || !p?.item) return;
  pickBusy = true;
  toast("正在把面板转成图片…");
  try {
    const saved = await deps.savePanelJpeg(p.item);
    if (!saved) { toast("这块面板暂时转不成图片"); return; }
    wxImgUrls.set(saved.rel, saved.url);
    const html = `<p style="${S.img}"><img src="${escapeAttr(saved.url)}" data-wx-src="${escapeAttr(saved.rel)}" alt="${escapeAttr(p.label)}" style="width:100%;height:auto;display:block;border-radius:8px;"></p>`;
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
  syncFromPaper();
  schedulePersist();
  const name = ui.tplname.value.trim() || "未命名模板";
  const list = loadTemplates();
  list.unshift({
    id: Date.now(), name,
    title: host.title || "",
    blocks: JSON.parse(JSON.stringify(host.blocks || [])),
  });
  saveTemplates(list);
  ui.modal.classList.remove("is-on");
  renderTemplateItems(ui.palette.querySelector(".wxa-group:last-child .wxa-items"));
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
  renderStyleControls();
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
  closeColorPicker(false);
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
