/* 从 canvas.js 拆出：gen-defaults */

import { blurFieldOutside } from "./field-focus.js";
import { accentStroke } from "../canvas-items/util.js";
import { GEN_DEFAULT_HEIGHT, GEN_DEFAULT_WIDTH, GEN_MIN_HEIGHT, GEN_MODE_LABELS, GEN_PLACE_GAP, GEN_TEXT_MAX, TEXT_DEFAULT_WIDTH, addItemElement, applyGenFields, attachGenMask, boundsOfItem, confirmDialog, current, dropGenRun, exporter, findItem, fitGenPrompt, fitImageSize, genBusyId, genMaskBases, genMaskCanvasOf, genRunMasks, genRunOf, imageCache, imageSize, itemEls, makeConnector, makeGen, makeImage, makeText, onGenRunChange, openInpaintWorkbench, openMenu, patchGenRun, patchVideoRun, persistGen, placeBlock, refreshConnectors, refreshGenMaskBase, refreshVideoPanel, scheduleItemsSave, select, showError, showToast, srcInUse, startTextEdit, store, syncGen, syncItemElement, toPngDataUrl, updatePorts, updateSelection, videoRunOf } from "../canvas.js";

/* ---------- 生图面板的参数默认值 ---------- */

/* 再生成时旧图往右让出的距离：新图占住上一张的位置，旧图一张张往右排开 */
const GEN_OUTPUT_STEP = 20;

export const genDefaultsCache = new Map();
/* 模型族的概念已经并进 provider；留一个常量给老调用兜底 */
export let genFamily = "api";
/* 面板顶部那行提示要知道当前 provider 和模型 / 工作流名；
   apiInpaintProblem 非空表示当前接口发不了重绘蒙版，局部重绘入口据此先拦一道 */
export let genEngine = { provider: "api", apiModel: "", apiInpaintProblem: "" };

export async function loadGenDefaults() {
  const value = await store.genDefaults().catch(() => null);
  if (value) genDefaultsCache.set(genFamily, value);
  return value;
}

export async function refreshGenDefaults() {
  const status = await store.genStatus().catch(() => null);
  if (status) {
    genEngine = {
      provider: status.provider === "comfyui" ? "comfyui" : "api",
      apiModel: status.apiModel || "",
      apiInpaintProblem: status.apiInpaintProblem || "",
    };
  }
  if (status?.defaults) genDefaultsCache.set(genFamily, status.defaults);
  /* 引擎状态变了：面板的开始按钮和顶部提示都重排一遍 */
  refreshGenFeeds();
  refreshGenRunButtons();
}

/* 新建面板：把当前那套默认参数带上，用户不用每块重新设。 */
export function applyGenDefaultsToItem(item) {
  const value = genDefaultsCache.get(genFamily);
  item.model = genFamily;
  if (!value) return item;
  item.imageW = value.width;
  item.imageH = value.height;
  item.steps = value.steps;
  item.cfg = value.cfg;
  item.seed = value.seed;
  item.mode = value.mode;
  item.strength = value.strength;
  item.negative = value.negative || "";
  item.refine = Boolean(value.refine);
  return item;
}

/* 面板上改的值同时记成该模型的新建默认（其它已有面板不动）。 */
export let genDefaultsTimer = 0;
export function saveGenDefaults(item) {
  clearTimeout(genDefaultsTimer);
  genDefaultsTimer = setTimeout(() => {
    const family = genFamily;
    const fallback = genDefaultsCache.get(family) || {};
    const value = {
      width: item.imageW,
      height: item.imageH,
      steps: item.steps > 0 ? item.steps : fallback.steps ?? 30,
      cfg: item.cfg > 0 ? item.cfg : fallback.cfg ?? 6,
      seed: item.seed,
      mode: item.mode,
      strength: item.strength,
      negative: item.negative || "",
      refine: Boolean(item.refine),
    };
    genDefaultsCache.set(family, value);
    store.genDefaultsSet(value, family).catch(() => {});
  }, 400);
}

/* 面板里显示的实际生效值：0 是「跟模型走」，用该模型默认补齐。 */
export function paintGenMore(item, el) {
  const more = el.querySelector(".canvas-gen-more");
  if (!more) return;
  for (const [field, value] of [
    ["imageW", item.imageW],
    ["imageH", item.imageH],
  ]) {
    const control = more.querySelector(`[data-gen-field="${field}"]`);
    if (!control || document.activeElement === control) continue;
    control.value = value ?? "";
  }
  /* 常用比例胶囊的选中态 + 「标准尺寸 / 自定义」标签 */
  const w = Number(item.imageW) || 0;
  const h = Number(item.imageH) || 0;
  let standard = false;
  for (const chip of more.querySelectorAll(".canvas-gen-size-chip")) {
    const on = Number(chip.dataset.sizeW) === w && Number(chip.dataset.sizeH) === h;
    chip.classList.toggle("is-active", on);
    if (on) standard = true;
  }
  const tag = more.querySelector(".canvas-gen-size-tag");
  if (tag) tag.textContent = standard ? "标准尺寸" : "自定义";
}

/* 常用尺寸：宽高都是 32 的倍数；超出当前模型边长上限的项在菜单里自动过滤 */
export const GEN_SIZE_PRESETS = [
  {
    label: "1K",
    items: [
      { label: "1:1 · 1024×1024", w: 1024, h: 1024 },
      { label: "3:4 · 896×1152", w: 896, h: 1152 },
      { label: "4:3 · 1152×896", w: 1152, h: 896 },
      { label: "9:16 · 768×1344", w: 768, h: 1344 },
      { label: "16:9 · 1344×768", w: 1344, h: 768 },
      { label: "2:3 · 832×1248", w: 832, h: 1248 },
      { label: "3:2 · 1248×832", w: 1248, h: 832 },
    ],
  },
  {
    label: "手机壁纸",
    items: [
      { label: "1080p 手机 · 1088×1920", w: 1088, h: 1920 },
      { label: "2K 手机 · 1440×2560", w: 1440, h: 2560 },
      { label: "16MP 竖屏 · 2304×4096", w: 2304, h: 4096 },
    ],
  },
  {
    label: "电脑壁纸",
    items: [
      { label: "1080p · 1920×1088", w: 1920, h: 1088 },
      { label: "2K · 2560×1440", w: 2560, h: 1440 },
      { label: "16MP 横屏 · 4096×2304", w: 4096, h: 2304 },
    ],
  },
  {
    label: "方形",
    items: [
      { label: "1024 × 1024", w: 1024, h: 1024 },
      { label: "2048 × 2048", w: 2048, h: 2048 },
      { label: "16MP · 4096×4096", w: 4096, h: 4096 },
    ],
  },
  {
    label: "海报 / 竖版",
    items: [
      { label: "2:3 · 1024×1536", w: 1024, h: 1536 },
      { label: "2:3 大图 · 2048×3072", w: 2048, h: 3072 },
      { label: "4:5 · 1024×1280", w: 1024, h: 1280 },
    ],
  },
  {
    label: "超宽",
    items: [
      { label: "21:9 · 2560×1088", w: 2560, h: 1088 },
      { label: "21:9 大图 · 4096×1728", w: 4096, h: 1728 },
    ],
  },
];

export function applySizePreset(item, preset) {
  if (!applyGenFields(item, { imageW: preset.w, imageH: preset.h })) return;
  persistGen(item);
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
  scheduleItemsSave();
  refreshGenPanel(item.id);
  saveGenDefaults(item);
}

/* 设置里改了接口配置：重读状态，再把每块面板的提示和开始按钮刷一遍。 */
export let genApiWatchBound = false;
export function watchGenApi() {
  if (genApiWatchBound) return;
  const listen = window.__TAURI__?.event?.listen;
  if (typeof listen !== "function") return;
  genApiWatchBound = true;
  listen("inspace:gen-api", () => {
    void refreshGenDefaults().then(() => refreshGenFeeds());
  }).catch(() => {});
}

export function attachGenPanel(el, item) {
  const bar = el.querySelector(".canvas-gen-bar");
  const prompt = el.querySelector(".canvas-gen-prompt");
  const runButton = el.querySelector(".canvas-gen-run");
  if (!bar || !prompt || !runButton) return;
  /* 只有真正的控件吃掉按下：提示词框、输入框、按钮、涂抹层；
     行与行之间、按钮与按钮之间的空白留给拖整块 */
  bar.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("textarea, input, button, select, canvas")) return;
    e.stopPropagation();
    /* 点在别的控件上（开始、尺寸胶囊…）也把光标从提示词框里收掉：
       否则按钮都按下去了，框还亮着选中态，看着像没生效。点框自己不动。 */
    blurFieldOutside(e.target);
  });
  prompt.addEventListener("input", () => {
    const target = findItem(item.id);
    if (!target) return;
    target.prompt = prompt.value.slice(0, GEN_TEXT_MAX);
    persistGen(target);
    fitGenPrompt(item.id, prompt, true);
  });
  prompt.addEventListener("keydown", (e) => {
    /* 提示词框里 Enter 就是换行；要执行请用 Ctrl/Cmd+Enter 或「开始」按钮 */
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    runOrStopGen(item.id);
  });
  runButton.addEventListener("click", () => runOrStopGen(item.id));
  /* 上一张出的图跟着块一起回来：运行态记的是「这一轮」，重开画布时从 images/ 里接上 */
  const run = genRunOf(item.id);
  if (run.phase === "idle" && !run.imageUrl && !run.previewUrl && item.src) {
    patchGenRun(item.id, { imageUrl: imageCache.get(item.src) || "" });
  }
  attachGenMask(el, item);
  /* 局部重绘面板：点取景窗（图或空白）进大画布重绘工作台；拖动面板不算点击 */
  const stage = el.querySelector(".canvas-gen-stage");
  if (stage) {
    let downAt = null;
    stage.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      downAt = { x: event.clientX, y: event.clientY };
    });
    stage.addEventListener("click", (event) => {
      if (downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 6) {
        downAt = null;
        return;
      }
      downAt = null;
      const target = findItem(item.id);
      if (!target || target.type !== "gen") return;
      if (genModeFor(target, genInputItems(target).length) !== "inpaint") return;
      const run = genRunOf(item.id);
      if (run.phase === "loading" || run.phase === "running") return;
      event.stopPropagation();
      event.preventDefault();
      void openInpaintWorkbench(item.id);
    });
  }
  /* 尺寸区：宽高输入框即时生效，五颗常用比例胶囊点一下直接套用 */
  const more = el.querySelector(".canvas-gen-more");
  const applyMore = (control, event) => {
    if (!control) return;
    event.stopPropagation();
    const target = findItem(item.id);
    if (!target) return;
    const field = control.dataset.genField;
    const value = control.type === "checkbox" ? control.checked : control.value;
    if (!applyGenFields(target, { [field]: value })) return;
    persistGen(target);
    const targetEl = itemEls.get(target.id);
    if (targetEl) syncItemElement(targetEl, target);
    scheduleItemsSave();
    refreshGenPanel(target.id);
    saveGenDefaults(target);
  };
  if (more) {
    more.addEventListener("change", (event) => applyMore(event.target.closest?.("[data-gen-field]"), event));
    /* 输入框敲一下就生效，不用等失焦：面板上没有「保存」 */
    more.addEventListener("input", (event) => {
      const control = event.target.closest?.("[data-gen-field]");
      if (!control || control.tagName === "SELECT" || control.type === "checkbox") return;
      applyMore(control, event);
    });
    more.addEventListener("click", (event) => {
      const chip = event.target.closest?.(".canvas-gen-size-chip");
      if (!chip) return;
      event.stopPropagation();
      const target = findItem(item.id);
      if (!target) return;
      applySizePreset(target, { w: Number(chip.dataset.sizeW), h: Number(chip.dataset.sizeH) });
    });
  }
  /* 局部重绘面板默认不自动进涂抹态：取景窗先当工作台入口，想直接补一笔再点「涂抹」 */
  syncGen(el, item, genFeedOf(item), { blocked: otherGenBlocked(item.id) });
  paintGenMore(item, el);
  fitGenPrompt(item.id, prompt);
  void refreshGenMaskBase(item);
}

/* 本地引擎一次只吃一张：别的面板在跑时这块的开始要灰掉；走 API 放开并行 */
export function otherGenBlocked(id) {
  if (genEngine.provider === "api") return false;
  const busy = genBusyId();
  return Boolean(busy && busy !== id);
}

/* 运行态变了：把所有生图面板的「开始/停止」按新的占用情况重排一遍 */
export function refreshGenRunButtons() {
  if (!current) return;
  for (const item of current.items) {
    if (item.type !== "gen") continue;
    const el = itemEls.get(item.id);
    const btn = el?.querySelector(".canvas-gen-run");
    if (!btn) continue;
    const run = genRunOf(item.id);
    const busy = run.phase === "loading" || run.phase === "running";
    btn.textContent = busy ? "停止" : run.imageUrl || item.src ? "再生成一张" : "开始生成";
    btn.disabled = !busy && otherGenBlocked(item.id);
  }
}

onGenRunChange(refreshGenRunButtons);

export function refreshGenPanel(id) {
  const item = findItem(id);
  const el = itemEls.get(id);
  if (!item || !el) return;
  syncGen(el, item, genFeedOf(item), { blocked: otherGenBlocked(item.id) });
  paintGenMore(item, el);
  /* 只量不涨：打开画布、拖块、连线、刷新引擎状态都会走到这里，
     这些都该保持用户上次的尺寸。提示词变长由输入/改词那一趟单独 grow */
  fitGenPrompt(id, el.querySelector(".canvas-gen-prompt"), false);
}

/* 面板上那一行进料提示：接了几张、这一张会按哪档走。
   连线一改就有新答案，所以 refreshConnectors 末尾统一刷一遍。 */
export function genFeedOf(item) {
  const sources = genInputItems(item);
  const mode = genModeFor(item, sources.length);
  const base = GEN_MODE_LABELS[mode] || mode;
  const label =
    genEngine.provider === "api"
      ? `${base} · API${genEngine.apiModel ? ` ${genEngine.apiModel}` : ""}`
      : `${base} · ComfyUI${genEngine.apiModel ? ` ${genEngine.apiModel}` : ""}`;
  const texts = genTextSources(item);
  const prompt = genPromptOf(item);
  const sourceName = texts.length > 1 ? `${texts.length} 块文字` : texts[0]?.treeName?.trim() || "文字面板";
  return {
    mode,
    label,
    count: sources.length,
    baseUrl: genMaskBases.get(item.id) || "",
    bound: texts.length > 0,
    sourceCount: texts.length,
    sourceName,
    prompt,
    promptEmpty: !prompt.trim(),
  };
}

export function refreshGenFeeds() {
  if (!current) return;
  for (const item of current.items) {
    if (item.type === "gen") void refreshGenMaskBase(item);
    if (item.type === "gen") refreshGenPanel(item.id);
    if (item.type === "genvideo") refreshVideoPanel(item.id);
  }
}

/* 这一轮没出成：把上一次那张接回来显示。文件还在盘上，取景窗不该空着。 */
export function keepLastGenImage(id) {
  const item = findItem(id);
  /* 块不在当前画布（用户切走了）：手上没有它的 src，就别去动 imageUrl，
     留着刚才那次真实结果——切回来还要靠它显示 */
  if (!item) return;
  patchGenRun(id, { imageUrl: item.src ? imageCache.get(item.src) || "" : "" });
}

/* 连到生图面板上的文字面板：它的文字就是提示词，不算输入图。
   多块文字一起连进来时按连线顺序拼起来，和「参考重绘」吃多张图是一个思路。 */
export function genTextSources(item) {
  const out = [];
  for (const link of current?.items || []) {
    if (link.type !== "connector" || link.to?.item !== item.id) continue;
    const source = findItem(link.from?.item);
    if (source && source.type === "text" && source.id !== item.id && !out.includes(source)) out.push(source);
  }
  return out;
}

/* 面板实际要发的提示词：有文字面板连着就实时读它；局部重绘只认文字面板，其它档位没连时退回面板自己的输入框。 */
export function genPromptOf(item) {
  const texts = genTextSources(item);
  if (texts.length) {
    return texts
      .map((text) => String(text.text || "").trim())
      .filter(Boolean)
      .join("\n");
  }
  if (genModeFor(item, genInputItems(item).length) === "inpaint") return "";
  return String(item.prompt || "");
}

/* 文字面板里的字变了：所有连着它的生图面板立刻重画提示来源与空态提示。 */
export function refreshGenBoundToText(textId) {
  if (!current) return;
  for (const item of current.items) {
    if (item.type !== "gen") continue;
    if (genTextSources(item).some((text) => text.id === textId)) refreshGenPanel(item.id);
  }
}

/* 视口外/还没量出高度的文字块兜底：用它自己的坐标和宽度，高度按两行文字估。 */
function itemBoundsFallback(item) {
  return {
    x: Number(item.x) || 0,
    y: Number(item.y) || 0,
    w: Number(item.w) || GEN_DEFAULT_WIDTH,
    h: Number(item.h) || 64,
  };
}

/* 图生图自动带的空文字面板：高度给够两三行提示词，宽度和生图面板对齐 */
const GEN_PROMPT_HEIGHT = 96;

/* 自动给图生图配的提示词文字面板摆在生图面板正上方；上方已有别的块就继续往上让，
   不去推挤画布上原有内容。 */
function promptSpotAbove(x, startY, w, h, ignoreIds) {
  let y = startY;
  for (let guard = 0; guard < 60; guard += 1) {
    const hit = current.items.find(
      (other) =>
        other.type !== "connector" &&
        !ignoreIds.has(other.id) &&
        Number.isFinite(other.x) &&
        Number.isFinite(other.y) &&
        other.x < x + w + GEN_PLACE_GAP &&
        other.x + (other.w || 0) + GEN_PLACE_GAP > x &&
        y < other.y + (other.h || 0) + GEN_PLACE_GAP &&
        y + h + GEN_PLACE_GAP > other.y,
    );
    if (!hit) break;
    y = hit.y - h - GEN_PLACE_GAP;
  }
  return y;
}

/* 图片面板浮条上的「图生图」：当前图片右侧接出生图面板（图片当输入图，模式自动推断为 i2i），
   同时在生图面板正上方放一块空的提示词文字面板并连进去，拿焦点让用户直接写描述。
   空文字面板带一圈可见边框：既一眼找得到，也不会在不写内容失焦时被空文字回收规则删掉。
   这张图片已经连过生图面板时不再新建，直接选中已有的那一块。 */
export function insertGenFromImage(imageId) {
  if (!current) return null;
  const image = findItem(imageId);
  if (!image || image.type !== "image") return null;
  for (const link of current.items) {
    if (link.type !== "connector" || link.from?.item !== image.id) continue;
    const existing = findItem(link.to?.item);
    if (existing && existing.type === "gen") {
      select(existing.id);
      showToast("已选中这张图的图生图面板");
      return existing;
    }
  }
  const bounds = boundsOfItem(image.id) || itemBoundsFallback(image);
  const w = GEN_DEFAULT_WIDTH;
  const h = GEN_DEFAULT_HEIGHT;
  const genX = bounds.x + bounds.w + GEN_PLACE_GAP;
  const genY = bounds.y + (bounds.h - h) / 2;
  shiftBlocksForPlace(image, genX, genY, w, h);

  const gen = applyGenDefaultsToItem(makeGen(genX, genY, w, h));
  gen.mode = "auto";
  gen.outputId = "";
  current.items.push(gen);
  addItemElement(gen);
  persistGen(gen);

  const promptW = TEXT_DEFAULT_WIDTH;
  const promptH = GEN_PROMPT_HEIGHT;
  const promptX = genX + (w - promptW) / 2;
  const ignore = new Set([image.id, gen.id]);
  const promptY = promptSpotAbove(promptX, genY - GEN_PLACE_GAP - promptH, promptW, promptH, ignore);
  const prompt = makeText(promptX, promptY, promptW, promptH);
  prompt.bordered = true;
  prompt.borderColor = accentStroke();
  prompt.h = promptH;
  prompt.minH = promptH;
  current.items.push(prompt);
  addItemElement(prompt);

  const imageLink = makeConnector(image.id, "right", gen.id);
  imageLink.to.side = "left";
  current.items.push(imageLink);
  addItemElement(imageLink);

  const promptLink = makeConnector(prompt.id, "bottom", gen.id);
  promptLink.to.side = "top";
  current.items.push(promptLink);
  addItemElement(promptLink);

  refreshConnectors();
  refreshGenFeeds();
  updateSelection();
  updatePorts();
  scheduleItemsSave();
  /* 焦点直接落进空提示词框：点完图生图就能开始打字 */
  startTextEdit(prompt.id);
  return gen;
}

/* 新开的生图面板上方配一块空提示词文字面板：宽度与生图面板对齐，
   上方已有别的块就继续往上让；带一圈主题色边框，空着失焦也不会被回收。 */
function addPromptPanelAbove(gen, ignoreIds = new Set()) {
  const promptW = TEXT_DEFAULT_WIDTH;
  const promptH = GEN_PROMPT_HEIGHT;
  const promptX = gen.x + (gen.w - promptW) / 2;
  const ignore = new Set(ignoreIds);
  ignore.add(gen.id);
  const promptY = promptSpotAbove(promptX, gen.y - GEN_PLACE_GAP - promptH, promptW, promptH, ignore);
  const prompt = makeText(promptX, promptY, promptW, promptH);
  prompt.bordered = true;
  prompt.borderColor = accentStroke();
  prompt.h = promptH;
  prompt.minH = promptH;
  current.items.push(prompt);
  addItemElement(prompt);
  const link = makeConnector(prompt.id, "bottom", gen.id);
  link.to.side = "top";
  current.items.push(link);
  addItemElement(link);
  return prompt;
}

/* 图片多选工具条上的「参考图编辑」：选中的多张图片按从上到下、从左到右排好，
   一起连到它们整体包围盒右侧新开的生图面板（显式 edit 模式），
   面板上方再配一块聚焦的空文字面板。同一批图片已经连过生图面板时直接复用。 */
export function insertGenFromImages(imageIds) {
  if (!current) return null;
  const picked = (Array.isArray(imageIds) ? imageIds : [])
    .map((id) => findItem(id))
    .filter((item) => item && item.type === "image");
  if (picked.length < 2) return null;
  const keyOf = (list) => list.map((item) => item.id).sort().join("|");
  const pickedKey = keyOf(picked);
  for (const item of current.items) {
    if (item.type !== "gen") continue;
    const inputs = genInputItems(item).filter((source) => source.type === "image");
    if (
      inputs.length === picked.length &&
      keyOf(inputs) === pickedKey &&
      genModeFor(item, inputs.length) === "edit"
    ) {
      select(item.id);
      showToast("已选中这批图片的参考图编辑面板");
      return item;
    }
  }

  /* 排成阅读顺序：同一行（顶边相差 48px 内）从左到右，不同行从上到下 */
  const entries = picked.map((item) => ({ item, box: boundsOfItem(item.id) || itemBoundsFallback(item) }));
  const rows = [];
  for (const entry of entries) {
    let row = rows.find((candidate) => Math.abs(candidate.y - entry.box.y) <= 48);
    if (!row) {
      row = { y: entry.box.y, entries: [] };
      rows.push(row);
    }
    row.entries.push(entry);
  }
  rows.sort((a, b) => a.y - b.y);
  for (const row of rows) row.entries.sort((a, b) => a.box.x - b.box.x);
  const ordered = rows.flatMap((row) => row.entries.map((entry) => entry.item));

  const minY = Math.min(...entries.map((entry) => entry.box.y));
  const maxX = Math.max(...entries.map((entry) => entry.box.x + entry.box.w));
  const maxY = Math.max(...entries.map((entry) => entry.box.y + entry.box.h));
  const w = GEN_DEFAULT_WIDTH;
  const h = GEN_DEFAULT_HEIGHT;
  const genX = maxX + GEN_PLACE_GAP;
  const genY = (minY + maxY) / 2 - h / 2;
  shiftBlocksForPlace({ x: maxX, w: 0 }, genX, genY, w, h);

  const gen = applyGenDefaultsToItem(makeGen(genX, genY, w, h));
  gen.mode = "edit";
  gen.outputId = "";
  current.items.push(gen);
  addItemElement(gen);
  persistGen(gen);

  for (const source of ordered) {
    const link = makeConnector(source.id, "right", gen.id);
    link.to.side = "left";
    current.items.push(link);
    addItemElement(link);
  }

  const prompt = addPromptPanelAbove(gen, new Set(ordered.map((item) => item.id)));
  refreshConnectors();
  refreshGenFeeds();
  updateSelection();
  updatePorts();
  scheduleItemsSave();
  startTextEdit(prompt.id);
  showToast(`已接入 ${ordered.length} 张参考图，按顺序对应图1、图2…`);
  return gen;
}

/* 图片浮条上的「局部重绘」：先预检当前接口能不能发重绘蒙版，
   发不了就直接说明原因和出路，不建一个点了也没用的面板；
   能发时在图片右侧接出 inpaint 生图面板 + 上方空文字面板，再打开大画布重绘工作台。 */
export function insertGenInpaint(imageId) {
  if (!current) return null;
  const image = findItem(imageId);
  if (!image || image.type !== "image") return null;
  const problem = String(genEngine.apiInpaintProblem || "").trim();
  if (problem) {
    void confirmDialog({
      title: "当前接口不支持局部重绘",
      message: `${problem}。\n\n可以到「设置 → AI 生图」换成支持蒙版的 OpenAI Images 兼容协议；也可以先用「参考图编辑」，把选中的图片交给生图面板做整体重绘。`,
      okText: "知道了",
      cancelText: "",
    });
    return null;
  }
  for (const link of current.items) {
    if (link.type !== "connector" || link.from?.item !== image.id) continue;
    const existing = findItem(link.to?.item);
    if (
      existing &&
      existing.type === "gen" &&
      genModeFor(existing, genInputItems(existing).length) === "inpaint" &&
      genInputItems(existing).length === 1
    ) {
      select(existing.id);
      void openInpaintWorkbench(existing.id);
      return existing;
    }
  }
  const bounds = boundsOfItem(image.id) || itemBoundsFallback(image);
  const w = GEN_DEFAULT_WIDTH;
  const h = GEN_DEFAULT_HEIGHT;
  const genX = bounds.x + bounds.w + GEN_PLACE_GAP;
  const genY = bounds.y + (bounds.h - h) / 2;
  shiftBlocksForPlace(image, genX, genY, w, h);

  const gen = applyGenDefaultsToItem(makeGen(genX, genY, w, h));
  gen.mode = "inpaint";
  gen.outputId = "";
  current.items.push(gen);
  addItemElement(gen);
  persistGen(gen);

  const link = makeConnector(image.id, "right", gen.id);
  link.to.side = "left";
  current.items.push(link);
  addItemElement(link);

  addPromptPanelAbove(gen, new Set([image.id]));
  refreshConnectors();
  refreshGenFeeds();
  updateSelection();
  updatePorts();
  scheduleItemsSave();
  select(gen.id);
  void (async () => {
    try {
      await refreshGenMaskBase(gen);
    } catch {
      /* 底图读不到时工作台里会给出提示 */
    }
    if (!current || !findItem(gen.id)) return;
    openInpaintWorkbench(gen.id);
  })();
  return gen;
}

/* 文字面板浮条上的「文生图」：在文字块右侧连出一块生图面板。
   这块文字已经连过生图面板时不再新建，直接选中已有的那一块。 */
export function insertGenFromText(textId) {
  if (!current) return null;
  const text = findItem(textId);
  if (!text || text.type !== "text") return null;
  for (const link of current.items) {
    if (link.type !== "connector" || link.from?.item !== text.id) continue;
    const existing = findItem(link.to?.item);
    if (existing && existing.type === "gen") {
      select(existing.id);
      showToast("已选中这块文字的文生图面板");
      return existing;
    }
  }
  const bounds = boundsOfItem(text.id) || itemBoundsFallback(text);
  const w = GEN_DEFAULT_WIDTH;
  const h = GEN_DEFAULT_HEIGHT;
  const placeX = bounds.x + bounds.w + GEN_PLACE_GAP;
  const placeY = bounds.y + (bounds.h - h) / 2;
  shiftBlocksForPlace(text, placeX, placeY, w, h);
  const gen = applyGenDefaultsToItem(makeGen(placeX, placeY, w, h));
  gen.mode = "auto";
  gen.outputId = "";
  current.items.push(gen);
  addItemElement(gen);
  persistGen(gen);
  const connector = makeConnector(text.id, "right", gen.id);
  connector.to.side = "left";
  current.items.push(connector);
  addItemElement(connector);
  refreshConnectors();
  select(gen.id);
  scheduleItemsSave();
  return gen;
}

/* 面板的进料口就是连线：谁用线连到这块，谁就是输入图。
   文字面板连进来另算「提示词来源」，不当输入图；
   一条线 = 拿那张当底图重绘，多条线 = 几张一起当参考图。
   块上明写了 t2i / i2i / edit 才盖掉这个推断——画风锚点那种「只有一张、
   但它是参考图不是底图」就得明写。 */
export function genInputItems(item) {
  const out = [];
  for (const link of current?.items || []) {
    if (link.type !== "connector" || link.to?.item !== item.id) continue;
    const source = findItem(link.from?.item);
    if (source && source.id !== item.id && source.type !== "text" && !out.includes(source)) out.push(source);
  }
  return out;
}

export function genModeFor(item, count) {
  /* upscale 依赖本地放大模型，已随本地引擎移除：老块上还留着它时按 auto 重新推断 */
  const stated = item.mode && item.mode !== "auto" && item.mode !== "upscale" ? item.mode : "";
  if (stated) return stated;
  if (!count) return "t2i";
  return count === 1 ? "i2i" : "edit";
}

/* 一块东西画成引擎能吃的 PNG。图片块和面板自己那张都在 images/ 里，读字节就行；
   画面块是矢量，走导出那套光栅化。 */
export async function genInputPng(item) {
  const space = current?.meta?.id;
  if (!space) throw new Error("没有打开的画布");
  if (item.type === "image" || (item.type === "gen" && item.src)) {
    return toPngDataUrl(await store.imageData(space, item.src, Boolean(item.linked)));
  }
  if (item.type === "picture") {
    /* 走导出那条光栅化：只画这一块，位图底会内联成 data:，纸色和笔迹都在 */
    const shot = await exporter.snapshot({
      region: { x: item.x, y: item.y, w: item.w, h: item.h },
      only: item.id,
      maxSide: 1024,
    });
    return `data:image/png;base64,${shot.data}`;
  }
  throw new Error(`「${item.type}」这块当不了输入图`);
}

export function runOrStopGen(id) {
  const item = findItem(id);
  if (!item || item.type !== "gen") return;
  const run = genRunOf(id);
  if (run.phase === "loading" || run.phase === "running") {
    void stopGen(id);
    return;
  }
  /* 本地引擎一次一张由后端拒绝；API 通道按设置并行，这里不拦 */
  /* 放大这一档不读提示词，那句「先写一句提示词」在这儿是拦错人 */
  const mode = genModeFor(item, genInputItems(item).length);
  const prompt = genPromptOf(item).trim();
  if (!prompt) {
    if (mode === "inpaint") {
      showError(genTextSources(item).length ? "在文字面板里写下：涂红区域要变成什么" : "先接入文字面板，写下涂红区域要变成什么");
    }
    else if (mode === "edit") showError("写下要改成什么，可以用「图1、图2」指代参考图");
    else showError(genTextSources(item).length ? "文字面板还是空的，先写几句画面描述" : "先写一句提示词");
    return;
  }
  patchGenRun(id, {
    phase: "loading",
    step: 0,
    steps: item.steps,
    previewUrl: "",
    imageUrl: "",
    error: "",
    /* 记下这一轮属于哪个画布：跑完时可能已经切到别处了 */
    canvasId: current?.meta.id || "",
  });
  refreshGenPanel(id);
  void startGenRun(item);
}

export async function startGenRun(item) {
  const id = item.id;
  const fail = (text) => {
    patchGenRun(id, { phase: "failed", error: text });
    keepLastGenImage(id);
    refreshGenPanel(id);
  };
  let body;
  try {
    const sources = genInputItems(item);
    const mode = genModeFor(item, sources.length);
    /* 一张一张取，别攒：一张就是几 MB 的 base64，同时来几张没意义 */
    const images = [];
    if (mode !== "t2i") {
      for (const source of sources) images.push(await genInputPng(source));
    }
    let mask = genRunMasks.get(id) || "";
    if (!mask && mode === "inpaint") {
      const canvas = genMaskCanvasOf(itemEls.get(id));
      if (!canvas) throw new Error("遮罩层没准备好，重开一下面板再试");
      mask = canvas.toDataURL("image/png");
    }
    genRunMasks.delete(id);
    body = {
      block: id,
      prompt: genPromptOf(item).trim(),
      mask,
      width: item.imageW,
      height: item.imageH,
      mode,
      images,
    };
  } catch (error) {
    fail(String(error?.message || error || "输入图取不出来"));
    return;
  }
  store.genStart(body).catch((error) => {
    const text = String(error?.message || error || "出图失败");
    if (genRunOf(id).phase === "canceled" || text === "已取消") {
      patchGenRun(id, { phase: "canceled" });
      refreshGenPanel(id);
      return;
    }
    fail(text);
  });
}

export async function stopGen(id) {
  /* 点了就是停了，先按画面判；后端那边走它的硬取消，不用这儿等 */
  patchGenRun(id, { phase: "canceled" });
  refreshGenPanel(id);
  await store.genCancel(id).catch(() => {});
}

/* 落图时右边放不下：把面板右侧、和新图同一水平线的块整体右移，给新图片留出位置。
   只看块的起点在不在面板右边缘之外；垂直不重叠的块属于别的行，不动。
   连线跟着端点重算，不参与平移。 */
export function shiftBlocksForPlace(panel, x, y, width, height, ignoreId = "") {
  if (!current) return;
  const right = x + width + GEN_PLACE_GAP;
  const threshold = panel.x + panel.w;
  const blocks = current.items.filter(
    (other) =>
      other !== panel &&
      other.id !== ignoreId &&
      other.type !== "connector" &&
      Number.isFinite(other.x) &&
      other.x >= threshold &&
      other.y < y + height &&
      other.y + (other.h || 0) > y,
  );
  if (!blocks.length) return;
  const nearest = Math.min(...blocks.map((block) => block.x));
  if (right <= nearest) return;
  const delta = right - nearest;
  for (const block of blocks) {
    block.x += delta;
    const el = itemEls.get(block.id);
    if (el) syncItemElement(el, block);
  }
  refreshConnectors();
  updateSelection();
  updatePorts();
  scheduleItemsSave();
}

export async function placeGenImage(id) {
  const item = findItem(id);
  const run = genRunOf(id);
  if (!item || !item.src || run.phase === "loading" || run.phase === "running" || !current) return null;
  const canvasId = current.meta.id;
  try {
    /* 落图是复制不是搬走：面板接着显示它那张，图片块自己带一份文件，
       删哪一块都不该把另一块清空 */
    const rel = await store.duplicatePictureImage(canvasId, item.src, false, canvasId);
    if (!current || current.meta.id !== canvasId) return null;
    const url = imageCache.get(rel) || (await store.imageUrl(canvasId, rel, false).catch(() => ""));
    imageCache.set(rel, url || null);
    const size = await imageSize(url || run.imageUrl);
    const fit = fitImageSize(size.width, size.height);
    const placeX = item.x + item.w + GEN_PLACE_GAP;
    shiftBlocksForPlace(item, placeX, item.y, fit.w, fit.h);
    return placeBlock(makeImage(placeX, item.y, fit.w, fit.h, rel));
  } catch (error) {
    showError(error);
    return null;
  }
}

/* 出图完成后的普通图片面板：第一次落在生图面板右侧并连线；
   再生成时新图占住上一张的位置，上一张和更早的图一起往右让 20px，旧图保留成独立图片面板。
   它和别的图片面板完全一样，不挂角标、不带落图按钮；生图面板只负责把它接好。 */
async function syncGenOutput(target, rel, dataUrl, oldSrc) {
  const canvasId = current.meta.id;
  const size = await imageSize(dataUrl || imageCache.get(rel) || "");
  if (!current || current.meta.id !== canvasId || !findItem(target.id)) return null;
  const fit = fitImageSize(size.width, size.height);
  const bounds = boundsOfItem(target.id) || itemBoundsFallback(target);

  let output = target.outputId ? findItem(target.outputId) : null;
  if (output && output.type !== "image") output = null;

  /* 上一张和更早的历史图都跟着往右挪 20px，给新图腾出原来那一格 */
  const shifted = [];
  const seen = new Set();
  if (output) {
    for (const id of Array.isArray(target.outputHistory) ? target.outputHistory : []) {
      if (!id || id === output.id || seen.has(id)) continue;
      const old = findItem(id);
      if (!old || old.type !== "image") continue;
      seen.add(id);
      shifted.push(id);
    }
    seen.add(output.id);
    shifted.push(output.id);
  }
  const anchor = output ? { x: output.x, y: output.y } : null;
  for (const id of shifted) {
    const old = findItem(id);
    if (!old) continue;
    old.x += GEN_OUTPUT_STEP;
    const el = itemEls.get(id);
    if (el) syncItemElement(el, old);
  }

  /* 有旧图就占旧图的位置；第一次出图或旧图已被删掉时，按生图面板右侧正常摆位 */
  let placeX;
  let placeY;
  if (anchor) {
    placeX = anchor.x;
    placeY = anchor.y;
  } else {
    placeX = bounds.x + bounds.w + GEN_PLACE_GAP;
    placeY = bounds.y + (bounds.h - fit.h) / 2;
    shiftBlocksForPlace(target, placeX, placeY, fit.w, fit.h);
  }

  const prevOutputId = output?.id || "";
  const image = placeBlock(makeImage(placeX, placeY, fit.w, fit.h, rel));
  if (prevOutputId) {
    target.outputHistory = shifted.filter((id) => id !== prevOutputId).concat(prevOutputId);
  } else {
    target.outputHistory = (Array.isArray(target.outputHistory) ? target.outputHistory : []).filter(
      (id) => id !== image.id && findItem(id)?.type === "image",
    );
  }
  target.outputId = image.id;
  select(target.id);

  /* 连线跟着最新那张走：旧图留成没有连线的独立图片面板 */
  let connector = prevOutputId
    ? current.items.find(
        (link) =>
          link.type === "connector" && link.from?.item === target.id && link.to?.item === prevOutputId,
      )
    : null;
  if (connector) {
    connector.to.item = image.id;
  } else {
    connector = makeConnector(target.id, "right", image.id);
    connector.to.side = "left";
    current.items.push(connector);
    addItemElement(connector);
  }
  refreshConnectors();
  updateSelection();
  updatePorts();
  scheduleItemsSave();
  if (oldSrc && oldSrc !== rel && !srcInUse(oldSrc)) {
    void store.deleteCanvasImage(canvasId, oldSrc, false).catch(() => {});
  }
  return image;
}

export async function onGenDone(payload) {
  const id = payload.block;
  const run = genRunOf(id);
  const dataUrl = payload.dataUrl || "";
  /* 结果要落回「发起这一轮的那个画布」：出图是后台跑的，跑完时用户多半已经切走了。
     那时候 findItem 查不到块——那不叫「块被删了」，只是不在眼前。 */
  const canvasId = run.canvasId || current?.meta.id || "";
  patchGenRun(id, {
    phase: dataUrl ? "idle" : "failed",
    step: payload.steps || 0,
    seconds: payload.seconds || 0,
    previewUrl: "",
    imageUrl: dataUrl,
    error: dataUrl ? "" : "出图失败：结果是空的",
  });
  refreshGenPanel(id);
  if (!dataUrl) {
    keepLastGenImage(id);
    refreshGenPanel(id);
    return;
  }
  const comma = dataUrl.indexOf(",");
  if (!canvasId || comma < 0) return;
  try {
    const rel = await store.saveCanvasImage(canvasId, dataUrl.slice(comma + 1), "png");
    /* 存图也要等，这期间可能又切了一次：按「此刻那块在不在眼前」决定怎么落 */
    if (current && current.meta.id === canvasId) {
      const target = findItem(id);
      if (!target) {
        /* 块在那个画布里被删了，刚存的图没用了 */
        void store.deleteCanvasImage(canvasId, rel, false).catch(() => {});
        dropGenRun(id);
        return;
      }
      const old = target.src;
      target.src = rel;
      imageCache.set(rel, dataUrl);
      scheduleItemsSave();
      await syncGenOutput(target, rel, dataUrl, old);
      refreshGenPanel(target.id);
      return;
    }
    /* 那块不在眼前：只改那个画布里这一块的一条 src。
       不能走整份读-改-写——用户可能正在那画布上动别的块，会被盖掉。
       旧图这里不回收：srcInUse 查的是当前画布，拿它去判会把别人在用的图删了。 */
    const ok = await store.patchCanvasItem(canvasId, id, { src: rel });
    if (!ok) {
      void store.deleteCanvasImage(canvasId, rel, false).catch(() => {});
      dropGenRun(id);
    }
  } catch (error) {
    showError(error);
  }
}

export function setupGenEvents() {
  const listen = window.__TAURI__?.event?.listen;
  if (!listen) return;
  const on = (name, handler) => {
    Promise.resolve(listen(name, (event) => handler(event?.payload))).catch(() => {});
  };
  /* 这几条都**不能**拿 findItem 判断块在不在：出图是后台跑的，用户随时可能切到
     别的画布，那时 findItem 一律返回 null，进度和成品就被当成「块没了」丢掉。
     运行态 runs 是按块 id 存的，跨画布本来就在；面板刷新对「块不在眼前」也容错。 */
  on("gen-progress", (payload) => {
    if (!payload?.block) return;
    patchGenRun(payload.block, { phase: "running", step: payload.step, steps: payload.steps });
    refreshGenPanel(payload.block);
  });
  on("gen-preview", (payload) => {
    if (!payload?.block) return;
    patchGenRun(payload.block, {
      phase: "running",
      step: payload.step,
      steps: payload.steps,
      previewUrl: payload.dataUrl || "",
    });
    refreshGenPanel(payload.block);
  });
  on("gen-done", (payload) => {
    if (payload) void onGenDone(payload);
  });
  on("gen-failed", (payload) => {
    if (!payload?.block) return;
    patchGenRun(payload.block, {
      phase: payload.canceled ? "canceled" : "failed",
      error: payload.error || "",
    });
    keepLastGenImage(payload.block);
    refreshGenPanel(payload.block);
  });
}

/* 视频任务的回执：进度写进这一块的运行态，面板据此画「排队中/生成中」；
   出片路径也在这里，点「落图」时从这儿取。 */
export function setupVideoEvents() {
  const listen = window.__TAURI__?.event?.listen;
  if (!listen) return;
  const on = (name, handler) => {
    Promise.resolve(listen(name, (event) => handler(event?.payload))).catch(() => {});
  };
  on("video-progress", (payload) => {
    if (!payload?.block) return;
    patchVideoRun(payload.block, {
      phase: "running",
      label: payload.label || "生成中",
      waited: payload.waited || 0,
    });
    refreshVideoPanel(payload.block);
  });
  on("video-done", (payload) => {
    if (!payload?.block) return;
    patchVideoRun(payload.block, {
      phase: "done",
      path: payload.path || "",
      seconds: payload.seconds || 0,
      label: "",
    });
    refreshVideoPanel(payload.block);
  });
  on("video-failed", (payload) => {
    if (!payload?.block) return;
    patchVideoRun(payload.block, {
      phase: payload.canceled ? "canceled" : "failed",
      error: payload.error || "",
      canceled: Boolean(payload.canceled),
    });
    refreshVideoPanel(payload.block);
  });
  /* 生成中每秒刷一遍面板：后端 5 秒才报一次，秒数不能让用户数着事件跳 */
  setInterval(() => {
    if (!current) return;
    for (const item of current.items) {
      if (item.type === "genvideo" && videoRunOf(item.id).phase === "running") {
        refreshVideoPanel(item.id);
      }
    }
  }, 1000);
}
