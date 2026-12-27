/* 生图面板的显示层：把块上的字段和这一轮的运行态画出来。
 *
 * 三个独立面板（文生图 / 图生图 / 局部重绘）共用这一套显示层：
 * 头部标题与状态、身体里的提示词与参考图托盘、底部的说明/比例/开始按钮。
 * 运行态不写在 item 上：它属于这一轮，重开画布就该没了，落盘的只有提示词、参数、参考图和最近那张在哪。
 */
import { GEN_QUICK_SIZES } from "./canvas-items.js";
import { explainGenError } from "./canvas/gen-errors.js";

const runs = new Map(); // 块 id -> 这一轮的运行态
const feeds = new Map(); // 块 id -> 最近一次算好的进料

const IDLE_RUN = {
  phase: "idle",
  step: 0,
  steps: 0,
  seconds: 0,
  previewUrl: "",
  imageUrl: "",
  error: "",
  /* 这一轮是在哪个画布里发起的：出图是后台跑的，跑完时用户可能已经切走了，
     结果得落回发起时那一份，不能按「当前打开的画布」算 */
  canvasId: "",
};

const GEN_ICONS = {
  t2i: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9.4 3.2c.5 2.9 1.6 4 4.5 4.5-2.9.5-4 1.6-4.5 4.5-.5-2.9-1.6-4-4.5-4.5 2.9-.5 4-1.6 4.5-4.5Z"/><path d="M15.1 11.6c.2 1.1.65 1.55 1.75 1.75-1.1.2-1.55.65-1.75 1.75-.2-1.1-.65-1.55-1.75-1.75 1.1-.2 1.55-.65 1.75-1.75Z" fill="currentColor" stroke="none"/></svg>',
  i2i: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.8" y="4.2" width="14.4" height="11.6" rx="3"/><path d="m4.4 13.2 3.9-3.9 3 3 2-2 2.5 2.9"/><circle cx="12.7" cy="7.9" r="1"/></svg>',
  inpaint: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.3 3.7c-2.5.9-4.8 2.6-6.9 4.9l1.9 1.9c2.3-2.1 4-4.4 5-6.8Z"/><path d="M9.7 8.9c-1.2-.3-2.4.2-3.2 1.2-.8 1.1-1.3 2.5-2.8 2.9 1.1 1.8 3.6 2.3 5.3 1.1 1.2-.8 1.7-2.2 1.4-3.7"/></svg>',
};

const UI_TITLES = { t2i: "文生图", i2i: "图生图", inpaint: "局部重绘" };
const UI_TAGS = { t2i: "文字生成图片", i2i: "单图改风格", inpaint: "只重绘涂抹区域" };

export function genRunOf(id) {
  return runs.get(id) || IDLE_RUN;
}

// 改一点运行态；没人开过这一轮就从空态起。
export function patchGenRun(id, patch) {
  const next = { ...(runs.get(id) || IDLE_RUN), ...patch };
  runs.set(id, next);
  runChange?.();
  return next;
}

export function dropGenRun(id) {
  runs.delete(id);
  feeds.delete(id);
  runChange?.();
}

/* 运行态一变，canvas 那边要跟着刷新别的面板的「开始」灰化 */
let runChange = null;
export function onGenRunChange(listener) {
  runChange = listener;
}

/* 当前在跑的块（API 并行时可能不止一块，取第一块给老调用用）。 */
export function genBusyId() {
  for (const [id, run] of runs) {
    if (run.phase === "loading" || run.phase === "running") return id;
  }
  return "";
}

/* 比例胶囊：常用档位直接报比例，任意自填的宽高只写「自定义」，不摆一串 200 : 189。 */
const KNOWN_RATIOS = [
  [1024, 1024, "1 : 1"],
  [1280, 960, "4 : 3"],
  [960, 1280, "3 : 4"],
  [1152, 896, "4 : 3"],
  [896, 1152, "3 : 4"],
  [1344, 768, "16 : 9"],
  [768, 1344, "9 : 16"],
  [1248, 832, "3 : 2"],
  [832, 1248, "2 : 3"],
];
function ratioLabel(w, h) {
  const hit = KNOWN_RATIOS.find(([rw, rh]) => rw === w && rh === h);
  if (hit) return hit[2];
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(w, h) || 1;
  return w / g <= 12 && h / g <= 12 ? `${w / g} : ${h / g}` : "自定义";
}

/* 托盘里的参考图区：按当前模式与内容重建；key 不变就不动，避免进度刷新时图片闪烁与滚动条复位 */
function renderRefTray(tray, uiMode, info) {
  const entries = Array.isArray(info.entries) ? info.entries : [];
  tray.textContent = "";
  if (uiMode === "i2i") {
    tray.classList.remove("is-viewfinder");
    const add = document.createElement("button");
    add.type = "button";
    add.className = "canvas-gen-ref-add";
    add.title = "添加参考图";
    add.innerHTML = "<b>＋</b><span>添加</span>";
    /* 缩略图和「＋添加」放在同一条横向滚动队列里：添加按钮就是图片的下一个位置，
       随图片一起滚动，不悬浮也不遮挡任何缩略图；没有参考图时只保留添加入口，
       不再摆多余的占位提示框 */
    const scroller = document.createElement("div");
    scroller.className = "canvas-gen-ref-scroll";
    for (const entry of entries) {
      const thumb = document.createElement("div");
      thumb.className = "canvas-gen-ref-thumb";
      thumb.title = `图${entry.refIndex + 1}`;
      if (entry.url) thumb.style.backgroundImage = `url("${entry.url}")`;
      else thumb.textContent = "图";
      if (entry.embedded) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "canvas-gen-ref-remove";
        remove.dataset.genRefRemove = String(entry.refIndex);
        remove.setAttribute("aria-label", "移除参考图");
        remove.title = "移除参考图";
        remove.textContent = "×";
        thumb.append(remove);
      }
      scroller.append(thumb);
    }
    scroller.append(add);
    tray.append(scroller);
    return;
  }

  /* 局部重绘：只放一张重绘底图，用取景窗等比居中展示；图下有固定入口提示 */
  tray.classList.add("is-viewfinder");
  const first = entries[0];
  if (!first) {
    const upload = document.createElement("button");
    upload.type = "button";
    upload.className = "canvas-gen-ref-add canvas-gen-vf-upload";
    upload.title = "上传重绘底图";
    upload.innerHTML = "<b>＋</b><span>上传重绘底图</span>";
    tray.append(upload);
    return;
  }
  const wrap = document.createElement("div");
  wrap.className = "canvas-gen-vf-wrap";
  wrap.setAttribute("role", "button");
  wrap.setAttribute("tabindex", "0");
  wrap.setAttribute("aria-label", "点击编辑重绘区域");
  wrap.title = "点击编辑重绘区域";

  const frame = document.createElement("div");
  frame.className = "canvas-gen-vf-frame";
  const url = info.baseUrl || first.url || "";
  if (url) {
    const img = document.createElement("img");
    img.className = "canvas-gen-vf-img";
    img.src = url;
    img.alt = "重绘底图";
    img.draggable = false;
    frame.append(img);
  } else {
    const placeholder = document.createElement("span");
    placeholder.className = "canvas-gen-vf-placeholder";
    placeholder.textContent = "底图载入中…";
    frame.append(placeholder);
  }
  const badge = document.createElement("span");
  badge.className = `canvas-gen-ref-badge${info.masked ? " is-masked" : ""}`;
  badge.textContent = info.masked ? "已涂抹" : "底图";
  frame.append(badge);
  if (first.embedded) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "canvas-gen-ref-remove canvas-gen-vf-remove";
    remove.dataset.genRefRemove = String(first.refIndex);
    remove.setAttribute("aria-label", "移除重绘底图");
    remove.title = "移除重绘底图";
    remove.textContent = "×";
    frame.append(remove);
  }
  const caption = document.createElement("div");
  caption.className = "canvas-gen-vf-caption";
  caption.textContent = "点击编辑重绘区域";
  wrap.append(frame, caption);
  tray.append(wrap);
}

export function syncGen(el, item, feed, options = {}) {
  const blocked = Boolean(options.blocked);
  const run = genRunOf(item.id);
  const card = el.querySelector(".canvas-gen-card");
  const title = el.querySelector(".canvas-gen-title");
  const tag = el.querySelector(".canvas-gen-tag");
  const live = el.querySelector(".canvas-gen-live");
  const liveText = el.querySelector(".canvas-gen-live-text");
  const orb = el.querySelector(".canvas-gen-orb");
  const prompt = el.querySelector(".canvas-gen-prompt");
  const promptCount = el.querySelector(".canvas-gen-mini-count");
  const refCol = el.querySelector(".canvas-gen-ref-col");
  const refTitle = el.querySelector(".canvas-gen-ref-title");
  const refCount = el.querySelector(".canvas-gen-ref-count");
  const tray = el.querySelector(".canvas-gen-ref-tray");
  const note = el.querySelector(".canvas-gen-note");
  const noteText = el.querySelector(".canvas-gen-note-text");
  const ratio = el.querySelector(".canvas-gen-ratio");
  const runButton = el.querySelector(".canvas-gen-run");
  if (!card || !prompt || !runButton) return;

  /* 拖块、改边框那条路只刷元素，算不出进料，所以不带 feed：沿用上一次的。
     一次都没算过时整块跳过——attachGenPanel 紧跟着会带真实的那份回来。 */
  if (feed) feeds.set(item.id, feed);
  const info = feeds.get(item.id);
  if (!info) return;

  const uiMode = info.uiMode || "t2i";
  el.dataset.genMode = uiMode;
  card.dataset.genMode = uiMode;

  if (title) title.textContent = UI_TITLES[uiMode] || "文生图";
  if (orb) orb.innerHTML = GEN_ICONS[uiMode] || GEN_ICONS.t2i;
  if (tag) {
    const label = uiMode === "i2i" ? (info.count >= 2 ? "参考图编辑" : "") : UI_TAGS[uiMode] || "";
    tag.textContent = label;
    tag.hidden = !label;
  }

  const busy = run.phase === "loading" || run.phase === "running";
  const promptEmpty = Boolean(info.promptEmpty);
  const needsRef = uiMode === "i2i" && info.count < 1;
  const needsBase = uiMode === "inpaint" && info.count < 1;
  const needsMask = uiMode === "inpaint" && info.count >= 1 && !info.masked;
  const incomplete = promptEmpty || needsRef || needsBase || needsMask;

  /* 提示词框：三个面板都在自己面板里写，不再从别的文字面板取；
   老面板提示词为空但还连着老文字面板时，把那份文字显示出来，用户一编辑就写回面板自己 */
  const shownPrompt = item.prompt || info.prompt || "";
  if (document.activeElement !== prompt && prompt.value !== shownPrompt) {
    prompt.value = shownPrompt;
  }
  prompt.placeholder = uiMode === "inpaint" ? "描述涂抹区域要变成什么…" : "描述你想生成的画面…";
  const chars = shownPrompt.trim().length;
  if (promptCount) promptCount.textContent = `${chars} 字`;

  /* 右上角状态胶囊 */
  if (live && liveText) {
    live.classList.remove("is-ok", "is-warn", "is-busy", "is-error");
    if (busy) {
      live.classList.add("is-busy");
      liveText.textContent = run.phase === "loading" ? "提交中" : "生成中";
    } else if (run.phase === "failed") {
      live.classList.add("is-error");
      liveText.textContent = "失败";
    } else if (incomplete) {
      live.classList.add("is-warn");
      liveText.textContent = "待补全";
    } else {
      live.classList.add("is-ok");
      liveText.textContent = "就绪";
    }
  }

  /* 底部状态说明：运行态优先，其余按模式给固定引导 */
  let noteValue = "";
  let noteTone = "";
  if (busy) {
    if (run.phase === "loading") noteValue = "提交中…";
    else if (run.steps) noteValue = `生成中 · 第 ${run.step} / ${run.steps} 步`;
    else noteValue = "生成中…";
  } else if (run.phase === "failed") {
    /* 底部只放一句人话结论；完整的处理建议和接口原文点开「详情」再看 */
    noteValue = explainGenError(run.error).title;
    noteTone = "is-error";
  } else if (run.phase === "canceled") {
    noteValue = "已取消";
    noteTone = "is-warn";
  } else if (run.imageUrl && run.seconds) {
    noteValue = `生成完成 · ${run.seconds.toFixed(1)} 秒`;
    noteTone = "is-ok";
  } else if (uiMode === "i2i") {
    if (info.count === 0) {
      noteValue = "尚未添加参考图";
      noteTone = "is-warn";
    } else if (info.count === 1) {
      noteValue = "1 张参考图 · 单图改风格";
      noteTone = "is-ok";
    } else {
      noteValue = `${info.count} 张参考图 · 按参考图编辑融合生成`;
      noteTone = "is-ok";
    }
  } else if (uiMode === "inpaint") {
    noteValue = info.masked ? "已标记重绘区域" : "尚未标记重绘区域";
    noteTone = info.masked ? "is-ok" : "is-warn";
  } else if (promptEmpty) {
    noteValue = "写一句画面描述";
    noteTone = "is-warn";
  }
  if (note && noteText) {
    const failed = run.phase === "failed";
    note.hidden = !noteValue;
    note.classList.toggle("is-warn", noteTone === "is-warn");
    note.classList.toggle("is-error", noteTone === "is-error");
    note.classList.toggle("is-ok", noteTone === "is-ok");
    note.classList.toggle("is-clickable", failed);
    if (failed) {
      note.setAttribute("role", "button");
      note.setAttribute("aria-label", `${noteValue}，查看详情`);
      note.tabIndex = 0;
    } else {
      note.removeAttribute("role");
      note.removeAttribute("aria-label");
      note.removeAttribute("tabindex");
    }
    noteText.textContent = noteValue;
  }

  /* 参考图 / 重绘底图列：文生图没有这一栏 */
  if (refCol) refCol.hidden = uiMode === "t2i";
  if (tray) {
    if (uiMode === "i2i") {
      if (refTitle) refTitle.textContent = "参考图";
      if (refCount) refCount.textContent = `${info.count} 张`;
    } else if (uiMode === "inpaint") {
      if (refTitle) refTitle.textContent = "重绘底图 · 1 张";
      if (refCount) refCount.textContent = `${Math.min(1, info.count)} / 1`;
    }
    const refKey = `${uiMode}|${(info.entries || [])
      .map((entry) => `${entry.embedded ? "e" : "l"}:${entry.url || ""}:${entry.refIndex}`)
      .join(",")}|${info.baseUrl || ""}|${info.masked ? "1" : "0"}`;
    if (tray.dataset.genKey !== refKey) {
      tray.dataset.genKey = refKey;
      renderRefTray(tray, uiMode, info);
    }
  }

  if (ratio) {
    const w = Number(item.imageW) || 1024;
    const h = Number(item.imageH) || 1024;
    const isPreset = GEN_QUICK_SIZES.some((preset) => preset.w === w && preset.h === h);
    /* 用户自定义过尺寸，或者当前宽高不在常用比例档位里，就直接显示实际尺寸 */
    ratio.textContent = item.sizeCustom || !isPreset ? `尺寸 ${w} × ${h}` : `比例 ${ratioLabel(w, h)}`;
  }

  runButton.textContent = busy ? "停止" : "开始生成";
  /* 本地引擎一次只吃一张：别的面板在跑时这块的开始灰掉；API 通道按并行数放开 */
  runButton.disabled = !busy && blocked;
}