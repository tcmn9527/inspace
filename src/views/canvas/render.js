/* 从 canvas.js 拆出：render */

import { attachGenPanel, attachPictureTools, attachPlanBlock, attachProductCard, attachQuoteCard, attachVideoPanel, connectorGeometry, createConnectorElement, createItemElement, current, cullBuildBounds, docxUrlCache, ebookKey, ebookChapterCache, cacheEbookChapter, ebookTocCache, filePreviewCache, flushFileEditor, hydrateMermaidCharts, hydrateNoteImages, imageCache, isContainer, itemBounds, itemEls, mediaMissing, noteEditor, pdfUrlCache, pinConnectorSides, pptxUrlCache, previewKey, previewPath, productItems, refreshCulling, refreshGenFeeds, refreshMinimap, refreshQuoteCard, renderMissing, renderTree, replaceSelection, restoreScrollMemory, scheduleCulling, scheduleItemsSave, selectedIds, setNoteEditor, setPreviewPath, shouldDeferBuild, store, syncConnectorElement, treePanelCollapsed, treeSavePrefs, treeUi, ui, updateSelection, xlsxUrlCache } from "../canvas.js";
import { openVideoWindow } from "../video-window.js";
import { syncItemElement } from "../canvas-items/dom-sync.js";
import { enqueueMusicFromPanel, openPlaylistPicker, syncMusicPanelStates } from "./music.js";

/* ---------- 渲染 ---------- */

/* 块多了以后，findItem 是热路径：音乐面板同步、容器归属重算、树和选中态都会
   逐块调用它。原来每次都 current.items.find()，三千块就是千万级比较。
   这里按「同一数组 + 同一长度」缓存 id→item；换数组（切画布/清洗后）或增删块
   （长度变化）就重建，块对象原地移动/改字段不影响索引。 */
let itemIndex = new Map();
let indexedItems = null;
let indexedLength = -1;

function ensureItemIndex() {
  const items = current?.items;
  if (!items) {
    if (indexedItems || indexedLength !== -1) {
      itemIndex = new Map();
      indexedItems = null;
      indexedLength = -1;
    }
    return;
  }
  if (indexedItems === items && indexedLength === items.length) return;
  itemIndex = new Map();
  for (const item of items) itemIndex.set(item.id, item);
  indexedItems = items;
  indexedLength = items.length;
}

export function invalidateItemIndex() {
  indexedItems = null;
  indexedLength = -1;
}

export function findItem(id) {
  ensureItemIndex();
  const found = itemIndex.get(id);
  if (found) return found;
  /* 索引 miss 兜底：新建/批量写入块时，若只是原地改了数组内容（长度没变、
     数组引用也没换），ensureItemIndex 的「同数组+同长度」判断就认不出变化，
     索引还是旧的，新块查不到 → 拖动/选中/右键全部失效。这里回到真实数组里
     找一次，找到就补进索引，之后又走缓存。id 真的不存在时仍返回 null，语义不变。 */
  const items = current?.items;
  if (items) {
    for (const item of items) {
      if (item && item.id === id) {
        itemIndex.set(id, item);
        return item;
      }
    }
  }
  return null;
}

export function boundsOfItem(id) {
  const item = findItem(id);
  if (!item) return null;
  const el = itemEls.get(id);
  if (!el) return null;
  return itemBounds(item, el);
}

export function syncConnector(item) {
  const el = itemEls.get(item.id);
  if (!el) return;
  syncConnectorElement(el, item, connectorGeometry(item, boundsOfItem));
}

/* 连线本身没有坐标，块一动就得重算一遍 */
export function refreshConnectors() {
  if (!current) return;
  for (const item of current.items) {
    if (item.type === "connector") syncConnector(item);
  }
  /* 连线一改，面板的进料就换了答案 */
  refreshGenFeeds();
}

export function nextSeq() {
  let max = 0;
  for (const item of current.items) {
    if (item.type !== "connector" && item.seq > max) max = item.seq;
  }
  return max + 1;
}

/* 文本高度统一量：每建一块就读一次 offsetHeight，浏览器会把布局算一遍又一遍，
   几百块的画布就是这么卡的。这里先排队，等这一轮元素都建好了再一次性读
   （读之间没有写，布局只算一次）。renderAll 末尾直接同步刷一次。 */
const measureQueue = new Set();
let measureFrame = 0;
let bulkRendering = false;

export function scheduleMeasure(id) {
  if (!id) return;
  measureQueue.add(id);
  if (measureFrame) return;
  measureFrame = requestAnimationFrame(() => {
    measureFrame = 0;
    flushMeasures();
  });
}

export function flushMeasures() {
  if (!measureQueue.size) return;
  const jobs = [];
  for (const id of measureQueue) {
    const item = findItem(id);
    const el = itemEls.get(id);
    /* 被裁掉的块量出来是 0，别拿它覆盖真实高度 */
    if (!item || !el || el.classList.contains("is-culled")) continue;
    if (item.type !== "text") continue;
    jobs.push({ item, el });
  }
  measureQueue.clear();
  if (!jobs.length) return;
  const heights = jobs.map(({ el }) => el.offsetHeight);
  for (let i = 0; i < jobs.length; i += 1) {
    if (heights[i]) jobs[i].item.h = heights[i];
  }
}

/* 视口外的块只占一个空壳：位置尺寸对，内容等进入视野再建。
   三千块同屏建 DOM 时，这一步省掉的是绝大多数节点和样式读取。 */
function createPlaceholder(item) {
  const el = document.createElement("div");
  el.className = `canvas-item canvas-item-${item.type} is-culled is-placeholder`;
  el.dataset.id = item.id;
  el.style.left = `${item.x}px`;
  el.style.top = `${item.y}px`;
  el.style.width = `${Math.max(0, item.w)}px`;
  el.style.height = `${Math.max(0, item.h || 24)}px`;
  el.__placeholder = true;
  return el;
}

/* 视野命中空壳时，把它换成真正的面板。 */
export function materializeItem(id) {
  const item = findItem(id);
  const el = itemEls.get(id);
  if (!item || !el || !el.__placeholder) return null;
  el.remove();
  itemEls.delete(id);
  const full = addItemElement(item, null, true);
  if (selectedIds.has(id)) updateSelection();
  return full;
}

export function addItemElement(item, bounds = null, forceFull = false) {
  if (item.type === "connector") {
    const el = createConnectorElement(item);
    itemEls.set(item.id, el);
    ui.edgeTransform.append(el);
    syncConnector(item);
    return el;
  }
  if (item.type !== "connector" && !item.seq) item.seq = nextSeq();
  if (!Number.isFinite(item.z)) item.z = nextLayerZ();
  if (!forceFull && shouldDeferBuild(item, bounds)) {
    const placeholder = createPlaceholder(item);
    itemEls.set(item.id, placeholder);
    ui.world.append(placeholder);
    scheduleCulling();
    return placeholder;
  }
  const mediaSrc =
    item.type === "image" || item.type === "product" || item.type === "plan"
      ? imageCache.get(item.src)
      : undefined;
  const canvasId = current.meta.id;
  const canvasDir = current.meta.path || "";
  const el = createItemElement(item, mediaSrc, {
    canvasId,
    mediaMissing: mediaMissing.has(item.id),
    onMusicPlay: (block) => void enqueueMusicFromPanel(block),
    onMusicPlaylist: (block, anchor) => void openPlaylistPicker(anchor, block),
    /* 视频和音乐一样：面板只负责投递，播放全在独立窗口里 */
    onVideoPlay: (block) => {
      if (!block?.src) return;
      void openVideoWindow(block, canvasId);
    },
    loadPreview: async (block) => {
      const key = previewKey(block);
      const cached = filePreviewCache.get(key);
      if (cached) return cached;
      const preview = await store.previewCanvasFile(canvasId, block.src, block.linked);
      filePreviewCache.set(key, preview);
      return preview;
    },
    checkFile: (block) => store.canvasFileExists(canvasId, block.src, block.linked),
    loadPdfUrl: async (block) => {
      const key = previewKey(block);
      const cached = pdfUrlCache.get(key);
      if (cached) return cached;
      const url = await store.fileUrl(canvasId, block.src, block.linked);
      pdfUrlCache.set(key, url);
      return url;
    },
    loadDocxUrl: async (block) => {
      const key = previewKey(block);
      const cached = docxUrlCache.get(key);
      if (cached) return cached;
      const url = await store.fileUrl(canvasId, block.src, block.linked);
      docxUrlCache.set(key, url);
      return url;
    },
    loadXlsxUrl: async (block) => {
      const key = previewKey(block);
      const cached = xlsxUrlCache.get(key);
      if (cached) return cached;
      const url = await store.fileUrl(canvasId, block.src, block.linked);
      xlsxUrlCache.set(key, url);
      return url;
    },
    loadPptxUrl: async (block) => {
      const key = previewKey(block);
      const cached = pptxUrlCache.get(key);
      if (cached) return cached;
      const url = await store.fileUrl(canvasId, block.src, block.linked);
      pptxUrlCache.set(key, url);
      return url;
    },
    onPdfPage: () => scheduleItemsSave(),
    canvasDir,
    /* 换成丢文件卡会把块里的内容连选中框一起清空，所以换完补回选中记号 */
    onMissing: (block) => {
      renderMissing(itemEls.get(block.id), block, canvasDir);
      updateSelection();
    },
    loadEbookToc: async (block) => {
      const key = ebookKey(canvasId, block);
      const cached = ebookTocCache.get(key);
      if (cached) return cached;
      const info = await store.ebookToc(canvasId, block.src, block.linked);
      ebookTocCache.set(key, info);
      return info;
    },
    loadEbookChapter: async (block, index) => {
      const key = `${ebookKey(canvasId, block)}|${index}`;
      const hit = ebookChapterCache.get(key);
      if (hit) return hit;
      const got = await store.ebookChapter(canvasId, block.src, block.linked, index);
      return cacheEbookChapter(key, got);
    },
    onEbookPosition: () => scheduleItemsSave(),
  });
  el.style.zIndex = String(item.z);
  itemEls.set(item.id, el);
  ui.world.append(el);
  if (isContainer(item)) el.classList.add("is-container");
  /* 卡片类面板的边框/背景是从 items.json 读回来的，建节点时不会自动带上；
     这儿补一次，不然重开画布后视频卡、音乐面板、文件卡的自定义边框就没了。
     文本块不在这里动：它的尺寸要走测量队列，别提前读布局。 */
  if (
    item.type === "audio" ||
    item.type === "video" ||
    item.type === "file" ||
    item.type === "ebook" ||
    item.type === "note" ||
    item.type === "wxarticle" ||
    item.type === "ttarticle"
  ) {
    syncItemElement(el, item);
  }
  /* 高度等这一轮建完统量，别在这儿读 offsetHeight */
  if (item.type === "text") scheduleMeasure(item.id);
  if (item.type === "note") {
    hydrateNoteImages(item, el);
    hydrateMermaidCharts(el);
  }
  if (item.type === "picture") attachPictureTools(el, item);
  if (item.type === "gen") attachGenPanel(el, item);
  if (item.type === "genvideo") attachVideoPanel(el, item);
  if (item.type === "product") attachProductCard(el, item);
  if (item.type === "quote") {
    attachQuoteCard(el, item);
    refreshQuoteCard(el, item, productItems());
  }
  if (item.type === "plan") attachPlanBlock(el, item);
  /* 面板里内容滚动条的位置：放回上次读到的那一段。
     重的正文（PDF/Office）是懒挂的，等它真挂上来时再放一次 */
  restoreScrollMemory(el);
  if (item.type === "audio" && !bulkRendering) syncMusicPanelStates();
  scheduleCulling();
  return el;
}

export function nextLayerZ() {
  let top = -1;
  if (current) {
    for (const item of current.items) {
      if (item.type !== "connector" && Number.isFinite(item.z)) top = Math.max(top, item.z);
    }
  }
  return top + 1;
}

export function renderAll() {
  /* 文件卡里懒挂的 PDF/Office 正文也要先卸掉：光删 DOM 的话 pdf.js 的文档和
     工作线程会跟着旧元素一起变成孤儿（切画布时最明显） */
  for (const el of ui.world.querySelectorAll(".canvas-item")) el.__unmountBody?.();
  ui.world.textContent = "";
  ui.edgeTransform.textContent = "";
  setPreviewPath(null);
  setNoteEditor(null);
  flushFileEditor();
  itemEls.clear();
  if (!current) return;
  bulkRendering = true;
  /* 视口只量一次：视野外的块走占位，不在这里建完整 DOM */
  const buildBounds = cullBuildBounds();
  try {
    for (const item of current.items) addItemElement(item, buildBounds);
  } finally {
    bulkRendering = false;
  }
  syncMusicPanelStates();
  /* 老数据里的 auto 端在这儿钉一次（元素刚建好，量得到真实尺寸），
     之后挪块就不会再出现「本来接左边，一会儿跑到下边」 */
  let pinned = false;
  for (const item of current.items) {
    if (item.type === "connector" && pinConnectorSides(item, boundsOfItem)) pinned = true;
  }
  if (pinned) refreshConnectors();
  updateSelection();
  refreshMinimap();
  /* 一次性把所有文本块量完（此时都还可见），再交给裁剪决定谁要藏 */
  flushMeasures();
  refreshCulling();
}

/* 选中：默认单选（换成只有它）；add=true 是 Ctrl 点选，往集合里加，再点已选中的就摘掉 */
export function select(id, add = false) {
  /* 连线不进多选集合：它没有自己的位置，只能单独选中拖两端 */
  if (add && findItem(id)?.type === "connector") add = false;
  if (add && id) {
    if (selectedIds.has(id)) selectedIds.delete(id);
    else selectedIds.add(id);
  } else if (id) {
    if (selectedIds.size === 1 && selectedIds.has(id)) {
      updateSelection();
      return;
    }
    replaceSelection(new Set([id]));
  } else {
    if (!selectedIds.size) {
      updateSelection();
      return;
    }
    replaceSelection(new Set());
  }
  syncSelectedClasses();
  updateSelection();
}

/* Ctrl+A：面板、文字、图形都算，连线不进集合——它没有自己的位置，跟着两端的块走 */
export function selectAll() {
  replaceSelection(new Set(
    current.items.filter((item) => item.type !== "connector").map((item) => item.id),
  ));
  syncSelectedClasses();
  updateSelection();
}

export function syncSelectedClasses() {
  for (const [itemId, el] of itemEls) {
    el.classList.toggle("is-selected", selectedIds.has(itemId));
  }
}

/* 画布上选中的块如果藏在折叠的容器里，把容器逐级展开，让人在树里看得见选中行 */
export function revealSelectionInTree() {
  const body = treeUi?.body;
  if (!body || !current) return;
  let changed = false;
  for (const id of selectedIds) {
    const item = findItem(id);
    if (!item || item.type === "connector") continue;
    let ownerId = item.containerId;
    let guard = 0;
    while (ownerId && guard < 8) {
      if (treePanelCollapsed.has(ownerId)) {
        treePanelCollapsed.delete(ownerId);
        changed = true;
      }
      const owner = findItem(ownerId);
      ownerId = owner?.containerId || "";
      guard += 1;
    }
  }
  if (changed) {
    treeSavePrefs();
    renderTree();
  }
}
