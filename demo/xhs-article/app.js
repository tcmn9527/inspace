/* 小红书文章 · 无限画布文件面板 Demo
   - 画布：文件卡片、选中工具条、新建文件菜单（公众号 / 头条 / 小红书文章）
   - 全屏层：左侧元素选区 + 中间笔记纸（封面 3:4 + 图集 + 标题 + 纯文本块 + 话题）
             右侧发布检查 + 悬浮工具条 + 手机端笔记预览（阅读态） */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const TONES = [
  { id: "rose", accent: "#ff3b5c" },
  { id: "cream", accent: "#f2872f" },
  { id: "mint", accent: "#16a673" },
  { id: "lemon", accent: "#e7a21a" },
  { id: "lilac", accent: "#7b5cff" },
  { id: "sky", accent: "#2e8fe8" },
];

const SEL_ICONS = {
  edit: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 16.6l.9-3.5 9.1-9.1 2.7 2.7-9.1 9.1-3.6.8Z"/><path d="M12.1 5.3l2.6 2.6"/></svg>',
  eye: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10C4 6.8 6.8 5 10 5s6 1.8 7.8 5c-1.8 3.2-4.6 5-7.8 5s-6-1.8-7.8-5z"/><circle cx="10" cy="10" r="2.2"/></svg>',
  copy: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.3" height="9.3" rx="1.7"/><path d="M13 4.7v-.5A1.8 1.8 0 0 0 11.2 2.4H4.5a1.8 1.8 0 0 0-1.8 1.8v6.7A1.8 1.8 0 0 0 4.5 12.7h.4"/></svg>',
  trash: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.8 5.6h12.4M7.6 5.6V4.2c0-.5.4-.9.9-.9h3c.5 0 .9.4.9.9v1.4M5.6 5.6l.7 10.2c.1.7.7 1.2 1.4 1.2h4.6c.7 0 1.3-.5 1.4-1.2l.7-10.2M8.2 9v4.8M11.8 9v4.8"/></svg>',
  plus: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>',
};

const TOOL_ICONS = {
  eye: SEL_ICONS.eye,
  edit: SEL_ICONS.edit.replace("<path", '<g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"><path').replace("</svg>", "</g></svg>"),
};

/* ---------------- 示例数据 ---------------- */
const MAIN_BLOCKS = [
  { id: "b1", kind: "hook", label: "痛点开场", text: "是不是每次早八化妆1小时，出门10分钟就斑驳？😭 油皮姐妹真的懂！" },
  { id: "b2", kind: "section", label: "小标题", text: "📌 先避雷：这3件事越做越卡粉" },
  { id: "b3", kind: "avoid", label: "避雷提醒", text: "❌ 妆前敷面膜，反而更容易搓泥\n❌ 粉底直接上脸，鼻翼必卡\n❌ 只喷定妆喷雾，口罩一蹭全花" },
  { id: "b4", kind: "divider", label: "分隔线", text: "┈┈┈┈┈┈┈┈┈┈" },
  { id: "b5", kind: "section", label: "小标题", text: "✅ 我的3步通勤底妆法" },
  { id: "b6", kind: "steps", label: "步骤拆解", text: "① 保湿打底：拍两层清爽水乳，等30秒吸收\n② 薄涂粉底：少量多次，用湿粉扑按压\n③ 局部定妆：T区散粉 + 全脸轻喷雾" },
  { id: "b7", kind: "summary", label: "总结金句", text: "💡 记住：底妆不是越厚越遮，越薄越服帖！" },
  { id: "b8", kind: "cta", label: "互动引导", text: "你们早八化妆更容易在哪一步翻车？评论区聊聊～" },
];

const MAIN_IMAGES = [
  { kind: "cover", label: "封面", icon: "★", tone: "rose" },
  { kind: "pain", label: "痛点\n场景", icon: "😭", tone: "cream", heading: "早八化妆1小时\n出门10分钟就斑驳？", lines: ["油皮姐妹真的懂", "不是你的手法问题"] },
  { kind: "steps", label: "3步\n拆解", icon: "①", tone: "mint", heading: "3步通勤底妆", lines: ["① 保湿打底：拍两层水乳", "② 薄涂粉底：湿粉扑按压", "③ 局部定妆：T区散粉 + 轻喷雾"] },
  { kind: "avoid", label: "避雷\n清单", icon: "❌", tone: "lemon", heading: "这3件事\n越做越卡粉", lines: ["❌ 妆前敷面膜", "❌ 粉底直接上脸", "❌ 只喷定妆喷雾"] },
  { kind: "summary", label: "总结卡", icon: "💡", tone: "lilac", heading: "底妆不是\n越厚越好", lines: ["越薄越服帖", "早八也能清透在线"] },
  { kind: "cta", label: "互动页", icon: "💬", tone: "sky", heading: "早八人\n你卡在哪一步？", lines: ["评论区聊聊～"] },
];

const state = {
  articles: {
    "xhs-main": {
      id: "xhs-main",
      title: "早八人底妆｜3步搞定不卡粉清透妆",
      coverHook: "早八底妆\n3步封神",
      tone: "rose",
      blocks: MAIN_BLOCKS.map((b) => ({ ...b })),
      tags: ["早八人", "通勤底妆", "油皮底妆", "新手化妆", "底妆教程"],
      images: MAIN_IMAGES.map((m) => ({ ...m })),
      slide: 0,
    },
  },
  xhsOrder: ["xhs-main"],
  selectedKey: null,
  activeId: null,
  selectedBlockId: null,
  reading: false,
  palQuery: "",
  blockSeq: 100,
  articleSeq: 0,
};

let toastTimer = 0;
function showToast(text, ms = 1900) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-show"), ms);
}
function hideToast() {
  clearTimeout(toastTimer);
  $("#toast").classList.remove("is-show");
}

function esc(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function currentArticle() {
  return state.activeId ? state.articles[state.activeId] : null;
}

/* ============================================================
   画布：文件卡片
   ============================================================ */
const cardsEl = $("#cards");
const canvasView = $("#canvasView");
const fileMenu = $("#fileMenu");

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

function xhsCardHTML(a) {
  const selected = state.selectedKey === `xhs:${a.id}`;
  const title = a.title.trim() || "未命名笔记";
  const hook = a.coverHook.trim() || "未命名\n笔记";
  return `
    <div class="canvas-card xhs-card${selected ? " is-selected" : ""}" data-card-key="xhs:${a.id}" data-article-id="${a.id}">
      <div class="card-tools" role="toolbar" aria-label="小红书文章操作">
        <button type="button" class="card-tool primary" data-card-act="edit" title="打开编辑">${SEL_ICONS.edit}编辑</button>
        <button type="button" class="card-tool" data-card-act="preview" title="打开手机预览">${SEL_ICONS.eye}预览</button>
        <span class="card-tool-sep"></span>
        <button type="button" class="card-tool" data-card-act="dup" title="复制一篇">${SEL_ICONS.copy}复制</button>
        <button type="button" class="card-tool danger" data-card-act="del" title="删除">${SEL_ICONS.trash}删除</button>
      </div>
      <div class="xhs-card-cover tone-${a.tone}">
        <span class="xhs-card-badge">小红书</span>
        <div class="xhs-card-hook">${esc(hook)}</div>
        <span class="xhs-card-covermark">小红书文章</span>
      </div>
      <div class="xhs-card-title">${esc(title)}</div>
      <div class="xhs-card-meta">
        <i></i>
        <span data-card-meta>${a.images.length} 图 · ${a.tags.length} 话题 · ${bodyChars(a)} 字</span>
        <span class="xhs-card-state">图文笔记</span>
      </div>
    </div>`;
}

function wxCardHTML() {
  return `
    <div class="canvas-card doc wx" data-card-key="doc:wx">
      <div class="doc-cover"><span class="doc-badge">公众号文章</span>✉</div>
      <div class="doc-main">
        <div class="doc-title">把秋天写进一杯桂花拿铁</div>
        <div class="doc-excerpt">桂花香一上来，秋天就有了形状。今年第一杯桂花拿铁，试了三种家常做法，最喜欢第二种…</div>
        <div class="doc-foot"><span>1,284 字</span><span>6 段</span></div>
      </div>
    </div>`;
}

function ttCardHTML() {
  return `
    <div class="canvas-card doc tt" data-card-key="doc:tt">
      <div class="doc-cover"><span class="doc-badge">头条文章</span>📰</div>
      <div class="doc-main">
        <div class="doc-title">为什么越来越多人开始做副业？</div>
        <div class="doc-excerpt">聊了三位下班后做副业的朋友，发现真正拉开差距的，不是时间多少，而是下班后的两个小时怎么用…</div>
        <div class="doc-foot"><span>980 字</span><span>5 段</span></div>
      </div>
    </div>`;
}

function renderCards(newKey) {
  const xhs = state.xhsOrder.map((id) => state.articles[id]).filter(Boolean);
  cardsEl.innerHTML =
    wxCardHTML() +
    ttCardHTML() +
    xhs.map(xhsCardHTML).join("");
  if (newKey) {
    const el = cardsEl.querySelector(`[data-card-key="${newKey}"]`);
    if (el) el.classList.add("is-new");
  }
}

function selectCard(key) {
  state.selectedKey = key;
  for (const card of $$(".canvas-card")) {
    card.classList.toggle("is-selected", card.dataset.cardKey === key);
  }
}

function updateCard(a) {
  const card = cardsEl.querySelector(`[data-card-key="xhs:${a.id}"]`);
  if (!card) return;
  const cover = card.querySelector(".xhs-card-cover");
  cover.className = `xhs-card-cover tone-${a.tone}`;
  card.querySelector(".xhs-card-hook").textContent = a.coverHook.trim() || "未命名\n笔记";
  card.querySelector(".xhs-card-title").textContent = a.title.trim() || "未命名笔记";
  const meta = card.querySelector("[data-card-meta]");
  if (meta) meta.textContent = `${a.images.length} 图 · ${a.tags.length} 话题 · ${bodyChars(a)} 字`;
}

function createArticle() {
  state.articleSeq += 1;
  const id = `xhs-new-${state.articleSeq}`;
  const tone = TONES[(state.xhsOrder.length + 1) % TONES.length].id;
  const article = {
    id,
    title: "",
    coverHook: "新笔记\n写封面大字",
    tone,
    blocks: [],
    tags: [],
    images: [{ kind: "cover", label: "封面", icon: "★", tone }],
    slide: 0,
  };
  state.articles[id] = article;
  state.xhsOrder.push(id);
  renderCards(`xhs:${id}`);
  selectCard(`xhs:${id}`);
  showToast("已新建「小红书文章（.xhsarticle）」· 双击卡片打开编辑");
  return article;
}

function duplicateArticle(id) {
  const src = state.articles[id];
  if (!src) return;
  state.articleSeq += 1;
  const newId = `xhs-new-${state.articleSeq}`;
  const copy = JSON.parse(JSON.stringify(src));
  copy.id = newId;
  copy.blocks = copy.blocks.map((b, i) => ({ ...b, id: `b${state.blockSeq + i + 1}` }));
  state.blockSeq += copy.blocks.length;
  state.articles[newId] = copy;
  state.xhsOrder.push(newId);
  renderCards(`xhs:${newId}`);
  selectCard(`xhs:${newId}`);
  showToast("已复制为新的小红书文章");
}

function deleteArticle(id) {
  if (!state.articles[id]) return;
  delete state.articles[id];
  state.xhsOrder = state.xhsOrder.filter((x) => x !== id);
  if (state.selectedKey === `xhs:${id}`) state.selectedKey = null;
  renderCards();
  showToast("已删除这篇小红书文章");
}

/* ---------- 新建文件菜单 ---------- */
function openFileMenu(x, y) {
  const menu = fileMenu;
  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.hidden = false;
}
function closeFileMenu() {
  fileMenu.hidden = true;
}

function initFileMenu() {
  fileMenu.innerHTML = `
    <button type="button" class="menu-item is-focus" data-menu="xhs" role="menuitem">
      <span class="mi-emoji">📕</span><span>小红书文章（.xhsarticle）</span><span class="mi-new">NEW</span>
    </button>
    <button type="button" class="menu-item" data-menu="wx" role="menuitem">
      <span class="mi-emoji">✉</span><span>公众号文章（.wxarticle）</span>
    </button>
    <button type="button" class="menu-item" data-menu="tt" role="menuitem">
      <span class="mi-emoji">📰</span><span>头条文章（.ttarticle）</span>
    </button>
    <div class="menu-sep"></div>
    <button type="button" class="menu-item" data-menu="md" role="menuitem">
      <span class="mi-emoji">M↓</span><span>Markdown（.md）</span>
    </button>
    <button type="button" class="menu-item" data-menu="txt" role="menuitem">
      <span class="mi-emoji">T</span><span>纯文本（.txt）</span>
    </button>`;
}

function onNewFileClick(e) {
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  openFileMenu(r.left, r.bottom + 8);
}

canvasView.addEventListener("click", (e) => {
  const tool = e.target.closest("[data-card-act]");
  if (tool) {
    e.stopPropagation();
    const card = tool.closest(".canvas-card");
    const id = card?.dataset.articleId;
    if (!id) return;
    const act = tool.dataset.cardAct;
    if (act === "edit") openEditor(id, "edit");
    else if (act === "preview") openEditor(id, "read");
    else if (act === "dup") duplicateArticle(id);
    else if (act === "del") deleteArticle(id);
    return;
  }
  const card = e.target.closest(".canvas-card");
  if (card) {
    selectCard(card.dataset.cardKey);
    return;
  }
  if (!e.target.closest(".file-menu")) selectCard(null);
});

cardsEl.addEventListener("dblclick", (e) => {
  const card = e.target.closest(".canvas-card");
  if (!card) return;
  if (card.dataset.cardKey?.startsWith("xhs:")) {
    openEditor(card.dataset.articleId, "edit");
  } else {
    showToast("公众号 / 头条文章复用同一套文件面板；本 demo 聚焦新增的小红书文章");
  }
});

canvasView.addEventListener("contextmenu", (e) => {
  if (e.target.closest(".canvas-card") || e.target.closest(".file-menu")) return;
  e.preventDefault();
  openFileMenu(e.clientX, e.clientY);
});

fileMenu.addEventListener("click", (e) => {
  const item = e.target.closest("[data-menu]");
  if (!item) return;
  e.stopPropagation();
  const kind = item.dataset.menu;
  closeFileMenu();
  if (kind === "xhs") createArticle();
  else if (kind === "wx" || kind === "tt") {
    showToast("演示聚焦新增的小红书文章；公众号 / 头条文章沿用现有面板");
  } else {
    showToast("普通文件沿用现有文件面板，本 demo 不展开");
  }
});

document.addEventListener("pointerdown", (e) => {
  if (!fileMenu.hidden && !e.target.closest(".file-menu") && !e.target.closest("#newFileBtn")) {
    closeFileMenu();
  }
});

/* ============================================================
   全屏编辑层
   ============================================================ */
const xhsRoot = $("#xhsRoot");
const palBody = $("#palBody");
const palSearch = $("#palSearch");
const palClear = $("#palClear");
const stageEdit = $("#stageEdit");
const stageRead = $("#stageRead");
const paper = $("#paper");
const blocksEl = $("#blocks");
const coverCard = $("#coverCard");
const coverHook = $("#coverHook");
const titleInput = $("#xhsTitle");
const titleCount = $("#titleCount");
const shotsGrid = $("#shotsGrid");
const shotsCount = $("#shotsCount");
const toneBtn = $("#toneBtn");
const toneDot = $("#toneDot");
const tagsBox = $("#tagsBox");
const tagsList = $("#tagsList");
const tagsCount = $("#tagsCount");
const tagInput = $("#tagInput");
const blockBar = $("#blockBar");
const blockbarKind = $("#blockbarKind");
const checksList = $("#checksList");
const checksPill = $("#checksPill");
const modeBtn = $("#modeBtn");
const phoneScroll = $("#phoneScroll");
const phMedia = $("#phMedia");
const phTitle = $("#phTitle");
const phText = $("#phText");
const phTags = $("#phTags");

/* ---------- 元素选区 ---------- */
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

function renderPalette() {
  const q = state.palQuery.trim().toLowerCase();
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
  palBody.innerHTML = groups || '<div class="pal-empty">没有匹配的元素，换个关键词试试</div>';
}

palSearch.addEventListener("input", () => {
  state.palQuery = palSearch.value;
  palClear.hidden = !state.palQuery;
  renderPalette();
});
palClear.addEventListener("click", () => {
  palSearch.value = "";
  state.palQuery = "";
  palClear.hidden = true;
  renderPalette();
  palSearch.focus();
});

palBody.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-pal]");
  if (!btn) return;
  const item = PALETTE.flatMap((g) => g.items).find((x) => x.id === btn.dataset.pal);
  if (!item) return;
  if (item.action === "tags") {
    tagsBox.scrollIntoView({ block: "center", behavior: "smooth" });
    tagsBox.classList.remove("is-pulse");
    void tagsBox.offsetWidth;
    tagsBox.classList.add("is-pulse");
    tagInput.focus();
    showToast("在下方输入话题后回车添加（建议 3–5 个真实话题）");
    return;
  }
  if (item.action === "image") {
    addShot();
    return;
  }
  insertBlockFromPalette(item);
});

/* ---------- 图集 / 封面 ---------- */
function slideMeta(img, idx) {
  if (idx === 0) return { icon: "★", label: "封面" };
  if (img.kind && img.kind !== "cover") {
    return { icon: img.icon || "▣", label: (img.label || "配图").replace(/\n/g, " ") };
  }
  return { icon: img.icon || "▣", label: img.label || "配图" };
}

function renderShots() {
  const a = currentArticle();
  if (!a) return;
  shotsCount.textContent = `${a.images.length} / 18`;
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
  const add = a.images.length < 18
    ? '<button type="button" class="shot shot-add" id="addShot" title="添加 3:4 配图卡">＋</button>'
    : "";
  shotsGrid.innerHTML = tiles + add;
}

shotsGrid.addEventListener("click", (e) => {
  if (e.target.closest("#addShot")) {
    addShot();
    return;
  }
  const shot = e.target.closest("[data-slide]");
  if (!shot) return;
  const a = currentArticle();
  if (!a) return;
  a.slide = Number(shot.dataset.slide) || 0;
  renderShots();
  if (state.reading) renderPhone();
});

function addShot() {
  const a = currentArticle();
  if (!a) return;
  if (a.images.length >= 18) {
    showToast("小红书图片最多 18 张（实况与静态合计）");
    return;
  }
  const tonePool = ["cream", "mint", "lemon", "lilac", "sky", "rose"];
  const tone = tonePool[(a.images.length - 1) % tonePool.length];
  a.images.push({
    kind: "free",
    label: "配图",
    icon: "▣",
    tone,
    heading: "配图标题\n写一句重点",
    lines: ["补充说明文字", "保持同一比例 3:4"],
  });
  a.slide = a.images.length - 1;
  renderShots();
  updateOutputs();
  showToast("已添加 3:4 配图卡（建议 6–9 张）");
  const grid = shotsGrid;
  requestAnimationFrame(() => { grid.scrollTop = grid.scrollHeight; });
}

toneBtn.addEventListener("click", () => {
  const a = currentArticle();
  if (!a) return;
  const idx = TONES.findIndex((t) => t.id === a.tone);
  const next = TONES[(idx + 1) % TONES.length];
  a.tone = next.id;
  coverCard.className = `cover-card tone-${a.tone}`;
  toneDot.style.background = next.accent;
  renderShots();
  updateOutputs();
  if (state.reading) renderPhone();
  showToast("已切换封面配色，手机预览同步生效");
});

coverHook.addEventListener("input", () => {
  const a = currentArticle();
  if (!a) return;
  a.coverHook = coverHook.innerText.replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n");
  updateOutputs();
});
coverHook.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  /* 封面大字允许两行：不继承外层 div，直接插换行 */
  e.preventDefault();
  document.execCommand("insertText", false, "\n");
});

/* ---------- 标题 ---------- */
function trimTitleToMax(raw) {
  let out = "";
  let w = 0;
  for (const ch of String(raw || "")) {
    const cw = /[\u0000-\u007f]/.test(ch) ? 0.5 : 1;
    if (w + cw > 20) break;
    out += ch;
    w += cw;
  }
  return out;
}

titleInput.addEventListener("input", () => {
  const a = currentArticle();
  if (!a) return;
  if (titleWeight(titleInput.value) > 20) {
    titleInput.value = trimTitleToMax(titleInput.value);
  }
  a.title = titleInput.value;
  updateOutputs();
});
titleInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    titleInput.blur();
  }
});

/* ---------- 正文块 ---------- */
function blkLabel(b) {
  return b.label || b.kind || "正文";
}

function renderBlocks() {
  const a = currentArticle();
  if (!a) return;
  blocksEl.innerHTML = "";
  if (!a.blocks.length) {
    const empty = document.createElement("div");
    empty.className = "empty-paper";
    empty.textContent = "还没有正文内容 · 从左侧点一个元素插入，或直接在这里开始写";
    blocksEl.append(empty);
    blockBar.hidden = true;
    return;
  }
  for (const b of a.blocks) {
    const wrap = document.createElement("div");
    wrap.className = "blk-wrap" + (b.id === state.selectedBlockId ? " is-selected" : "");
    wrap.dataset.id = b.id;

    const kind = document.createElement("span");
    kind.className = "blk-kind";
    kind.textContent = blkLabel(b);
    kind.setAttribute("aria-hidden", "true");

    const el = document.createElement("div");
    el.className = "xhs-blk" + (b.id === state.selectedBlockId ? " is-selected" : "");
    el.dataset.id = b.id;
    el.dataset.kind = b.kind || "body";
    el.contentEditable = "true";
    el.spellcheck = false;
    el.textContent = b.text;
    el.addEventListener("focus", () => selectBlock(b.id));
    el.addEventListener("click", () => selectBlock(b.id));
    el.addEventListener("input", () => {
      const live = currentArticle();
      const target = live?.blocks.find((x) => x.id === b.id);
      if (!target) return;
      target.text = el.innerText.replace(/\u00a0/g, " ").replace(/\n$/, "");
      updateOutputs();
    });
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      document.execCommand("insertText", false, "\n");
    });
    wrap.append(kind, el);
    blocksEl.append(wrap);
  }
  syncBlockSelection();
}

function selectBlock(id) {
  if (state.selectedBlockId === id) {
    syncBlockSelection();
    return;
  }
  state.selectedBlockId = id;
  syncBlockSelection();
}

function syncBlockSelection() {
  const a = currentArticle();
  if (!a) return;
  for (const wrap of $$(".blk-wrap")) {
    const on = wrap.dataset.id === state.selectedBlockId;
    wrap.classList.toggle("is-selected", on);
    wrap.querySelector(".xhs-blk")?.classList.toggle("is-selected", on);
  }
  const active = a.blocks.find((b) => b.id === state.selectedBlockId);
  if (active) {
    blockbarKind.textContent = blkLabel(active);
    blockBar.hidden = false;
  } else {
    blockBar.hidden = true;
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
  const a = currentArticle();
  if (!a) return;
  state.blockSeq += 1;
  const id = `b${state.blockSeq}`;
  const block = { id, kind: item.kind || "body", label: item.label || item.name, text: item.text || "" };
  let at = a.blocks.length;
  if (state.selectedBlockId) {
    const cur = a.blocks.findIndex((b) => b.id === state.selectedBlockId);
    if (cur >= 0) at = cur + 1;
  }
  a.blocks.splice(at, 0, block);
  state.selectedBlockId = id;
  renderBlocks();
  updateOutputs();
  requestAnimationFrame(() => {
    const el = blocksEl.querySelector(`.xhs-blk[data-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    el.focus();
    placeCaretAtEnd(el);
    syncBlockSelection();
  });
}

blockBar.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-bact]");
  if (!btn) return;
  const a = currentArticle();
  if (!a || !state.selectedBlockId) return;
  const idx = a.blocks.findIndex((b) => b.id === state.selectedBlockId);
  if (idx < 0) return;
  const act = btn.dataset.bact;
  if (act === "up" && idx > 0) {
    [a.blocks[idx - 1], a.blocks[idx]] = [a.blocks[idx], a.blocks[idx - 1]];
    renderBlocks();
    updateOutputs();
  } else if (act === "down" && idx < a.blocks.length - 1) {
    [a.blocks[idx + 1], a.blocks[idx]] = [a.blocks[idx], a.blocks[idx + 1]];
    renderBlocks();
    updateOutputs();
  } else if (act === "del") {
    a.blocks.splice(idx, 1);
    state.selectedBlockId = null;
    renderBlocks();
    updateOutputs();
    showToast("已删除该块");
  }
});

/* ---------- 话题 ---------- */
function renderTags() {
  const a = currentArticle();
  if (!a) return;
  tagsCount.textContent = `${a.tags.length} / 10`;
  tagsList.innerHTML = a.tags
    .map((t, i) => `<span class="tag-chip">#${esc(t)}<button type="button" data-tag-del="${i}" title="移除话题" aria-label="移除话题 ${esc(t)}">×</button></span>`)
    .join("");
}

function addTag(raw) {
  const a = currentArticle();
  if (!a) return;
  const tag = String(raw || "").trim().replace(/^#+/, "").replace(/\s+/g, "");
  if (!tag) return;
  if (a.tags.length >= 10) {
    showToast("最多 10 个话题，建议保留 3–5 个精准话题");
    return;
  }
  if (a.tags.includes(tag)) {
    showToast(`话题 #${tag} 已经添加过了`);
    return;
  }
  if (tag.length > 20) {
    showToast("话题名称太长，换成更短、用户会搜的说法");
    return;
  }
  a.tags.push(tag);
  renderTags();
  updateOutputs();
  tagInput.value = "";
}

tagsList.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tag-del]");
  if (!btn) return;
  const a = currentArticle();
  if (!a) return;
  a.tags.splice(Number(btn.dataset.tagDel), 1);
  renderTags();
  updateOutputs();
});

tagInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === "," || e.key === "，") {
    e.preventDefault();
    addTag(tagInput.value);
  } else if (e.key === "Backspace" && !tagInput.value) {
    const a = currentArticle();
    if (a && a.tags.length) {
      a.tags.pop();
      renderTags();
      updateOutputs();
    }
  }
});
tagInput.addEventListener("blur", () => {
  if (tagInput.value.trim()) addTag(tagInput.value);
});

/* ---------- 发布检查 ---------- */
const BANNED_WORDS = ["最", "第一", "100%", "百分百", "根治", "天花板", "闭眼入", "绝对", "全网最低", "yyds"];

function collectText(a) {
  let text = "";
  const walk = (node) => {
    if (node.nodeType === 3) text += node.textContent;
    else if (node.nodeType === 1) {
      for (const child of node.childNodes) walk(child);
      if (node.tagName === "BR" || node.tagName === "DIV" || node.tagName === "P") text += "\n";
    }
  };
  walk(a);
  return text;
}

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
    rows.push({ name: "标题", val: `0 / 20 字`, st: "bad", hint: "还没写标题。上限 20 字，英文和数字按半个字计。" });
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
  const a = currentArticle();
  if (!a) return;
  const { rows, pill } = buildChecks(a);
  checksPill.textContent = pill.text;
  checksPill.className = `checks-pill ${pill.cls}`.trim();
  checksList.innerHTML = rows.map((r) => `
    <div class="check-row is-${r.st}">
      <span class="check-dot"></span>
      <div class="check-main">
        <div class="check-top"><span class="check-name">${r.name}</span><span class="check-val">${esc(r.val)}</span></div>
        <div class="check-hint">${esc(r.hint)}</div>
      </div>
    </div>`).join("");
}

/* ---------- 手机预览 ---------- */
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
  const title = isCover ? s.heading : s.heading;
  return `
    <div class="ph-slide tone-${s.tone}${isCover ? " is-cover" : ""}">
      <span class="s-kicker">${isCover ? "小红书 · 图文笔记" : esc(String(s.label || "配图").replace(/\n/g, " "))}</span>
      <div class="s-title">${esc(title)}</div>
      ${s.lines && s.lines.length ? `<div class="s-lines">${s.lines.map((l) => `<span class="s-line">${esc(l)}</span>`).join("")}</div>` : ""}
      ${isCover ? '<span class="s-mark">小红书</span>' : ""}
    </div>`;
}

function renderPhone() {
  const a = currentArticle();
  if (!a) return;
  const total = a.images.length;
  const cur = Math.max(0, Math.min(Number(a.slide) || 0, total - 1));
  a.slide = cur;
  phMedia.innerHTML =
    phoneSlideHTML(a, cur) +
    `<span class="ph-count" id="phCount">${cur + 1}/${total}</span>` +
    '<button type="button" class="ph-arrow prev" data-slide-step="-1" aria-label="上一张">‹</button>' +
    '<button type="button" class="ph-arrow next" data-slide-step="1" aria-label="下一张">›</button>' +
    `<div class="ph-dots">${a.images.map((_, i) => `<button type="button" class="ph-dot${i === cur ? " is-on" : ""}" data-slide-dot="${i}" aria-label="第 ${i + 1} 张"></button>`).join("")}</div>`;
  phTitle.textContent = a.title.trim() || "未命名笔记";
  phText.textContent = bodyPlain(a) || "还没有正文内容，回到编辑态从左侧元素选区插入内容吧。";
  phTags.innerHTML = a.tags.map((t) => `<span class="ph-tag">#${esc(t)}</span>`).join("");
  phTags.hidden = !a.tags.length;
}

phMedia.addEventListener("click", (e) => {
  const a = currentArticle();
  if (!a) return;
  const step = e.target.closest("[data-slide-step]");
  const dot = e.target.closest("[data-slide-dot]");
  if (step) {
    const total = a.images.length;
    a.slide = (Math.max(0, Math.min(a.slide || 0, total - 1)) + Number(step.dataset.slideStep) + total) % total;
    renderPhone();
    renderShots();
  } else if (dot) {
    a.slide = Number(dot.dataset.slideDot) || 0;
    renderPhone();
    renderShots();
  }
});

/* ---------- 联动更新 ---------- */
function updateOutputs() {
  const a = currentArticle();
  if (!a) return;
  const tw = titleWeight(a.title.trim());
  titleCount.textContent = `${fmtWeight(tw)} / 20`;
  titleCount.classList.toggle("is-near", tw >= 16 && tw <= 20);
  titleCount.classList.toggle("is-over", tw > 20);
  const activeTone = TONES.find((t) => t.id === a.tone) || TONES[0];
  toneDot.style.background = activeTone.accent;
  shotsCount.textContent = `${a.images.length} / 18`;
  tagsCount.textContent = `${a.tags.length} / 10`;
  renderChecks();
  updateCard(a);
  if (state.reading) renderPhone();
}

/* ---------- 打开 / 关闭 / 模式 ---------- */
function setMode(reading) {
  hideToast();
  state.reading = reading;
  xhsRoot.classList.toggle("is-reading", reading);
  stageEdit.hidden = reading;
  stageRead.hidden = !reading;
  if (modeBtn) {
    modeBtn.innerHTML = reading ? TOOL_ICONS.edit : TOOL_ICONS.eye;
    const tip = reading ? "返回编辑" : "手机预览";
    modeBtn.title = tip;
    modeBtn.setAttribute("aria-label", tip);
  }
  if (reading) {
    /* 进入手机预览从封面（第 1 张）开始，和发布后的第一眼一致 */
    const a = currentArticle();
    if (a) a.slide = 0;
    renderPhone();
    phoneScroll.scrollTop = 0;
  } else {
    /* 从预览切回编辑：刷新一下纸面（预览期间可能点过被禁用的控件） */
    syncBlockSelection();
  }
}

function fillEditor() {
  const a = currentArticle();
  if (!a) return;
  titleInput.value = a.title;
  coverHook.textContent = a.coverHook;
  coverCard.className = `cover-card tone-${a.tone}`;
  renderShots();
  renderBlocks();
  renderTags();
  updateOutputs();
}

function openEditor(id, mode = "edit") {
  const a = state.articles[id];
  if (!a) return;
  closeFileMenu();
  hideToast();
  state.activeId = id;
  state.selectedBlockId = null;
  a.slide = Math.max(0, Math.min(Number(a.slide) || 0, a.images.length - 1));
  xhsRoot.hidden = false;
  fillEditor();
  setMode(mode === "read");
  if (mode !== "read") {
    requestAnimationFrame(() => {
      $(".tools")?.classList.remove("is-flash");
    });
  }
}

function closeEditor() {
  const a = currentArticle();
  if (a) updateCard(a);
  state.reading = false;
  state.selectedBlockId = null;
  xhsRoot.hidden = true;
  xhsRoot.classList.remove("is-reading");
}

/* ---------- 工具条 / 预览互动 ---------- */
xhsRoot.querySelector(".tools").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const a = currentArticle();
  if (!a) return;
  if (act === "exit") {
    closeEditor();
    showToast("已保存并返回画布");
  } else if (act === "mode") {
    setMode(!state.reading);
  } else if (act === "tpl") {
    showToast(`已把「${a.title.trim() || "未命名笔记"}」存为模板（演示）`);
  } else if (act === "copy") {
    const title = a.title.trim() || "未命名笔记";
    const body = bodyPlain(a);
    const tags = a.tags.map((t) => `#${t}`).join(" ");
    const text = [title, "", body, "", tags].filter((line, i, arr) => line !== "" || (i > 0 && arr[i - 1] !== "")).join("\n").trim();
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (err) {}
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:0;";
        document.body.append(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch (err) {}
    }
    showToast(ok ? "已复制笔记文案（标题 + 正文 + 话题）" : "文案已生成，但浏览器未允许写剪贴板");
  }
});

let liked = false;
let starred = false;
const phLike = $("#phLike");
const phStar = $("#phStar");
phLike.addEventListener("click", () => {
  liked = !liked;
  phLike.classList.toggle("is-on", liked);
  phLike.querySelector("span").textContent = liked ? "1.2万+" : "1.2万";
});
phStar.addEventListener("click", () => {
  starred = !starred;
  phStar.classList.toggle("is-on", starred);
  $("#starCount").textContent = starred ? "3827" : "3826";
});
$("#phComment").addEventListener("click", () => showToast("评论区预览为演示内容"));

/* ---------- 键盘 ---------- */
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!fileMenu.hidden) {
      closeFileMenu();
      return;
    }
    if (!xhsRoot.hidden) {
      const el = document.activeElement;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (!typing) closeEditor();
    }
    return;
  }
  if (!xhsRoot.hidden && state.reading && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    const a = currentArticle();
    if (!a) return;
    e.preventDefault();
    const total = a.images.length;
    a.slide = ((a.slide || 0) + (e.key === "ArrowRight" ? 1 : -1) + total) % total;
    renderPhone();
    renderShots();
  }
});

/* ---------- 全局初始化 ---------- */
function init() {
  renderCards();
  renderPalette();
  initFileMenu();
  renderBlocks();
  const firstTone = TONES[0];
  toneDot.style.background = firstTone.accent;
  $("#newFileBtn").addEventListener("click", onNewFileClick);
}

init();
