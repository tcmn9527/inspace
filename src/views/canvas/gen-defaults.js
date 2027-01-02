/* 从 canvas.js 拆出：gen-defaults */

import { GEN_IMAGE_MAX, GEN_IMAGE_MIN, GEN_QUICK_SIZES, snapGenSize } from "../canvas-items.js";
import { openCanvasImagePicker, openImageSourcePopover } from "../markdown-image-picker.js";
import { explainGenError } from "./gen-errors.js";
import { blurFieldOutside } from "./field-focus.js";
import { canvasPanelDataUrl, GEN_DEFAULT_WIDTH, GEN_PLACE_GAP, GEN_TEXT_MAX, addItemElement, applyGenFields, attachGenMask, boundsOfItem, current, dropGenRun, exporter, fileToDataUrl, findItem, fitImageSize, genBusyId, genMaskBases, genMaskCanvasOf, genMaskState, genRunMasks, genRunOf, imageCache, imageSize, itemEls, listWxEmbeddablePanels, makeImage, onGenRunChange, openImageExternally, openInpaintWorkbench, panelThumb, patchGenRun, patchVideoRun, persistGen, placeBlock, refreshConnectors, refreshGenMaskBase, refreshVideoPanel, resetGenMask, scheduleItemsSave, select, showError, showToast, srcInUse, store, syncGen, syncItemElement, toPngDataUrl, updatePorts, updateSelection, videoRunOf } from "../canvas.js";

/* ---------- 生图面板的参数默认值 ---------- */

/* 再生成时旧图往右让出的距离：新图占住上一张的位置，旧图一张张往右排开 */
const GEN_OUTPUT_STEP = 20;

export const genDefaultsCache = new Map();
/* 模型族的概念已经并进 provider；留一个常量给老调用兜底 */
export let genFamily = "api";
/* 面板顶部那行提示要知道当前 provider 和模型 / 工作流名；
   apiInpaintProblem 非空表示当前接口发不了重绘蒙版 */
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

/* 新建面板：把当前那套默认参数带上，用户不用每块重新设。
   档位由创建入口决定（文生图 / 图生图 / 局部重绘），不再从旧默认里继承 mode。 */
export function applyGenDefaultsToItem(item) {
  const value = genDefaultsCache.get(genFamily);
  item.model = genFamily;
  if (!value) return item;
  item.imageW = value.width;
  item.imageH = value.height;
  item.steps = value.steps;
  item.cfg = value.cfg;
  item.seed = value.seed;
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

export function applySizePreset(item, preset, custom = false) {
  if (!applyGenFields(item, { imageW: preset.w, imageH: preset.h })) return;
  item.sizeCustom = Boolean(custom);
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

/* ---------- 面板内嵌的参考图 / 重绘底图 ---------- */

/* 面板自己的 refs：画布 images/ 下的相对路径，落盘在 genpanels/<块id>.json */
export function genRefsOf(item) {
  return Array.isArray(item?.refs) ? item.refs.filter((src) => typeof src === "string" && src) : [];
}

/* 可当参考图来源的全部条目：内嵌 refs 在前，老面板连进来的图片/画面在后。
   entry 里带上已解析的显示地址 url，显示层不用自己去查缓存。 */
export function genRefEntries(item) {
  const out = [];
  const urlOf = (src) => (src ? imageCache.get(src) || "" : "");
  genRefsOf(item).forEach((src, index) => {
    out.push({
      src,
      url: urlOf(src),
      linked: false,
      embedded: true,
      refIndex: index,
      label: `图${index + 1}`,
    });
  });
  for (const source of genInputItems(item)) {
    if (!source || source.type === "text") continue;
    out.push({
      src: source.src || "",
      url: urlOf(source.src),
      linked: Boolean(source.linked),
      embedded: false,
      refIndex: -1,
      sourceId: source.id,
      label: source.type === "image" ? "连线图片" : "画布画面",
    });
  }
  return out;
}

export function genRefCount(item) {
  return genRefEntries(item).length;
}

/* 显示口径：三个独立面板。老数据的 auto 按连进来的图推断，edit 归到「图生图（多图即参考图编辑）」 */
export function genUiMode(item, count) {
  const stated = item.mode && item.mode !== "auto" && item.mode !== "upscale" ? item.mode : "";
  if (stated === "inpaint") return "inpaint";
  if (stated === "t2i") return "t2i";
  if (stated === "i2i" || stated === "edit") return "i2i";
  const n = count === undefined ? genRefCount(item) : count;
  return n ? "i2i" : "t2i";
}

/* 把没涂过的遮罩重置回黑底，并把「已涂抹」状态清掉 */
function clearGenMaskState(id) {
  const canvas = genMaskCanvasOf(itemEls.get(id));
  if (canvas) resetGenMask(canvas);
  genMaskState.delete(id);
  genRunMasks.delete(id);
}

/* 给控件一个短促的错误抖动/闪烁提示 */
function flashGenClass(node, className, ms = 650) {
  if (!node) return;
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
  setTimeout(() => node.classList.remove(className), ms);
}

function openGenFilePicker(fileInput, uiMode) {
  if (!fileInput || uiMode === "t2i") return;
  fileInput.multiple = uiMode === "i2i";
  fileInput.click();
}

/* 从画布图片面板选一张作为参考图：先读成 data URL（跨画布由来源画布读原图），
   再复制一份存进当前画布 images/，跟本地添加一样成为面板自己的内嵌 refs。 */
function dataUrlToImageParts(dataUrl) {
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/i.exec(String(dataUrl || ""));
  if (!match) throw new Error("图片数据读取失败");
  const mime = match[1].toLowerCase();
  const byType = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/svg+xml": "svg",
  };
  const ext = byType[mime] || (mime.split("/")[1] || "png").replace("jpeg", "jpg").replace("svg+xml", "svg");
  return { base64: match[2], ext };
}

async function addGenRefFromPanel(id, row) {
  if (!current) throw new Error("没有打开的画布");
  const item = findItem(id);
  if (!item || item.type !== "gen") throw new Error("面板已经不在画布上了");
  const uiMode = genUiMode(item);
  if (uiMode === "t2i") throw new Error("文生图面板不需要参考图");
  const canvasId = current.meta.id;
  const oldRefs = [...genRefsOf(item)];
  const dataUrl = await canvasPanelDataUrl(row.item);
  if (!dataUrl) throw new Error("没有读到图片数据");
  const { base64, ext } = dataUrlToImageParts(dataUrl);
  const rel = await store.saveCanvasImage(canvasId, base64, ext);
  if (!current || current.meta.id !== canvasId || !findItem(id)) {
    void store.deleteCanvasImage(canvasId, rel, false).catch(() => {});
    throw new Error("面板已经不在画布上了");
  }
  imageCache.set(rel, dataUrl);
  const target = findItem(id);
  if (uiMode === "inpaint") {
    target.refs = [rel];
  } else {
    target.refs = [...genRefsOf(target), rel];
  }
  persistGen(target);
  if (uiMode === "inpaint") {
    clearGenMaskState(id);
    for (const old of oldRefs) {
      if (!target.refs.includes(old) && !srcInUse(old)) {
        void store.deleteCanvasImage(canvasId, old, false).catch(() => {});
      }
    }
    await refreshGenMaskBase(target);
  }
  refreshGenPanel(id);
  showToast(uiMode === "inpaint" ? "已添加重绘底图" : "已添加 1 张参考图");
}

/* 图生图「添加」和局部重绘「上传重绘底图」都先选来源：图片面板 / 本地图片。
   图片面板复用 Markdown 那套来源菜单与画布选图弹层 */
export function openGenRefSourceMenu(id, anchor, fileInput = null) {
  const item = findItem(id);
  const mode = item ? genUiMode(item) : "";
  if (!item || (mode !== "i2i" && mode !== "inpaint")) return;
  const isInpaint = mode === "inpaint";
  openImageSourcePopover({
    anchor,
    labels: {
      canvas: { title: "图片面板", desc: "从画布上的图片面板里选一张" },
      local: { title: "本地图片", desc: "从电脑里选图片文件，复制进画布" },
    },
    onCanvas: () => {
      openCanvasImagePicker({
        list: async () => {
          const rows = await listWxEmbeddablePanels();
          return rows.filter((row) => row.type === "image");
        },
        thumb: panelThumb,
        currentCanvasId: current?.meta?.id || "",
        title: "选择图片面板",
        desc: isInpaint
          ? "挑一张画布里的图片面板，复制一份作为重绘底图"
          : "挑一张画布里的图片面板，复制一份作为参考图",
        footHint: isInpaint ? "点选一张即可设为重绘底图" : "点选一张即可添加到参考图",
        allowCharts: false,
        onPick: (row) => addGenRefFromPanel(id, row),
      });
    },
    onLocal: () => openGenFilePicker(fileInput, mode),
  });
}

/* 把本地图片文件存进画布 images/，再挂到这块面板的 refs 上。
   图生图不限张数；局部重绘只收一张底图（替换旧底图并清空旧遮罩）。 */
export async function addGenRefFiles(id, files) {
  if (!current) return;
  const item = findItem(id);
  if (!item || item.type !== "gen") return;
  const uiMode = genUiMode(item);
  if (uiMode === "t2i") return;
  const images = [...files].filter((file) => file && String(file.type || "").startsWith("image/"));
  if (!images.length) {
    showError("请选择图片文件");
    return;
  }
  const accept = uiMode === "inpaint" ? images.slice(0, 1) : images;
  const canvasId = current.meta.id;
  const oldRefs = [...genRefsOf(item)];
  const added = [];
  try {
    for (const file of accept) {
      const dataUrl = await fileToDataUrl(file);
      const comma = dataUrl.indexOf(",");
      if (comma < 0) continue;
      const base64 = dataUrl.slice(comma + 1);
      const subtype = (String(file.type || "").split("/")[1] || "png").toLowerCase();
      const ext = subtype === "svg+xml" ? "svg" : subtype.replace("jpeg", "jpg");
      const rel = await store.saveCanvasImage(canvasId, base64, ext);
      if (!current || current.meta.id !== canvasId || !findItem(id)) {
        void store.deleteCanvasImage(canvasId, rel, false).catch(() => {});
        return;
      }
      imageCache.set(rel, dataUrl);
      const target = findItem(id);
      if (uiMode === "inpaint") {
        target.refs = [rel];
      } else {
        target.refs = [...genRefsOf(target), rel];
      }
      added.push(rel);
    }
    if (!added.length) return;
    const target = findItem(id);
    persistGen(target);
    if (uiMode === "inpaint") {
      clearGenMaskState(id);
      /* 换了底图，旧底图若没别处引用就回收 */
      for (const old of oldRefs) {
        if (!target.refs.includes(old) && !srcInUse(old)) {
          void store.deleteCanvasImage(canvasId, old, false).catch(() => {});
        }
      }
      await refreshGenMaskBase(target);
    }
    refreshGenPanel(id);
    showToast(uiMode === "inpaint" ? "已添加重绘底图" : `已添加 ${added.length} 张参考图`);
  } catch (error) {
    showError(error);
  }
}

export async function removeGenRef(id, index) {
  if (!current) return;
  const item = findItem(id);
  if (!item || item.type !== "gen") return;
  const refs = genRefsOf(item);
  if (!Number.isInteger(index) || index < 0 || index >= refs.length) return;
  const [old] = refs.splice(index, 1);
  item.refs = refs;
  const uiMode = genUiMode(item);
  const canvasId = current.meta.id;
  persistGen(item);
  if (old && !srcInUse(old)) void store.deleteCanvasImage(canvasId, old, false).catch(() => {});
  if (uiMode === "inpaint") {
    clearGenMaskState(id);
    await refreshGenMaskBase(item);
  }
  refreshGenPanel(id);
}

/* 比例选择浮层挂在 body 上：面板卡片自己 overflow:hidden，浮层放里面会被裁掉，
   而且各个画布块有自己的层叠上下文，挂 body + fixed 定位才能稳稳压在面板上方。 */
let ratioPopover = null;

function closeGenRatioPopover() {
  if (!ratioPopover) return;
  const active = ratioPopover;
  ratioPopover = null;
  document.removeEventListener("pointerdown", active.onDocDown, true);
  document.removeEventListener("keydown", active.onKeyDown, true);
  document.removeEventListener("inspace:items-removed", active.onItemsRemoved);
  window.removeEventListener("wheel", active.onWheel, true);
  window.removeEventListener("resize", active.onResize);
  window.removeEventListener("blur", active.onBlur);
  active.el.remove();
}

function toggleGenRatioPopover(id, anchor) {
  if (ratioPopover && ratioPopover.id === id) {
    closeGenRatioPopover();
    return;
  }
  closeGenRatioPopover();
  closeGenErrorPopover();
  const item = findItem(id);
  if (!item || item.type !== "gen" || !anchor) return;
  const w = Number(item.imageW) || 1024;
  const h = Number(item.imageH) || 1024;
  const customSize = item.sizeCustom === true;

  const el = document.createElement("div");
  el.className = "canvas-gen-ratio-pop";
  el.dataset.genMode = genUiMode(item);
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "选择比例或自定义尺寸");

  const head = document.createElement("div");
  head.className = "canvas-gen-rp-head";
  const headTitle = document.createElement("span");
  headTitle.className = "canvas-gen-rp-title";
  headTitle.textContent = "选择比例与尺寸";
  const headNow = document.createElement("span");
  headNow.className = "canvas-gen-rp-now";
  headNow.textContent = `${w} × ${h}`;
  head.append(headTitle, headNow);

  const grid = document.createElement("div");
  grid.className = "canvas-gen-rp-grid";
  for (const preset of GEN_QUICK_SIZES) {
    const active = !customSize && preset.w === w && preset.h === h;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `canvas-gen-rp-item${active ? " is-active" : ""}`;
    btn.setAttribute("aria-pressed", active ? "true" : "false");
    btn.title = `${preset.label} · ${preset.w} × ${preset.h}`;
    const ratio = preset.w / preset.h;
    const shape = document.createElement("span");
    shape.className = "canvas-gen-rp-shape";
    shape.style.width = `${ratio >= 1 ? 24 : Math.max(9, Math.round(24 * ratio))}px`;
    shape.style.height = `${ratio >= 1 ? Math.max(9, Math.round(24 / ratio)) : 24}px`;
    const text = document.createElement("b");
    text.textContent = String(preset.label).replace(":", " : ");
    btn.append(shape, text);
    btn.addEventListener("click", () => {
      closeGenRatioPopover();
      applySizePreset(item, preset);
    });
    grid.append(btn);
  }

  const custom = document.createElement("div");
  custom.className = `canvas-gen-rp-custom${customSize ? " is-active" : ""}`;
  const customHead = document.createElement("div");
  customHead.className = "canvas-gen-rp-custom-head";
  const customTitle = document.createElement("span");
  customTitle.className = "canvas-gen-rp-custom-title";
  customTitle.textContent = "自定义尺寸";
  const customUnit = document.createElement("span");
  customUnit.className = "canvas-gen-rp-unit";
  customUnit.textContent = "宽 × 高（像素）";
  customHead.append(customTitle, customUnit);

  const row = document.createElement("div");
  row.className = "canvas-gen-rp-custom-row";
  const fieldW = document.createElement("label");
  fieldW.className = "canvas-gen-rp-field";
  const labelW = document.createElement("span");
  labelW.textContent = "宽";
  const inputW = document.createElement("input");
  inputW.type = "number";
  inputW.className = "canvas-gen-rp-input";
  inputW.min = String(GEN_IMAGE_MIN);
  inputW.max = String(GEN_IMAGE_MAX);
  inputW.step = "32";
  inputW.inputMode = "numeric";
  inputW.setAttribute("aria-label", "自定义宽度（像素）");
  inputW.value = String(w);
  fieldW.append(labelW, inputW);
  const times = document.createElement("span");
  times.className = "canvas-gen-rp-times";
  times.textContent = "×";
  const fieldH = document.createElement("label");
  fieldH.className = "canvas-gen-rp-field";
  const labelH = document.createElement("span");
  labelH.textContent = "高";
  const inputH = document.createElement("input");
  inputH.type = "number";
  inputH.className = "canvas-gen-rp-input";
  inputH.min = String(GEN_IMAGE_MIN);
  inputH.max = String(GEN_IMAGE_MAX);
  inputH.step = "32";
  inputH.inputMode = "numeric";
  inputH.setAttribute("aria-label", "自定义高度（像素）");
  inputH.value = String(h);
  fieldH.append(labelH, inputH);
  const applyBtn = document.createElement("button");
  applyBtn.type = "button";
  applyBtn.className = "canvas-gen-rp-apply";
  applyBtn.textContent = "应用";
  row.append(fieldW, times, fieldH, applyBtn);

  const hint = document.createElement("div");
  hint.className = "canvas-gen-rp-hint";
  const HINT_DEFAULT = `宽高 ${GEN_IMAGE_MIN}–${GEN_IMAGE_MAX}，自动对齐到 32 的倍数`;
  hint.textContent = HINT_DEFAULT;
  custom.append(customHead, row, hint);

  const resetCustomError = () => {
    custom.classList.remove("is-error");
    hint.classList.remove("is-error");
    hint.textContent = HINT_DEFAULT;
  };
  const applyCustom = () => {
    const rawW = Number(inputW.value);
    const rawH = Number(inputH.value);
    const badW = !Number.isFinite(rawW) || rawW < GEN_IMAGE_MIN || rawW > GEN_IMAGE_MAX;
    const badH = !Number.isFinite(rawH) || rawH < GEN_IMAGE_MIN || rawH > GEN_IMAGE_MAX;
    if (badW || badH) {
      custom.classList.add("is-error");
      hint.classList.add("is-error");
      hint.textContent = `宽高需在 ${GEN_IMAGE_MIN}–${GEN_IMAGE_MAX} 之间`;
      (badW ? inputW : inputH).focus();
      return;
    }
    const nextW = snapGenSize(rawW);
    const nextH = snapGenSize(rawH);
    closeGenRatioPopover();
    applySizePreset(item, { w: nextW, h: nextH }, true);
  };
  applyBtn.addEventListener("click", applyCustom);
  for (const input of [inputW, inputH]) {
    input.addEventListener("input", resetCustomError);
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      applyCustom();
    });
  }

  el.append(head, grid, custom);
  el.style.left = "0px";
  el.style.top = "0px";
  el.style.visibility = "hidden";
  document.body.append(el);

  const rect = anchor.getBoundingClientRect();
  const popRect = el.getBoundingClientRect();
  const gap = 8;
  const left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8, Math.round(rect.left + rect.width / 2 - popRect.width / 2)));
  let top = Math.round(rect.top - gap - popRect.height);
  if (top < 8) top = Math.round(rect.bottom + gap);
  top = Math.max(8, Math.min(window.innerHeight - popRect.height - 8, top));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.visibility = "";

  const onDocDown = (e) => {
    if (ratioPopover?.el.contains(e.target) || ratioPopover?.anchor.contains(e.target)) return;
    closeGenRatioPopover();
  };
  const onKeyDown = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    const anchorNode = ratioPopover?.anchor;
    closeGenRatioPopover();
    anchorNode?.focus?.();
  };
  const onWheel = (e) => {
    if (ratioPopover?.el.contains(e.target)) return;
    closeGenRatioPopover();
  };
  const onResize = () => closeGenRatioPopover();
  const onBlur = () => closeGenRatioPopover();
  const onItemsRemoved = (e) => {
    if (Array.isArray(e.detail?.ids) && e.detail.ids.includes(id)) closeGenRatioPopover();
  };
  ratioPopover = { id, el, anchor, onDocDown, onKeyDown, onWheel, onResize, onBlur, onItemsRemoved };
  document.addEventListener("pointerdown", onDocDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("inspace:items-removed", onItemsRemoved);
  window.addEventListener("wheel", onWheel, { capture: true, passive: true });
  window.addEventListener("resize", onResize);
  window.addEventListener("blur", onBlur);
}

/* 生成失败详情浮层：底部只显示人话结论，点开这里看处理建议和接口原始返回。
   同样挂 body + fixed，避免被卡片 overflow 或别的块层叠上下文裁掉。 */
let errorPopover = null;

function closeGenErrorPopover() {
  if (!errorPopover) return;
  const active = errorPopover;
  errorPopover = null;
  document.removeEventListener("pointerdown", active.onDocDown, true);
  document.removeEventListener("keydown", active.onKeyDown, true);
  document.removeEventListener("inspace:items-removed", active.onItemsRemoved);
  window.removeEventListener("wheel", active.onWheel, true);
  window.removeEventListener("resize", active.onResize);
  window.removeEventListener("blur", active.onBlur);
  active.el.remove();
}

function toggleGenErrorPopover(id, anchor) {
  if (errorPopover && errorPopover.id === id) {
    closeGenErrorPopover();
    return;
  }
  closeGenErrorPopover();
  closeGenRatioPopover();
  const item = findItem(id);
  const run = genRunOf(id);
  if (!item || item.type !== "gen" || !anchor || run.phase !== "failed") return;
  const info = explainGenError(run.error);

  const el = document.createElement("div");
  el.className = "canvas-gen-error-pop";
  el.dataset.genMode = genUiMode(item);
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "生成失败详情");

  const head = document.createElement("div");
  head.className = "canvas-gen-ep-head";
  const badge = document.createElement("span");
  badge.className = "canvas-gen-ep-badge";
  badge.setAttribute("aria-hidden", "true");
  badge.textContent = "!";
  const heading = document.createElement("b");
  heading.className = "canvas-gen-ep-heading";
  heading.textContent = "生成失败";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "canvas-gen-ep-close";
  closeBtn.setAttribute("aria-label", "关闭");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => closeGenErrorPopover());
  head.append(badge, heading, closeBtn);

  const title = document.createElement("div");
  title.className = "canvas-gen-ep-title";
  title.textContent = info.title;
  const hint = document.createElement("div");
  hint.className = "canvas-gen-ep-hint";
  hint.textContent = info.hint;

  const details = document.createElement("details");
  details.className = "canvas-gen-ep-details";
  const summary = document.createElement("summary");
  summary.textContent = "查看接口原始返回";
  const rawBox = document.createElement("pre");
  rawBox.className = "canvas-gen-ep-raw";
  rawBox.textContent = info.raw;
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "canvas-gen-ep-copy";
  copy.textContent = "复制原始信息";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(info.raw);
      showToast("已复制接口原始返回");
    } catch {
      showToast("复制失败，请手动选择文字复制");
    }
  });
  details.append(summary, rawBox, copy);

  el.append(head, title, hint, details);
  el.style.left = "0px";
  el.style.top = "0px";
  el.style.visibility = "hidden";
  document.body.append(el);

  const rect = anchor.getBoundingClientRect();
  const popRect = el.getBoundingClientRect();
  const gap = 8;
  const left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8, Math.round(rect.left)));
  let top = Math.round(rect.top - gap - popRect.height);
  if (top < 8) top = Math.round(rect.bottom + gap);
  top = Math.max(8, Math.min(window.innerHeight - popRect.height - 8, top));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.visibility = "";

  const onDocDown = (e) => {
    if (errorPopover?.el.contains(e.target) || errorPopover?.anchor.contains(e.target)) return;
    closeGenErrorPopover();
  };
  const onKeyDown = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    const anchorNode = errorPopover?.anchor;
    closeGenErrorPopover();
    anchorNode?.focus?.();
  };
  const onWheel = (e) => {
    if (errorPopover?.el.contains(e.target)) return;
    closeGenErrorPopover();
  };
  const onResize = () => closeGenErrorPopover();
  const onBlur = () => closeGenErrorPopover();
  const onItemsRemoved = (e) => {
    if (Array.isArray(e.detail?.ids) && e.detail.ids.includes(id)) closeGenErrorPopover();
  };
  errorPopover = { id, el, anchor, onDocDown, onKeyDown, onWheel, onResize, onBlur, onItemsRemoved };
  document.addEventListener("pointerdown", onDocDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("inspace:items-removed", onItemsRemoved);
  window.addEventListener("wheel", onWheel, { capture: true, passive: true });
  window.addEventListener("resize", onResize);
  window.addEventListener("blur", onBlur);
  closeBtn.focus({ preventScroll: true });
}

export function attachGenPanel(el, item) {
  const card = el.querySelector(".canvas-gen-card");
  const prompt = el.querySelector(".canvas-gen-prompt");
  const runButton = el.querySelector(".canvas-gen-run");
  const ratioButton = el.querySelector(".canvas-gen-ratio");
  const note = el.querySelector(".canvas-gen-note");
  const tray = el.querySelector(".canvas-gen-ref-tray");
  const fileInput = el.querySelector(".canvas-gen-file");
  if (!card || !prompt || !runButton) return;
  /* 只有真正的控件/托盘吃掉按下：提示词框、按钮、输入框、参考图托盘；
     头部空白和行间空白留给拖整块 */
  card.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("textarea, input, button, select, canvas, .canvas-gen-ref-tray, .canvas-gen-vf-wrap, .canvas-gen-note.is-clickable")) return;
    e.stopPropagation();
    blurFieldOutside(e.target);
  });
  if (tray) {
    /* 参考图多了横向滚动：鼠标/触控板的纵向滚动顺手转成横向，Shift+滚轮保持原样 */
    tray.addEventListener(
      "wheel",
      (e) => {
        e.stopPropagation();
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        /* 图生图的缩略图滚槽是托盘里的子元素；局部重绘没有滚槽，退回托盘自身 */
        const scroller = tray.querySelector(".canvas-gen-ref-scroll") || tray;
        if (scroller.scrollWidth <= scroller.clientWidth) return;
        scroller.scrollLeft += e.deltaY;
        e.preventDefault();
      },
      { passive: false },
    );
  }
  prompt.addEventListener("input", () => {
    const target = findItem(item.id);
    if (!target) return;
    target.prompt = prompt.value.slice(0, GEN_TEXT_MAX);
    persistGen(target);
    refreshGenPanel(item.id);
  });
  prompt.addEventListener("keydown", (e) => {
    /* 提示词框里 Enter 就是换行；要执行请用 Ctrl/Cmd+Enter 或「开始」按钮 */
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    runOrStopGen(item.id);
  });
  runButton.addEventListener("click", () => runOrStopGen(item.id));
  if (ratioButton) ratioButton.addEventListener("click", () => toggleGenRatioPopover(item.id, ratioButton));
  if (note) {
    note.addEventListener("click", (e) => {
      if (!note.classList.contains("is-clickable")) return;
      e.stopPropagation();
      toggleGenErrorPopover(item.id, note);
    });
    note.addEventListener("keydown", (e) => {
      if (!note.classList.contains("is-clickable")) return;
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      toggleGenErrorPopover(item.id, note);
    });
  }
  if (fileInput) {
    fileInput.addEventListener("change", () => {
      const files = fileInput.files ? [...fileInput.files] : [];
      fileInput.value = "";
      if (files.length) void addGenRefFiles(item.id, files);
    });
  }
  if (tray) {
    let vfDown = null;
    tray.addEventListener("pointerdown", (e) => {
      const vf = e.target.closest(".canvas-gen-vf-wrap");
      vfDown = vf && !e.target.closest("button") ? { x: e.clientX, y: e.clientY } : null;
    });
    tray.addEventListener("click", (e) => {
      const target = findItem(item.id);
      if (!target || target.type !== "gen") return;
      const add = e.target.closest(".canvas-gen-ref-add, .canvas-gen-vf-upload");
      if (add) {
        e.stopPropagation();
        openGenRefSourceMenu(item.id, add, fileInput);
        return;
      }
      const remove = e.target.closest("[data-gen-ref-remove]");
      if (remove) {
        e.stopPropagation();
        void removeGenRef(item.id, Number(remove.dataset.genRefRemove));
        return;
      }
      const vf = e.target.closest(".canvas-gen-vf-wrap");
      if (!vf) return;
      if (vfDown && Math.hypot(e.clientX - vfDown.x, e.clientY - vfDown.y) > 6) {
        vfDown = null;
        return;
      }
      vfDown = null;
      e.stopPropagation();
      if (genUiMode(target) !== "inpaint" || genRefCount(target) < 1) return;
      const run = genRunOf(item.id);
      if (run.phase === "loading" || run.phase === "running") return;
      void openInpaintWorkbench(item.id);
    });
    /* 双击参考图缩略图：用系统看图工具打开原图，和双击画布上的图片面板走同一条路。
       内嵌参考图是面板 refs 里的一份 images/ 副本，不是独立块，得把 src 直接交给后端；
       连线进来的图片块则照旧按块 id 打开。 */
    tray.addEventListener("dblclick", (e) => {
      const thumb = e.target.closest(".canvas-gen-ref-thumb");
      if (!thumb || e.target.closest("[data-gen-ref-remove]")) return;
      e.preventDefault();
      e.stopPropagation();
      const sourceId = thumb.dataset.genRefSource;
      const src = thumb.dataset.genRefSrc;
      if (sourceId) {
        const source = findItem(sourceId);
        if (source && (source.type === "image" || source.type === "gen")) {
          openImageExternally(source).catch(showError);
        }
        return;
      }
      if (src && current?.meta?.id) {
        store.openCanvasImage(current.meta.id, item.id, src).catch(showError);
      }
    });
    tray.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (!e.target.closest(".canvas-gen-vf-wrap")) return;
      e.preventDefault();
      e.stopPropagation();
      const target = findItem(item.id);
      if (!target || genUiMode(target) !== "inpaint" || genRefCount(target) < 1) return;
      const run = genRunOf(item.id);
      if (run.phase === "loading" || run.phase === "running") return;
      void openInpaintWorkbench(item.id);
    });
  }
  /* 上一张出的图跟着块一起回来：运行态记的是「这一轮」，重开画布时从 images/ 里接上 */
  const run = genRunOf(item.id);
  if (run.phase === "idle" && !run.imageUrl && !run.previewUrl && item.src) {
    patchGenRun(item.id, { imageUrl: imageCache.get(item.src) || "" });
  }
  attachGenMask(el, item);
  syncGen(el, item, genFeedOf(item), { blocked: otherGenBlocked(item.id) });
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
    btn.textContent = busy ? "停止" : "开始生成";
    btn.disabled = !busy && otherGenBlocked(item.id);
  }
}

onGenRunChange(refreshGenRunButtons);

export function refreshGenPanel(id) {
  const item = findItem(id);
  const el = itemEls.get(id);
  if (!item || !el) return;
  syncGen(el, item, genFeedOf(item), { blocked: otherGenBlocked(item.id) });
}

/* 面板这一轮的进料：内嵌参考图/底图、当前档位、运行态用的提示词与空态 */
export function genFeedOf(item) {
  const entries = genRefEntries(item);
  const count = entries.length;
  const mode = genModeFor(item, count);
  const uiMode = genUiMode(item, count);
  const prompt = genPromptOf(item);
  return {
    mode,
    uiMode,
    entries,
    count,
    baseUrl: genMaskBases.get(item.id) || "",
    masked: genMaskState.get(item.id) === true,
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

/* 这一轮没出成：把上一次那张接回来显示。文件还在盘上，界面上不该丢； */
export function keepLastGenImage(id) {
  const item = findItem(id);
  /* 块不在当前画布（用户切走了）：手上没有它的 src，就别去动 imageUrl，
     留着刚才那次真实结果——切回来还要靠它显示 */
  if (!item) return;
  patchGenRun(id, { imageUrl: item.src ? imageCache.get(item.src) || "" : "" });
}

/* 老画布兼容：早期连到生图面板上的文字面板仍可当作空提示词时的后备来源 */
export function genTextSources(item) {
  const out = [];
  for (const link of current?.items || []) {
    if (link.type !== "connector" || link.to?.item !== item.id) continue;
    const source = findItem(link.from?.item);
    if (source && source.type === "text" && source.id !== item.id && !out.includes(source)) out.push(source);
  }
  return out;
}

/* 面板实际要发的提示词：面板内输入框优先；老面板提示词为空时才回退到连着的老文字面板 */
export function genPromptOf(item) {
  const own = String(item.prompt || "");
  if (own.trim()) return own;
  const texts = genTextSources(item);
  if (texts.length) {
    return texts
      .map((text) => String(text.text || "").trim())
      .filter(Boolean)
      .join("\n");
  }
  return own;
}

/* 老文字面板里的字变了：只影响提示词为空、还连着它的老生图面板 */
export function refreshGenBoundToText(textId) {
  if (!current) return;
  for (const item of current.items) {
    if (item.type !== "gen") continue;
    if (String(item.prompt || "").trim()) continue;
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

/* 面板的进料口：老数据兼容连线（谁用线连进来谁算输入图，文字面板算提示词来源）；
   新面板的参考图/底图都在自己的 refs 里，由 genRefEntries 统一合并返回。 */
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
  const n = count === undefined ? genRefCount(item) : count;
  if (stated === "t2i" || stated === "inpaint" || stated === "edit") return stated;
  if (stated === "i2i") return n >= 2 ? "edit" : "i2i";
  if (!n) return "t2i";
  return n === 1 ? "i2i" : "edit";
}

/* 一块东西画成引擎能吃的 PNG。图片块和面板自己的参考图都在 images/ 里，读字节就行；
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
  const el = itemEls.get(id);
  if (run.phase === "loading" || run.phase === "running") {
    void stopGen(id);
    return;
  }
  const uiMode = genUiMode(item);
  const count = genRefCount(item);
  const prompt = genPromptOf(item).trim();
  const promptTitle = uiMode === "inpaint" ? "局部重绘" : uiMode === "i2i" ? "图生图" : "文生图";
  if (!prompt) {
    showToast(`${promptTitle}：先在面板里写下提示词`);
    flashGenClass(el?.querySelector(".canvas-gen-prompt"), "is-error");
    el?.querySelector(".canvas-gen-prompt")?.focus?.();
    return;
  }
  if (uiMode === "i2i" && count < 1) {
    showToast("图生图：需要先在面板里添加 1 张参考图");
    flashGenClass(el?.querySelector(".canvas-gen-ref-tray"), "is-missing");
    return;
  }
  if (uiMode === "inpaint" && count < 1) {
    showToast("局部重绘：先添加 1 张重绘底图");
    flashGenClass(el?.querySelector(".canvas-gen-ref-tray"), "is-missing");
    return;
  }
  if (uiMode === "inpaint" && !genMaskState.get(id) && !genRunMasks.get(id)) {
    showToast("局部重绘：先点击重绘底图涂抹要重绘的区域");
    flashGenClass(el?.querySelector(".canvas-gen-vf-wrap"), "is-attn", 1700);
    return;
  }
  patchGenRun(id, {
    phase: "loading",
    step: 0,
    steps: item.steps,
    seconds: 0,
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
    const space = current?.meta?.id;
    if (!space) throw new Error("没有打开的画布");
    const mode = genModeFor(item);
    const uiMode = genUiMode(item);
    const entries = genRefEntries(item);
    /* 一张一张取，别攒：一张就是几 MB 的 base64，同时来几张没意义 */
    const images = [];
    if (mode !== "t2i") {
      const list = uiMode === "inpaint" ? entries.slice(0, 1) : entries;
      for (const entry of list) {
        if (entry.embedded) {
          const data = await store.imageData(space, entry.src, false);
          if (!data) throw new Error("参考图读不出来，重新添加一下这张图");
          images.push(await toPngDataUrl(data));
        } else {
          const source = findItem(entry.sourceId);
          if (!source) throw new Error("接入的图片已经不在画布里了");
          images.push(await genInputPng(source));
        }
      }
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

/* 出图完成后的普通图片面板：第一次落在生图面板右侧，不默认连线；
   再生成时新图占住上一张的位置，上一张和更早的图一起往右让 20px，旧图保留成独立图片面板。
   它和别的图片面板完全一样，不挂角标、不带落图按钮，需要连线时由用户手动连。 */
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