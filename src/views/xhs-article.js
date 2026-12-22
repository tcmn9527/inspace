/* xhs-article.js —— 小红书图文笔记的全屏读写层。
 *
 * 形态沿用 demo（demo/xhs-article）：左侧元素选区 + 中间笔记纸（3:4 封面、图集、
 * 标题、纯文本正文块、话题）+ 右侧发布检查 + 手机端笔记预览（阅读态）。
 *
 * 数据：整篇存在块对应的真实文件 files/*.xhsarticle 里（JSON），
 * 读写走通用的文件读写接口（canvas_file_body / canvas_file_write_back），
 * 不另开图片资源目录；每次编辑防抖写回，退出时强制落一次。
 * 画布卡片只看块上的轻量字段（title / coverHook / tone / imageCount / tagCount / charCount），
 * 由 syncItemFields() 写回。 */

import { ARTICLE_PLATFORMS } from "./article-platforms.js";

const XHS = ARTICLE_PLATFORMS.xhs;

const TONES = [
  { id: "rose", accent: "#ff3b5c", name: "玫红" },
  { id: "cream", accent: "#f2872f", name: "奶油" },
  { id: "mint", accent: "#16a673", name: "薄荷" },
  { id: "lemon", accent: "#e7a21a", name: "柠檬" },
  { id: "lilac", accent: "#7b5cff", name: "淡紫" },
  { id: "sky", accent: "#2e8fe8", name: "天蓝" },
];
const TONE_IDS = TONES.map((t) => t.id);

const ICONS = {
  exit: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4.5m0 0 4.2-4.2M4.5 10l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  eye: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10C4 6.8 6.8 5 10 5s6 1.8 7.8 5c-1.8 3.2-4.6 5-7.8 5s-6-1.8-7.8-5z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.2" fill="none" stroke="currentColor" stroke-width="1.35"/></svg>',
  edit: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 16.6l.9-3.5 9.1-9.1 2.7 2.7-9.1 9.1-3.6.8Z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M12.1 5.3l2.6 2.6" fill="none" stroke="currentColor" stroke-width="1.35"/></svg>',
  tpl: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.4" y="3.2" width="13.2" height="13.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6.6 7.4h6.8M6.6 10h6.8M6.6 12.6h4.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  copy: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.6" height="9.6" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M13 7V5.1c0-.9-.7-1.6-1.6-1.6H5.1C4.2 3.5 3.5 4.2 3.5 5.1v6.3c0 .9.7 1.6 1.6 1.6H7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
};

/* 元素选区（12 项，按 demo 的分类与默认文案） */
const PALETTE = [
  {
    title: "开头钩子",
    items: [
      { id: "pain", icon: "💭", ico: "ico-pink", name: "痛点开场", hint: "先戳中同一类人的烦恼", kind: "hook", label: "痛点开场", text: "是不是每次遇到「场景」，结果总是不尽如人意？先别急着怪自己，可能是方法用反了。" },
      { id: "anti", icon: "🙅", ico: "ico-pink", name: "反常识开场", hint: "先否定一个常见做法", kind: "hook", label: "反常识开场", text: "先别急着买买买！很多人第一次做「这件事」，第一步就做错了。" },
      { id: "scene", icon: "🌤", ico: "ico-amber", name: "场景代入", hint: "具体到时间 + 地点 + 动作", kind: "hook", label: "场景代入", text: "早上 7:30，地铁口的风一吹，刚收拾好的状态瞬间…" },
    ],
  },
  {
    title: "正文结构",
    items: [
      { id: "section", icon: "📌", ico: "ico-amber", name: "栏目标题", hint: "emoji + 短标题，当路标用", kind: "section", label: "小标题", text: "📌 先看重点" },
      { id: "list", icon: "✅", ico: "ico-green", name: "要点清单", hint: "3 条以内，短句分行", kind: "list", label: "要点清单", text: "✅ 要点一：……\n✅ 要点二：……\n✅ 要点三：……" },
      { id: "avoid", icon: "❌", ico: "ico-pink", name: "避雷提醒", hint: "先说不要做什么，收藏率高", kind: "avoid", label: "避雷提醒", text: "❌ 避雷一：……\n❌ 避雷二：……\n❌ 避雷三：……" },
      { id: "steps", icon: "①", ico: "ico-blue", name: "步骤拆解", hint: "①②③ 分步写，降低阅读门槛", kind: "steps", label: "步骤拆解", text: "① 第一步：……\n② 第二步：……\n③ 第三步：……" },
      { id: "divider", icon: "┈", ico: "ico-gray", name: "分隔线", hint: "大段落之间的呼吸感", kind: "divider", label: "分隔线", text: "┈┈┈┈┈┈┈┈┈┈" },
    ],
  },
  {
    title: "结尾互动",
    items: [
      { id: "summary", icon: "💡", ico: "ico-amber", name: "总结金句", hint: "一句话记住核心观点", kind: "summary", label: "总结金句", text: "💡 记住：把复杂的事讲简单，才是真正的干货。" },
      { id: "cta", icon: "💬", ico: "ico-blue", name: "互动引导", hint: "抛个问题，引导评论", kind: "cta", label: "互动引导", text: "你们还有哪些私藏技巧？评论区一起聊聊～" },
    ],
  },
  {
    title: "发布元素",
    items: [
      { id: "tags", icon: "#", ico: "ico-purple", name: "话题标签", hint: "3–5 个真实话题，最多 10 个", action: "tags" },
      { id: "image", icon: "▣", ico: "ico-green", name: "3:4 配图卡", hint: "加一张同比例配图，最多 18 张", action: "image" },
    ],
  },
];

const BANNED_WORDS = ["最", "第一", "100%", "百分百", "根治", "天花板", "闭眼入", "绝对", "全网最低", "yyds"];
const TPL_KEY = "inspace.xhs.templates";

let deps = {};
let root = null;
let ui = null;
let host = null;
let hostEl = null;
let work = null; // 当前正在编辑的笔记（内存对象）
let active = false;
let mode = "edit"; // edit | read
let body = null; // 文件基线：{ format, crlf, stamp }
let openingSeq = 0;
let saveTimer = 0;
let saving = false;
let selectedBlockId = null;
let palQuery = "";
let blockSeq = 0;
let liked = false;
let starred = false;
let toastTimer = 0;

/* ---------------- 数据形态 ---------------- */
const DEFAULT_IMAGES = () => [
  { kind: "cover", label: "封面", icon: "★", tone: "rose", heading: "", lines: [] },
];

export function defaultXhsArticle() {
  return {
    version: 1,
    title: "",
    coverHook: "",
    tone: "rose",
    blocks: [],
    tags: [],
    images: DEFAULT_IMAGES(),
  };
}

function clipTitle(text) {
  let out = "";
  let w = 0;
  for (const ch of String(text || "")) {
    const cw = /[\u0000-\u007f]/.test(ch) ? 0.5 : 1;
    if (w + cw > 20) break;
    out += ch;
    w += cw;
  }
  return out;
}

export function normalizeXhsArticle(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const blocks = (Array.isArray(src.blocks) ? src.blocks : [])
    .filter((b) => b && typeof b === "object")
    .map((b, i) => ({
      id: String(b.id || `b${i + 1}`),
      kind: String(b.kind || "body"),
      label: String(b.label || ""),
      text: String(b.text ?? ""),
    }));
  const tags = [];
  for (const raw of Array.isArray(src.tags) ? src.tags : []) {
    const tag = String(raw || "").trim().replace(/^#+/, "").replace(/\s+/g, "");
    if (!tag || tag.length > 20 || tags.includes(tag)) continue;
    tags.push(tag);
    if (tags.length >= 10) break;
  }
  const rawImages = (Array.isArray(src.images) ? src.images : []).filter((img) => img && typeof img === "object");
  const images = rawImages.slice(0, 18).map((img, i) => ({
    kind: String(img.kind || (i === 0 ? "cover" : "free")),
    label: String(img.label || (i === 0 ? "封面" : "配图")),
    icon: String(img.icon || (i === 0 ? "★" : "▣")),
    tone: TONE_IDS.includes(img.tone) ? img.tone : "sky",
    heading: String(img.heading || ""),
    lines: Array.isArray(img.lines) ? img.lines.map((l) => String(l)) : [],
  }));
  if (!images.length) images.push(...DEFAULT_IMAGES());
  images[0] = {
    ...images[0],
    kind: "cover",
    label: "封面",
    icon: "★",
    tone: TONE_IDS.includes(src.tone) ? src.tone : "rose",
  };
  return {
    version: 1,
    title: clipTitle(String(src.title || "")),
    coverHook: String(src.coverHook ?? ""),
    tone: TONE_IDS.includes(src.tone) ? src.tone : "rose",
    blocks,
    tags,
    images,
  };
}

/* ---------------- 轻量计算 ---------------- */
function bodyPlain(a) {
  return a.blocks.map((b) => b.text).join("\n").trim();
}
function bodyChars(a) {
  return [...bodyPlain(a).replace(/\s/g, "")].length;
}
function titleWeight(text) {
  let n = 0;
  for (const ch of String(text || "")) n += /[\u0000-\u007f]/.test(ch) ? 0.5 : 1;
  return n;
}
function fmtWeight(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
function esc(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function blkLabel(b) {
  return b.label || b.kind || "正文";
}

/* 把块上的轻量字段同步成画布卡片要读的数据 */
function syncItemFields(item, data) {
  if (!item || !data) return;
  item.title = data.title.trim();
  item.coverHook = data.coverHook;
  item.tone = data.tone;
  item.imageCount = data.images.length;
  item.tagCount = data.tags.length;
  item.charCount = bodyChars(data);
  /* 卡片下方按头条/公众号「标题 + 摘要 + 字数/段数」格式，摘要取正文第一段、段数取正文块数 */
  item.excerpt = (data.blocks[0]?.text || "").trim();
  item.wordCount = bodyChars(data);
  item.paraCount = data.blocks.length;
}

/* ---------------- 构建 DOM ---------------- */
function ensureRoot() {
  if (root) return true;
  root = document.createElement("div");
  root.id = "xhs-root";
  root.className = "xhs-root";
  root.hidden = true;
  root.innerHTML = `
    <div class="palette" aria-label="元素选区">
      <div class="pal-head">
        <span>元素</span>
        <span class="pal-sub">小红书笔记</span>
      </div>
      <label class="pal-search">
        <span class="pal-search-ic" aria-hidden="true">⌕</span>
        <input type="text" data-role="pal-search" placeholder="搜索元素，如 标题 / 避雷 / 互动" spellcheck="false">
        <button type="button" class="pal-clear" data-role="pal-clear" aria-label="清除搜索" hidden>×</button>
      </label>
      <div class="pal-body" data-role="pal-body"></div>
      <div class="pal-foot"><span>点元素插入到当前块下方</span></div>
    </div>

    <main class="stage">
      <div class="stage-edit" data-role="stage-edit">
        <div class="paper" data-role="paper">
          <div class="paper-top">
            <span class="paper-kicker">小红书图文笔记</span>
            <span class="save-state" data-role="save-state"><i></i>已自动保存</span>
          </div>

          <div class="cover-row">
            <div class="cover-card tone-rose" data-role="cover-card">
              <span class="cover-chip">封面 · 3:4</span>
              <div class="cover-hook" data-role="cover-hook" contenteditable="true" spellcheck="false"></div>
              <span class="cover-mark">小红书</span>
            </div>
            <div class="shots-col">
              <div class="shots-head">
                <span>图集</span>
                <span class="shots-count" data-role="shots-count">1 / 18</span>
              </div>
              <div class="shots-grid" data-role="shots-grid"></div>
              <div class="shots-hint">同一比例 3:4 · 建议 6–9 张</div>
              <button type="button" class="tone-btn" data-role="tone-btn">
                <span class="tone-dot" data-role="tone-dot"></span>换封面配色
              </button>
            </div>
          </div>

          <div class="title-field">
            <input type="text" data-role="title" placeholder="写一个抓人的标题（20 字以内）" spellcheck="false" autocomplete="off">
            <span class="title-count" data-role="title-count">0 / 20</span>
          </div>
          <div class="title-tip">建议 15–20 字，前 12 字放搜索关键词；信息流里大约只露出前 15–16 字。</div>

          <div class="blocks" data-role="blocks"></div>

          <div class="tags-box" data-role="tags-box">
            <div class="tags-head">
              <span>话题</span>
              <span class="tags-count" data-role="tags-count">0 / 10</span>
            </div>
            <div class="tags-list" data-role="tags-list"></div>
            <input type="text" class="tag-input" data-role="tag-input" placeholder="输入话题后回车添加，建议 3–5 个真实话题" spellcheck="false" autocomplete="off">
          </div>

          <div class="paper-foot">正文是纯文本：用 emoji、短段落和分隔线做层次，别写 Markdown 符号。</div>
        </div>

        <div class="blockbar" data-role="blockbar" hidden>
          <span class="blockbar-kind" data-role="blockbar-kind">正文</span>
          <button type="button" data-bact="up" title="上移">↑ 上移</button>
          <button type="button" data-bact="down" title="下移">↓ 下移</button>
          <button type="button" data-bact="del" class="danger" title="删除">删除</button>
        </div>
      </div>

      <div class="stage-read" data-role="stage-read" hidden>
        <div class="phone">
          <div class="phone-head">
            <button type="button" class="ph-icon" aria-label="返回" tabindex="-1">‹</button>
            <span class="ph-avatar">茶</span>
            <span class="ph-user">笔记预览</span>
            <button type="button" class="ph-follow" tabindex="-1">关注</button>
            <button type="button" class="ph-icon ph-more" aria-label="更多" tabindex="-1">⋯</button>
          </div>
          <div class="phone-scroll" data-role="phone-scroll">
            <div class="ph-media" data-role="ph-media"></div>
            <div class="ph-body">
              <div class="ph-title" data-role="ph-title"></div>
              <div class="ph-text" data-role="ph-text"></div>
              <div class="ph-tags" data-role="ph-tags"></div>
              <div class="ph-meta">编辑于 刚刚 · 上海</div>
              <div class="ph-rule"></div>
              <div class="ph-comments">
                <div class="ph-comments-head">共 486 条评论</div>
                <div class="ph-comment"><span class="c-av c-av-1">M</span><span><b>momo：</b>求同款！</span></div>
                <div class="ph-comment"><span class="c-av c-av-2">柠</span><span><b>小柠檬：</b>亲测第 2 步真的有用！</span></div>
                <div class="ph-comment"><span class="c-av c-av-3">七</span><span><b>七七：</b>已收藏，明天就试～</span></div>
              </div>
            </div>
          </div>
          <div class="phone-foot">
            <div class="ph-input">说点什么...</div>
            <button type="button" class="ph-act" data-role="ph-like" aria-label="点赞">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16.4 8.8 15.3C4.6 11.5 2 9.2 2 6.3 2 4 3.8 2.2 6.1 2.2c1.3 0 2.6.6 3.5 1.6l.4.5.4-.5c.9-1 2.2-1.6 3.5-1.6C16.2 2.2 18 4 18 6.3c0 2.9-2.6 5.2-6.8 9l-1.2 1.1Z"/></svg>
              <span data-role="like-count">1.2万</span>
            </button>
            <button type="button" class="ph-act" data-role="ph-star" aria-label="收藏">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.4l2.3 4.7 5.2.8-3.8 3.7.9 5.2L10 14.3l-4.6 2.5.9-5.2L2.5 7.9l5.2-.8L10 2.4Z"/></svg>
              <span data-role="star-count">3826</span>
            </button>
            <button type="button" class="ph-act" data-role="ph-comment" aria-label="评论">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4.2h14v10.2H8.6L4.6 17v-2.6H3V4.2Z"/></svg>
              <span>486</span>
            </button>
          </div>
        </div>
      </div>

      <div class="tools" role="toolbar" aria-label="文章工具">
        <button type="button" class="tool tool-exit" data-act="exit" title="返回画布" aria-label="返回画布">${ICONS.exit}</button>
        <span class="tool-sep"></span>
        <button type="button" class="tool" data-act="mode" data-role="mode-btn" title="手机预览" aria-label="手机预览">${ICONS.eye}</button>
        <span class="tool-sep"></span>
        <button type="button" class="tool" data-act="tpl" title="存为模板" aria-label="存为模板">${ICONS.tpl}</button>
        <button type="button" class="tool" data-act="copy" title="复制笔记文案" aria-label="复制笔记文案">${ICONS.copy}</button>
      </div>
    </main>

    <aside class="checks" aria-label="发布检查">
      <div class="checks-head">
        <div>
          <div class="checks-title">发布检查</div>
          <div class="checks-sub">小红书图文笔记 · 实时校验</div>
        </div>
        <span class="checks-pill" data-role="checks-pill">检查中</span>
      </div>
      <div class="checks-list" data-role="checks-list"></div>
      <div class="checks-foot">硬性规则：标题 20 字、正文 1000 字、图片 18 张、话题 10 个；其余为常见运营建议。</div>
    </aside>

    <div class="xhs-toast" data-role="toast" role="status" aria-live="polite"></div>
  `;

  const q = (role) => root.querySelector(`[data-role="${role}"]`);
  ui = {
    palSearch: q("pal-search"),
    palClear: q("pal-clear"),
    palBody: q("pal-body"),
    stageEdit: q("stage-edit"),
    stageRead: q("stage-read"),
    paper: q("paper"),
    saveState: q("save-state"),
    coverCard: q("cover-card"),
    coverHook: q("cover-hook"),
    shotsCount: q("shots-count"),
    shotsGrid: q("shots-grid"),
    toneBtn: q("tone-btn"),
    toneDot: q("tone-dot"),
    title: q("title"),
    titleCount: q("title-count"),
    blocks: q("blocks"),
    tagsBox: q("tags-box"),
    tagsCount: q("tags-count"),
    tagsList: q("tags-list"),
    tagInput: q("tag-input"),
    blockbar: q("blockbar"),
    blockbarKind: q("blockbar-kind"),
    phoneScroll: q("phone-scroll"),
    phMedia: q("ph-media"),
    phTitle: q("ph-title"),
    phText: q("ph-text"),
    phTags: q("ph-tags"),
    phLike: q("ph-like"),
    phStar: q("ph-star"),
    modeBtn: q("mode-btn"),
    checksPill: q("checks-pill"),
    checksList: q("checks-list"),
    toast: q("toast"),
  };
  (document.querySelector(".canvas-content") || document.querySelector(".canvas-main") || document.body).append(root);
  bindEvents();
  return true;
}

/* ---------------- 提示 ---------------- */
function showToast(text, ms = 2000) {
  if (!ui) return;
  ui.toast.textContent = text;
  ui.toast.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove("is-show"), ms);
}

/* ---------------- 元素选区 ---------------- */
function templateList() {
  try {
    const raw = JSON.parse(localStorage.getItem(TPL_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((t) => t && typeof t === "object" && t.data) : [];
  } catch {
    return [];
  }
}

function renderPalette() {
  if (!ui) return;
  const q = palQuery.trim().toLowerCase();
  const groups = PALETTE.map((g) => {
    const items = g.items.filter((it) => !q || `${g.title} ${it.name} ${it.hint}`.toLowerCase().includes(q));
    if (!items.length) return "";
    return `
      <div class="pal-group">
        <div class="pal-group-title">${g.title}</div>
        ${items.map((it) => `
          <button type="button" class="pal-item" data-pal="${it.id}">
            <span class="pal-ico ${it.ico}">${it.icon}</span>
            <span class="pal-txt"><span class="pal-name">${it.name}</span><span class="pal-hint">${it.hint}</span></span>
          </button>`).join("")}
      </div>`;
  }).join("");
  const tpls = templateList()
    .filter((t) => !q || String(t.name || "").toLowerCase().includes(q))
    .map((t, i) => `
      <button type="button" class="pal-item" data-tpl="${i}">
        <span class="pal-ico ico-purple">★</span>
        <span class="pal-txt"><span class="pal-name">${esc(t.name || "模板")}</span><span class="pal-hint">点击套用整篇模板</span></span>
      </button>`).join("");
  const tplGroup = tpls ? `<div class="pal-group"><div class="pal-group-title">我的模板</div>${tpls}</div>` : "";
  ui.palBody.innerHTML = (groups + tplGroup) || '<div class="pal-empty">没有匹配的元素，换个关键词试试</div>';
}

/* ---------------- 图集 / 封面 ---------------- */
function slideMeta(img, idx) {
  if (idx === 0) return { icon: "★", label: "封面" };
  if (img.kind && img.kind !== "cover") return { icon: img.icon || "▣", label: (img.label || "配图").replace(/\n/g, " ") };
  return { icon: img.icon || "▣", label: img.label || "配图" };
}

function renderShots() {
  if (!work) return;
  const a = work;
  ui.shotsCount.textContent = `${a.images.length} / 18`;
  const tiles = a.images.map((img, idx) => {
    const meta = slideMeta(img, idx);
    const tone = idx === 0 ? a.tone : img.tone || "sky";
    const cur = idx === (a.slide || 0);
    return `
      <button type="button" class="shot tone-${tone}${cur ? " is-current" : ""}" data-slide="${idx}" title="第 ${idx + 1} 张 · ${esc(meta.label)}">
        <span class="sh-num">${idx + 1}</span>
        <span class="sh-ico">${meta.icon}</span>
        <span class="sh-label">${esc(img.label || "配图")}</span>
      </button>`;
  }).join("");
  const add = a.images.length < 18 ? '<button type="button" class="shot shot-add" data-role="add-shot" title="添加 3:4 配图卡">＋</button>' : "";
  ui.shotsGrid.innerHTML = tiles + add;
}

function addShot() {
  if (!work) return;
  if (work.images.length >= 18) {
    showToast("小红书图片最多 18 张（实况与静态合计）");
    return;
  }
  const tonePool = ["cream", "mint", "lemon", "lilac", "sky", "rose"];
  const tone = tonePool[(work.images.length - 1) % tonePool.length];
  work.images.push({
    kind: "free",
    label: "配图",
    icon: "▣",
    tone,
    heading: "配图标题\n写一句重点",
    lines: ["补充说明文字", "保持同一比例 3:4"],
  });
  work.slide = work.images.length - 1;
  renderShots();
  updateOutputs();
  showToast("已添加 3:4 配图卡（建议 6–9 张）");
  requestAnimationFrame(() => { ui.shotsGrid.scrollTop = ui.shotsGrid.scrollHeight; });
}

/* ---------------- 正文块 ---------------- */
function renderBlocks() {
  if (!work) return;
  const a = work;
  ui.blocks.innerHTML = "";
  if (!a.blocks.length) {
    const empty = document.createElement("div");
    empty.className = "empty-paper";
    empty.textContent = "还没有正文内容 · 从左侧点一个元素插入，或直接在这里点一下开始写";
    ui.blocks.append(empty);
    ui.blockbar.hidden = true;
    return;
  }
  for (const b of a.blocks) {
    const wrap = document.createElement("div");
    wrap.className = "blk-wrap" + (b.id === selectedBlockId ? " is-selected" : "");
    wrap.dataset.id = b.id;

    const kind = document.createElement("span");
    kind.className = "blk-kind";
    kind.textContent = blkLabel(b);
    kind.setAttribute("aria-hidden", "true");

    const el = document.createElement("div");
    el.className = "xhs-blk" + (b.id === selectedBlockId ? " is-selected" : "");
    el.dataset.id = b.id;
    el.dataset.kind = b.kind || "body";
    el.contentEditable = "true";
    el.spellcheck = false;
    el.textContent = b.text;
    el.addEventListener("focus", () => selectBlock(b.id));
    el.addEventListener("click", () => selectBlock(b.id));
    el.addEventListener("input", () => {
      const target = work?.blocks.find((x) => x.id === b.id);
      if (!target) return;
      target.text = el.innerText.replace(/\u00a0/g, " ").replace(/\n$/, "");
      updateOutputs();
      scheduleSave();
    });
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      document.execCommand("insertText", false, "\n");
    });
    wrap.append(kind, el);
    ui.blocks.append(wrap);
  }
  syncBlockSelection();
}

function selectBlock(id) {
  if (selectedBlockId === id) {
    syncBlockSelection();
    return;
  }
  selectedBlockId = id;
  syncBlockSelection();
}

function syncBlockSelection() {
  if (!work) return;
  for (const wrap of ui.blocks.querySelectorAll(".blk-wrap")) {
    const on = wrap.dataset.id === selectedBlockId;
    wrap.classList.toggle("is-selected", on);
    wrap.querySelector(".xhs-blk")?.classList.toggle("is-selected", on);
  }
  const cur = work.blocks.find((b) => b.id === selectedBlockId);
  if (cur) {
    ui.blockbarKind.textContent = blkLabel(cur);
    ui.blockbar.hidden = false;
  } else {
    ui.blockbar.hidden = true;
  }
}

function placeCaretAtEnd(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  if (!sel) return;
  sel.removeAllRanges();
  sel.addRange(range);
}

function insertBlockFromPalette(item) {
  if (!work) return;
  blockSeq += 1;
  const id = `b${blockSeq}`;
  const block = { id, kind: item.kind || "body", label: item.label || item.name, text: item.text || "" };
  let at = work.blocks.length;
  if (selectedBlockId) {
    const cur = work.blocks.findIndex((b) => b.id === selectedBlockId);
    if (cur >= 0) at = cur + 1;
  }
  work.blocks.splice(at, 0, block);
  selectedBlockId = id;
  renderBlocks();
  updateOutputs();
  scheduleSave();
  requestAnimationFrame(() => {
    const el = ui.blocks.querySelector(`.xhs-blk[data-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    el.focus();
    placeCaretAtEnd(el);
    syncBlockSelection();
  });
}

/* ---------------- 话题 ---------------- */
function renderTags() {
  if (!work) return;
  const a = work;
  ui.tagsCount.textContent = `${a.tags.length} / 10`;
  ui.tagsList.innerHTML = a.tags
    .map((t, i) => `<span class="tag-chip">#${esc(t)}<button type="button" data-tag-del="${i}" title="移除话题" aria-label="移除话题 ${esc(t)}">×</button></span>`)
    .join("");
}

function addTag(raw) {
  if (!work) return;
  const tag = String(raw || "").trim().replace(/^#+/, "").replace(/\s+/g, "");
  if (!tag) return;
  if (work.tags.length >= 10) {
    showToast("最多 10 个话题，建议保留 3–5 个精准话题");
    return;
  }
  if (work.tags.includes(tag)) {
    showToast(`话题 #${tag} 已经添加过了`);
    return;
  }
  if (tag.length > 20) {
    showToast("话题名称太长，换成更短、用户会搜的说法");
    return;
  }
  work.tags.push(tag);
  renderTags();
  updateOutputs();
  scheduleSave();
  ui.tagInput.value = "";
}

/* ---------------- 发布检查 ---------------- */
function buildChecks(a) {
  const title = a.title.trim();
  const tw = titleWeight(title);
  const plain = bodyPlain(a);
  const chars = [...plain.replace(/\s/g, "")].length;
  const tagN = a.tags.length;
  const imgN = a.images.length;
  const coverLen = [...a.coverHook.replace(/\s/g, "")].length;
  const allText = `${title} ${plain} ${a.coverHook} ${a.tags.join(" ")}`;
  const emojis = new Set(allText.match(/\p{Extended_Pictographic}/gu) || []);
  const hits = BANNED_WORDS.filter((w) => allText.includes(w));
  const longest = a.blocks.reduce((m, b) => Math.max(m, [...b.text.replace(/\s/g, "")].length), 0);
  const rows = [];

  if (!title) {
    rows.push({ name: "标题", val: "0 / 20 字", st: "bad", hint: "还没写标题。上限 20 字，英文和数字按半个字计。" });
  } else if (tw < 12) {
    rows.push({ name: "标题", val: `${fmtWeight(tw)} / 20 字`, st: "warn", hint: "偏短，建议 15–20 字；把人群 / 场景 / 关键词放在前 12 字。" });
  } else {
    rows.push({ name: "标题", val: `${fmtWeight(tw)} / 20 字`, st: "ok", hint: "长度合适。前 12 字放搜索关键词，信息流里大约只露出前 15–16 字。" });
  }

  if (!chars) {
    rows.push({ name: "正文", val: "0 / 1000 字", st: "bad", hint: "还没有正文内容，可从左侧元素选区插入或直接写。" });
  } else if (chars > 1000) {
    rows.push({ name: "正文", val: `${chars} / 1000 字`, st: "bad", hint: `已超出 ${chars - 1000} 字，小红书图文笔记正文上限 1000 字符。` });
  } else if (chars < 80) {
    rows.push({ name: "正文", val: `${chars} / 1000 字`, st: "warn", hint: "偏短，官方建议至少 80 字，600 字左右阅读体验更好。" });
  } else {
    rows.push({ name: "正文", val: `${chars} / 1000 字`, st: "ok", hint: "篇幅合适。短段落 + 空行 + emoji 就是小红书的排版层次。" });
  }

  if (tagN < 2) {
    rows.push({ name: "话题", val: `${tagN} / 10 个`, st: "warn", hint: "建议 3–5 个真实话题：1–3 个大流量词 + 2–4 个精准长尾词。" });
  } else if (tagN > 6) {
    rows.push({ name: "话题", val: `${tagN} / 10 个`, st: "warn", hint: "话题偏多，3–5 个精准话题就够；上限 10 个，记得选真实话题页。" });
  } else {
    rows.push({ name: "话题", val: `${tagN} / 10 个`, st: "ok", hint: "数量合适（建议 3–5 个），发布时要点选真实话题页。" });
  }

  if (imgN < 6) {
    rows.push({ name: "配图", val: `${imgN} / 18 张`, st: "warn", hint: "建议 6–9 张同一比例的 3:4 竖图；首图就是封面，上限 18 张。" });
  } else {
    rows.push({ name: "配图", val: `${imgN} / 18 张`, st: "ok", hint: imgN > 9 ? "已超过建议的 6–9 张，仍在上限 18 张内；整组保持 3:4。" : "数量合适（6–9 张）。整组保持 3:4，色调和字体尽量统一。" });
  }

  if (!coverLen) {
    rows.push({ name: "封面", val: "未填写", st: "warn", hint: "封面大字建议 3–7 字，最多 10 字；底部 15% 留给用户名和标题。" });
  } else if (coverLen > 10) {
    rows.push({ name: "封面", val: `${coverLen} 字`, st: "warn", hint: "封面文案偏长，建议 3–7 字、最多 1–2 行，字号要大。" });
  } else {
    rows.push({ name: "封面", val: `3:4 · ${coverLen} 字`, st: "ok", hint: "3:4 竖版（1080×1440），大字 3–7 字为佳；主体居中偏上，底部留空。" });
  }

  if (hits.length) {
    rows.push({ name: "违禁词", val: `${hits.length} 个`, st: "bad", hint: `发现「${hits.join("」「")}」等绝对化 / 夸大用语，容易被限流，换种真实说法。` });
  } else {
    rows.push({ name: "违禁词", val: "0 个", st: "ok", hint: "未发现绝对化用语（如 最 / 第一 / 100% / 根治 / 闭眼入）。" });
  }

  if (emojis.size > 5) {
    rows.push({ name: "Emoji", val: `${emojis.size} 种`, st: "warn", hint: "整篇 emoji 建议不超过 5 种，每 2–3 段放 1 个相关表情做路标。" });
  } else {
    rows.push({ name: "Emoji", val: `${emojis.size} 种`, st: "ok", hint: emojis.size ? "种类适中，用固定符号 + 空行做小标题，别整篇数字硬怼。" : "未用 emoji，可用 ✅ 📌 💡 当路标，比 Markdown 符号更小红书。" });
  }

  if (a.blocks.length) {
    if (longest > 110) {
      rows.push({ name: "段落", val: `最长 ${longest} 字`, st: "warn", hint: "有一段偏长。手机端每段 ≤3 行最好读，用空行或分隔线拆一下。" });
    } else {
      rows.push({ name: "段落", val: `最长 ${longest} 字`, st: "ok", hint: "段落简短，适合手机阅读；重点句单独成段更醒目。" });
    }
  }

  const bad = rows.filter((r) => r.st === "bad").length;
  const warn = rows.filter((r) => r.st === "warn").length;
  const pill = bad ? { text: `${bad} 项需修改`, cls: "is-bad" } : warn ? { text: `${warn} 项建议`, cls: "is-warn" } : { text: "全部通过", cls: "" };
  return { rows, pill };
}

function renderChecks() {
  if (!work) return;
  const { rows, pill } = buildChecks(work);
  ui.checksPill.textContent = pill.text;
  ui.checksPill.className = `checks-pill ${pill.cls}`.trim();
  ui.checksList.innerHTML = rows.map((r) => `
    <div class="check-row is-${r.st}">
      <span class="check-dot"></span>
      <div class="check-main">
        <div class="check-top"><span class="check-name">${r.name}</span><span class="check-val">${esc(r.val)}</span></div>
        <div class="check-hint">${esc(r.hint)}</div>
      </div>
    </div>`).join("");
}

/* ---------------- 手机预览 ---------------- */
function currentSlideData(a, idx) {
  const i = Math.max(0, Math.min(idx, a.images.length - 1));
  if (i === 0) {
    return { ...a.images[0], kind: "cover", tone: a.tone, heading: a.coverHook.trim() || "未命名\n笔记" };
  }
  const img = a.images[i] || {};
  return { ...img, tone: img.tone || "sky", heading: img.heading || "配图标题", lines: img.lines || [], label: img.label || "配图" };
}

function phoneSlideHTML(a, idx) {
  const s = currentSlideData(a, idx);
  const isCover = idx === 0;
  const title = s.heading;
  return `
    <div class="ph-slide tone-${s.tone}${isCover ? " is-cover" : ""}">
      <span class="s-kicker">${isCover ? "小红书 · 图文笔记" : esc(String(s.label || "配图").replace(/\n/g, " "))}</span>
      <div class="s-title">${esc(title)}</div>
      ${s.lines && s.lines.length ? `<div class="s-lines">${s.lines.map((l) => `<span class="s-line">${esc(l)}</span>`).join("")}</div>` : ""}
      ${isCover ? '<span class="s-mark">小红书</span>' : ""}
    </div>`;
}

function renderPhone() {
  if (!work) return;
  const a = work;
  const total = a.images.length;
  const cur = Math.max(0, Math.min(Number(a.slide) || 0, total - 1));
  a.slide = cur;
  ui.phMedia.innerHTML =
    phoneSlideHTML(a, cur) +
    `<span class="ph-count">${cur + 1}/${total}</span>` +
    '<button type="button" class="ph-arrow prev" data-slide-step="-1" aria-label="上一张">‹</button>' +
    '<button type="button" class="ph-arrow next" data-slide-step="1" aria-label="下一张">›</button>' +
    `<div class="ph-dots">${a.images.map((_, i) => `<button type="button" class="ph-dot${i === cur ? " is-on" : ""}" data-slide-dot="${i}" aria-label="第 ${i + 1} 张"></button>`).join("")}</div>`;
  ui.phTitle.textContent = a.title.trim() || "未命名笔记";
  ui.phText.textContent = bodyPlain(a) || "还没有正文内容，回到编辑态从左侧元素选区插入内容吧。";
  ui.phTags.innerHTML = a.tags.map((t) => `<span class="ph-tag">#${esc(t)}</span>`).join("");
  ui.phTags.hidden = !a.tags.length;
}

/* ---------------- 联动更新 ---------------- */
function updateOutputs() {
  if (!work) return;
  const a = work;
  const tw = titleWeight(a.title.trim());
  ui.titleCount.textContent = `${fmtWeight(tw)} / 20`;
  ui.titleCount.classList.toggle("is-near", tw >= 16 && tw <= 20);
  ui.titleCount.classList.toggle("is-over", tw > 20);
  const activeTone = TONES.find((t) => t.id === a.tone) || TONES[0];
  ui.toneDot.style.background = activeTone.accent;
  ui.shotsCount.textContent = `${a.images.length} / 18`;
  ui.tagsCount.textContent = `${a.tags.length} / 10`;
  renderChecks();
  if (host) syncItemFields(host, a);
  if (mode === "read") renderPhone();
}

/* ---------------- 编辑态 ↔ 手机预览 ---------------- */
function setMode(reading) {
  if (!ui) return;
  mode = reading ? "read" : "edit";
  root.classList.toggle("is-reading", reading);
  ui.stageEdit.hidden = reading;
  ui.stageRead.hidden = !reading;
  if (ui.modeBtn) {
    ui.modeBtn.innerHTML = reading ? ICONS.edit : ICONS.eye;
    const tip = reading ? "返回编辑" : "手机预览";
    ui.modeBtn.title = tip;
    ui.modeBtn.setAttribute("aria-label", tip);
  }
  if (reading) {
    if (work) work.slide = 0;
    renderPhone();
    ui.phoneScroll.scrollTop = 0;
  } else {
    syncBlockSelection();
  }
}

function fillEditor() {
  if (!work) return;
  const a = work;
  ui.title.value = a.title;
  ui.coverHook.textContent = a.coverHook;
  ui.coverCard.className = `cover-card tone-${a.tone}`;
  ui.tagInput.value = "";
  renderShots();
  renderBlocks();
  renderTags();
  renderPalette();
  updateOutputs();
}

/* ---------------- 写盘 ---------------- */
function setSaveState(text, cls) {
  if (!ui?.saveState) return;
  ui.saveState.innerHTML = `<i></i>${esc(text)}`;
  ui.saveState.classList.toggle("is-saving", cls === "saving");
  ui.saveState.classList.toggle("is-error", cls === "error");
}

function scheduleSave() {
  if (!host || !work) return;
  setSaveState("保存中…", "saving");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveArticle(false), 700);
}

async function saveArticle(force = false) {
  const item = host;
  const data = work;
  if (!item || !data || !deps.writeFileBack) return;
  clearTimeout(saveTimer);
  const canvasId = deps.canvasIdOf?.();
  if (!canvasId) return;
  if (!item.src) return;
  saving = true;
  try {
    const text = JSON.stringify(data);
    let res = await deps.writeFileBack(canvasId, item.id, text, body || { format: "utf8", crlf: false, stamp: "" }, force);
    if (res?.conflict && !force) {
      body = { ...(body || { format: "utf8", crlf: false, stamp: "" }), stamp: res.stamp || "" };
      res = await deps.writeFileBack(canvasId, item.id, text, body, true);
    }
    if (Number.isFinite(res?.size)) item.size = res.size;
    if (res?.stamp) body = { ...(body || { format: "utf8", crlf: false, stamp: "" }), stamp: res.stamp };
    if (host === item && work === data) {
      syncItemFields(item, data);
      deps.scheduleItemsSave?.();
      setSaveState("已自动保存");
    }
  } catch (err) {
    console.warn("[xhs-article] 写回文件失败", err);
    if (host === item) setSaveState("保存失败", "error");
  } finally {
    saving = false;
  }
}

/* ---------------- 模板 / 复制 ---------------- */
async function saveTemplate() {
  if (!work) return;
  const name = work.title.trim() || "未命名笔记";
  const snapshot = JSON.parse(JSON.stringify(work));
  delete snapshot.slide;
  const list = templateList();
  const existing = list.findIndex((t) => t.name === name);
  const entry = { name, savedAt: Date.now(), data: snapshot };
  if (existing >= 0) list[existing] = entry;
  else list.unshift(entry);
  try {
    localStorage.setItem(TPL_KEY, JSON.stringify(list.slice(0, 30)));
    renderPalette();
    showToast(`已存为模板「${name}」· 可在左侧「我的模板」套用`);
  } catch {
    showToast("模板保存失败");
  }
}

function applyTemplate(index) {
  const tpl = templateList()[index];
  if (!tpl?.data) return;
  const next = normalizeXhsArticle(tpl.data);
  next.slide = 0;
  work = next;
  selectedBlockId = null;
  fillEditor();
  scheduleSave();
  showToast(`已套用模板「${tpl.name || "模板"}」`);
}

async function copyNoteText() {
  if (!work) return;
  const title = work.title.trim() || "未命名笔记";
  const bodyText = bodyPlain(work);
  const tags = work.tags.map((t) => `#${t}`).join(" ");
  const text = [title, "", bodyText, "", tags].filter((line, i, arr) => line !== "" || (i > 0 && arr[i - 1] !== "")).join("\n").trim();
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch { /* 退回 execCommand */ }
  if (!ok) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;left:-9999px;top:0;";
      document.body.append(ta);
      ta.select();
      ok = document.execCommand("copy");
      ta.remove();
    } catch { /* ignore */ }
  }
  showToast(ok ? "已复制笔记文案（标题 + 正文 + 话题）" : "文案已生成，但浏览器未允许写剪贴板");
}

/* ---------------- 事件绑定 ---------------- */
function bindEvents() {
  ui.palSearch.addEventListener("input", () => {
    palQuery = ui.palSearch.value;
    ui.palClear.hidden = !palQuery;
    renderPalette();
  });
  ui.palClear.addEventListener("click", () => {
    ui.palSearch.value = "";
    palQuery = "";
    ui.palClear.hidden = true;
    renderPalette();
    ui.palSearch.focus();
  });
  ui.palBody.addEventListener("click", (e) => {
    const tplBtn = e.target.closest("[data-tpl]");
    if (tplBtn) {
      applyTemplate(Number(tplBtn.dataset.tpl));
      return;
    }
    const btn = e.target.closest("[data-pal]");
    if (!btn) return;
    const item = PALETTE.flatMap((g) => g.items).find((x) => x.id === btn.dataset.pal);
    if (!item) return;
    if (item.action === "tags") {
      ui.tagsBox.scrollIntoView({ block: "center", behavior: "smooth" });
      ui.tagsBox.classList.remove("is-pulse");
      void ui.tagsBox.offsetWidth;
      ui.tagsBox.classList.add("is-pulse");
      ui.tagInput.focus();
      showToast("在下方输入话题后回车添加（建议 3–5 个真实话题）");
      return;
    }
    if (item.action === "image") {
      addShot();
      scheduleSave();
      return;
    }
    insertBlockFromPalette(item);
  });

  /* 封面 / 图集 */
  ui.shotsGrid.addEventListener("click", (e) => {
    if (e.target.closest('[data-role="add-shot"]')) {
      addShot();
      scheduleSave();
      return;
    }
    const shot = e.target.closest("[data-slide]");
    if (!shot || !work) return;
    work.slide = Number(shot.dataset.slide) || 0;
    renderShots();
    if (mode === "read") renderPhone();
  });
  ui.toneBtn.addEventListener("click", () => {
    if (!work) return;
    const idx = TONES.findIndex((t) => t.id === work.tone);
    const next = TONES[(idx + 1) % TONES.length];
    work.tone = next.id;
    work.images[0].tone = next.id;
    ui.coverCard.className = `cover-card tone-${work.tone}`;
    renderShots();
    updateOutputs();
    scheduleSave();
    if (mode === "read") renderPhone();
    showToast("已切换封面配色，手机预览同步生效");
  });
  ui.coverHook.addEventListener("input", () => {
    if (!work) return;
    work.coverHook = ui.coverHook.innerText.replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n");
    updateOutputs();
    scheduleSave();
  });
  ui.coverHook.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    document.execCommand("insertText", false, "\n");
  });

  /* 标题 */
  ui.title.addEventListener("input", () => {
    if (!work) return;
    if (titleWeight(ui.title.value) > 20) ui.title.value = clipTitle(ui.title.value);
    work.title = ui.title.value;
    updateOutputs();
    scheduleSave();
  });
  ui.title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      ui.title.blur();
    }
  });

  /* 块操作条 */
  ui.blockbar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-bact]");
    if (!btn || !work || !selectedBlockId) return;
    const idx = work.blocks.findIndex((b) => b.id === selectedBlockId);
    if (idx < 0) return;
    const act = btn.dataset.bact;
    if (act === "up" && idx > 0) {
      [work.blocks[idx - 1], work.blocks[idx]] = [work.blocks[idx], work.blocks[idx - 1]];
      renderBlocks();
      updateOutputs();
      scheduleSave();
    } else if (act === "down" && idx < work.blocks.length - 1) {
      [work.blocks[idx + 1], work.blocks[idx]] = [work.blocks[idx], work.blocks[idx + 1]];
      renderBlocks();
      updateOutputs();
      scheduleSave();
    } else if (act === "del") {
      work.blocks.splice(idx, 1);
      selectedBlockId = null;
      renderBlocks();
      updateOutputs();
      scheduleSave();
      showToast("已删除该块");
    }
  });
  /* 空正文时点空白处直接开始写：补一个正文块 */
  ui.blocks.addEventListener("click", (e) => {
    if (!work || !e.target.closest(".empty-paper")) return;
    insertBlockFromPalette({ kind: "body", label: "正文", text: "" });
  });

  /* 话题 */
  ui.tagsList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tag-del]");
    if (!btn || !work) return;
    work.tags.splice(Number(btn.dataset.tagDel), 1);
    renderTags();
    updateOutputs();
    scheduleSave();
  });
  ui.tagInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "," || e.key === "，") {
      e.preventDefault();
      addTag(ui.tagInput.value);
    } else if (e.key === "Backspace" && !ui.tagInput.value && work?.tags.length) {
      work.tags.pop();
      renderTags();
      updateOutputs();
      scheduleSave();
    }
  });
  ui.tagInput.addEventListener("blur", () => {
    if (ui.tagInput.value.trim()) addTag(ui.tagInput.value);
  });

  /* 手机预览互动 */
  ui.phMedia.addEventListener("click", (e) => {
    if (!work) return;
    const step = e.target.closest("[data-slide-step]");
    const dot = e.target.closest("[data-slide-dot]");
    if (step) {
      const total = work.images.length;
      work.slide = (Math.max(0, Math.min(work.slide || 0, total - 1)) + Number(step.dataset.slideStep) + total) % total;
      renderPhone();
    } else if (dot) {
      work.slide = Number(dot.dataset.slideDot) || 0;
      renderPhone();
    }
  });
  ui.phLike.addEventListener("click", () => {
    liked = !liked;
    ui.phLike.classList.toggle("is-on", liked);
    ui.phLike.querySelector("span").textContent = liked ? "1.2万+" : "1.2万";
  });
  ui.phStar.addEventListener("click", () => {
    starred = !starred;
    ui.phStar.classList.toggle("is-on", starred);
    const count = ui.phStar.querySelector("span");
    if (count) count.textContent = starred ? "3827" : "3826";
  });
  root.querySelector('[data-role="ph-comment"]')?.addEventListener("click", () => showToast("评论区预览为演示内容"));

  /* 工具条 */
  root.querySelector(".tools").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn || !work) return;
    const act = btn.dataset.act;
    if (act === "exit") {
      closeXhsArticle();
    } else if (act === "mode") {
      setMode(mode !== "read");
    } else if (act === "tpl") {
      void saveTemplate();
    } else if (act === "copy") {
      void copyNoteText();
    }
  });

  /* 键盘：Esc 退出 / 预览态左右翻图 */
  document.addEventListener("keydown", (e) => {
    if (!active) return;
    if (e.key === "Escape") {
      const el = document.activeElement;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (typing) return;
      e.preventDefault();
      e.stopPropagation();
      closeXhsArticle();
      return;
    }
    if (mode === "read" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      if (!work) return;
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      const total = work.images.length;
      work.slide = ((work.slide || 0) + (e.key === "ArrowRight" ? 1 : -1) + total) % total;
      renderPhone();
    }
  });
}

/* ---------------- 对外 API ---------------- */
export function initXhsArticle(d = {}) {
  deps = d;
  return true;
}
export function xhsArticleActive() {
  return active;
}
export function xhsArticleHostId() {
  return active && host ? host.id : "";
}

/* 读取 .xhsarticle 文件内容；空文件 / 老数据回默认 */
async function loadArticle(item) {
  body = null;
  const canvasId = deps.canvasIdOf?.();
  if (!canvasId || !item?.src || !deps.readFileBody) return defaultXhsArticle();
  try {
    const got = await deps.readFileBody(canvasId, item.id);
    body = { format: got.format, crlf: got.crlf, stamp: got.stamp };
    const text = String(got.text || "").trim();
    if (!text) return defaultXhsArticle();
    return normalizeXhsArticle(JSON.parse(text));
  } catch (err) {
    if (err instanceof SyntaxError) return defaultXhsArticle();
    throw err;
  }
}

export async function openXhsArticle(item, itemEl, options = {}) {
  if (active || !item || item.type !== "xhsarticle" || !ensureRoot()) return false;
  const seq = ++openingSeq;
  active = true;
  host = item;
  hostEl = itemEl || null;
  selectedBlockId = null;
  palQuery = "";
  ui.palSearch.value = "";
  ui.palClear.hidden = true;
  ui.title.value = "";
  ui.coverHook.textContent = "";
  ui.tagsList.innerHTML = "";
  ui.tagsBox.classList.remove("is-pulse");
  root.hidden = true;
  setSaveState("已自动保存");

  let data;
  try {
    data = await loadArticle(item);
  } catch (err) {
    if (seq === openingSeq) {
      active = false;
      host = null;
      hostEl = null;
      root.hidden = true;
      document.body.classList.remove("is-xhsarticle");
      deps.showError?.(err);
    }
    return false;
  }
  if (seq !== openingSeq || !active || host !== item) return false;
  work = data;
  blockSeq = work.blocks.length;
  syncItemFields(item, work);
  fillEditor();
  setMode(options.mode === "read" ? "read" : "edit");
  root.hidden = false;
  document.body.classList.add("is-xhsarticle");
  return true;
}

export async function closeXhsArticle() {
  if (!active) return;
  openingSeq += 1;
  const closing = host;
  const data = work;
  active = false;
  root.hidden = true;
  document.body.classList.remove("is-xhsarticle");
  document.activeElement?.blur?.();
  if (closing && data) {
    syncItemFields(closing, data);
    /* 退出时强制写一次：编辑期间攒在防抖计时器里的改动也一并落盘 */
    clearTimeout(saveTimer);
    try {
      await saveArticle(true);
    } catch { /* saveArticle 内部已提示 */ }
    deps.flushItemsSave?.();
    deps.refreshXhsArticleBlock?.(closing);
  }
  host = null;
  hostEl = null;
  work = null;
  body = null;
  selectedBlockId = null;
}

/* 右键「设置名称」：改笔记标题。标题存在 .xhsarticle 里，要同步写回文件；
   笔记没打开时自己读一次文件拿基线再写。 */
export async function renameXhsArticle(item, newTitle) {
  if (!item || item.type !== "xhsarticle") return false;
  const title = clipTitle(String(newTitle || "").trim() || XHS.defaultTitle);
  item.title = title;
  const canvasId = deps.canvasIdOf?.();
  if (canvasId && item.src && deps.readFileBody && deps.writeFileBack) {
    try {
      const got = await deps.readFileBody(canvasId, item.id);
      let data = defaultXhsArticle();
      try {
        const parsed = JSON.parse(String(got.text || "").trim() || "{}");
        if (parsed && typeof parsed === "object") data = normalizeXhsArticle(parsed);
      } catch { /* 空 / 坏文件当新笔记 */ }
      data.title = title;
      const res = await deps.writeFileBack(
        canvasId,
        item.id,
        JSON.stringify(data),
        { format: got.format, crlf: got.crlf, stamp: got.stamp },
        true,
      );
      if (res && Number.isFinite(res.size)) item.size = res.size;
      if (active && host === item) {
        body = { format: got.format, crlf: got.crlf, stamp: res?.stamp || got.stamp };
      }
    } catch (err) {
      console.warn("[xhs-article] 改名写回文件失败", err);
    }
  }
  deps.scheduleItemsSave?.();
  deps.refreshXhsArticleBlock?.(item);
  return true;
}

/* 供 MCP / 自动化读当前状态用的只读入口 */
export const xhsArticleAgent = {
  state() {
    if (!active || !work) return { active: false, mode, title: "", blocks: [] };
    return {
      active: true,
      mode,
      title: work.title,
      src: host?.src || "",
      coverHook: work.coverHook,
      tone: work.tone,
      tags: [...work.tags],
      images: work.images.map((im, i) => ({ index: i, label: im.label, kind: im.kind, tone: im.tone })),
      blocks: work.blocks.map((b) => ({ id: b.id, kind: b.kind, label: b.label, text: b.text })),
    };
  },
};
