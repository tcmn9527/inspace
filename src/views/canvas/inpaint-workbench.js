/* 局部重绘工作台：这里只负责在大画布上涂抹遮罩，关闭时把遮罩写回生图面板。
 * 遮罩内部用 512×512 透明画布存白色笔迹（方便橡皮擦/撤销/重做），
 * 写回面板和发给接口时再垫黑底，和面板里的小遮罩保持同一套数据。 */
import { current, findItem, genMaskBases, genMaskBrushOf, genMaskCanvasOf, genMaskState, genRunMasks, itemEls, refreshGenMaskBase, refreshGenPanel, scheduleItemsSave, setModalOpen, showError } from "../canvas.js";

const MASK_SIZE = 512;
const MAX_HISTORY = 16;
let active = null;

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function hasMaskPixels(ctx) {
  const data = ctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 8) return true;
  }
  return false;
}

/* 把面板里已有的黑白遮罩读回透明画布：白色笔迹按亮度转成 alpha，其余保持透明 */
function importPanelMask(ctx, panelMask) {
  if (!panelMask) return;
  try {
    const temp = document.createElement("canvas");
    temp.width = MASK_SIZE;
    temp.height = MASK_SIZE;
    const tctx = temp.getContext("2d", { willReadFrequently: true });
    tctx.drawImage(panelMask, 0, 0, MASK_SIZE, MASK_SIZE);
    const src = tctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
    const out = ctx.createImageData(MASK_SIZE, MASK_SIZE);
    const dst = out.data;
    for (let i = 0; i < src.length; i += 4) {
      const lum = src[i];
      if (src[i + 3] > 8 && lum > 18) {
        dst[i] = 255;
        dst[i + 1] = 255;
        dst[i + 2] = 255;
        dst[i + 3] = Math.min(255, Math.round((lum / 255) * src[i + 3]));
      }
    }
    ctx.putImageData(out, 0, 0);
  } catch {
    /* 读不出来就当从空遮罩开始 */
  }
}

/* 把透明画布上的白色笔迹垫到黑底上，产出接口要的白=重绘区 PNG dataURL */
function maskPngUrl(maskCanvas) {
  const out = document.createElement("canvas");
  out.width = MASK_SIZE;
  out.height = MASK_SIZE;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, MASK_SIZE, MASK_SIZE);
  ctx.drawImage(maskCanvas, 0, 0);
  return out.toDataURL("image/png");
}

export async function openInpaintWorkbench(genId) {
  const item = findItem(genId);
  if (!item || item.type !== "gen") return;
  if (active) active.destroy();

  let baseUrl = genMaskBases.get(genId) || "";
  if (!baseUrl) {
    try {
      await refreshGenMaskBase(item);
    } catch {
      baseUrl = "";
    }
    baseUrl = genMaskBases.get(genId) || "";
  }
  if (!current || !findItem(genId)) return;
  if (active) active.destroy();
  if (!baseUrl) {
    showError("底图还没准备好，先上传一张重绘底图再试");
    return;
  }

  const panelEl = itemEls.get(genId);
  const panelMask = genMaskCanvasOf(panelEl);
  const startBrush = clamp(Number(genMaskBrushOf(item)) || 23, 2, 48);

  const root = document.createElement("div");
  root.className = "inpaint-mask";
  root.innerHTML = `
    <div class="inpaint-dialog" role="dialog" aria-modal="true" aria-label="局部重绘工作台" tabindex="-1">
      <div class="inpaint-main">
        <header class="inpaint-head">
          <div class="inpaint-head-title">
            <span class="inpaint-orb" aria-hidden="true">
              <svg viewBox="0 0 20 20"><path d="M16.3 3.7c-2.5.9-4.8 2.6-6.9 4.9l1.9 1.9c2.3-2.1 4-4.4 5-6.8Z"/><path d="M9.7 8.9c-1.2-.3-2.4.2-3.2 1.2-.8 1.1-1.3 2.5-2.8 2.9 1.1 1.8 3.6 2.3 5.3 1.1 1.2-.8 1.7-2.2 1.4-3.7"/></svg>
            </span>
            <div class="inpaint-head-copy">
              <strong>局部重绘工作台</strong>
              <span>在图上涂出要重绘的区域，没涂的地方保持不变</span>
            </div>
          </div>
          <button type="button" class="inpaint-close" data-action="cancel" title="关闭（Esc）" aria-label="关闭">×</button>
        </header>
        <div class="inpaint-toolbar">
          <div class="inpaint-tool-group" role="group" aria-label="绘制工具">
            <button type="button" class="inpaint-tool is-active" data-tool="brush" title="涂出要重绘的区域">涂抹</button>
            <button type="button" class="inpaint-tool" data-tool="eraser" title="擦掉多余的遮罩">橡皮擦</button>
          </div>
          <label class="inpaint-size">
            <span>笔刷</span>
            <input type="range" min="2" max="48" step="1" aria-label="笔刷大小">
            <span class="inpaint-size-val">${startBrush}</span>
          </label>
          <div class="inpaint-tool-group" role="group" aria-label="遮罩操作">
            <button type="button" class="inpaint-op" data-op="undo" title="撤销（Ctrl+Z）">撤销</button>
            <button type="button" class="inpaint-op" data-op="redo" title="重做（Ctrl+Shift+Z）">重做</button>
            <button type="button" class="inpaint-op" data-op="clear" title="清空整张遮罩">清空</button>
            <button type="button" class="inpaint-op is-active" data-op="toggle-mask" aria-pressed="true" title="显示或隐藏红色遮罩">遮罩</button>
          </div>
        </div>
        <div class="inpaint-stage">
          <div class="inpaint-canvas-wrap">
            <img class="inpaint-base" alt="重绘底图" draggable="false">
            <canvas class="inpaint-view"></canvas>
            <div class="inpaint-brush-cursor" hidden></div>
          </div>
          <div class="inpaint-stage-error" hidden>底图读取失败，关掉工作台重新打开试试</div>
        </div>
      </div>
    </div>
  `;

  const dialog = root.querySelector(".inpaint-dialog");
  const stage = root.querySelector(".inpaint-stage");
  const wrap = root.querySelector(".inpaint-canvas-wrap");
  const baseImg = root.querySelector(".inpaint-base");
  const view = root.querySelector(".inpaint-view");
  const ring = root.querySelector(".inpaint-brush-cursor");
  const stageError = root.querySelector(".inpaint-stage-error");
  const sizeInput = root.querySelector(".inpaint-size input");
  const sizeVal = root.querySelector(".inpaint-size-val");
  const undoBtn = root.querySelector('[data-op="undo"]');
  const redoBtn = root.querySelector('[data-op="redo"]');
  const toggleMaskBtn = root.querySelector('[data-op="toggle-mask"]');

  const vctx = view.getContext("2d");
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = MASK_SIZE;
  maskCanvas.height = MASK_SIZE;
  const mctx = maskCanvas.getContext("2d", { willReadFrequently: true });
  const undoStack = [];
  const redoStack = [];
  let tool = "brush";
  let brush = startBrush;
  let showMask = true;
  let drawing = false;
  let lastPoint = null;
  let closed = false;

  sizeInput.value = String(brush);

  function repaintView() {
    if (!view.width || !view.height) return;
    vctx.clearRect(0, 0, view.width, view.height);
    if (!showMask) return;
    /* 透明画布上的白色笔迹染成半透明红：先铺白色笔迹，再 source-in 只保留笔迹区域 */
    vctx.save();
    vctx.drawImage(maskCanvas, 0, 0, view.width, view.height);
    vctx.globalCompositeOperation = "source-in";
    vctx.fillStyle = "rgba(255, 64, 86, 0.56)";
    vctx.fillRect(0, 0, view.width, view.height);
    vctx.restore();
  }

  function refreshState() {
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
  }

  function snapshot() {
    return mctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE);
  }

  function pushUndo() {
    undoStack.push(snapshot());
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    mctx.putImageData(undoStack.pop(), 0, 0);
    repaintView();
    refreshState();
    syncMaskToPanel();
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    mctx.putImageData(redoStack.pop(), 0, 0);
    repaintView();
    refreshState();
    syncMaskToPanel();
  }

  function clearMask() {
    if (!hasMaskPixels(mctx)) return;
    pushUndo();
    mctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
    repaintView();
    refreshState();
    syncMaskToPanel();
  }

  function layout() {
    if (closed) return;
    const naturalW = baseImg.naturalWidth || 1;
    const naturalH = baseImg.naturalHeight || 1;
    const availW = Math.max(160, stage.clientWidth - 28);
    const availH = Math.max(160, stage.clientHeight - 28);
    const scale = Math.min(availW / naturalW, availH / naturalH);
    const w = Math.max(60, Math.round(naturalW * scale));
    const h = Math.max(60, Math.round(naturalH * scale));
    wrap.style.width = `${w}px`;
    wrap.style.height = `${h}px`;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    view.width = Math.max(1, Math.round(w * dpr));
    view.height = Math.max(1, Math.round(h * dpr));
    repaintView();
  }

  function pointerMaskPoint(event) {
    const rect = view.getBoundingClientRect();
    return {
      x: clamp(((event.clientX - rect.left) / Math.max(1, rect.width)) * MASK_SIZE, 0, MASK_SIZE),
      y: clamp(((event.clientY - rect.top) / Math.max(1, rect.height)) * MASK_SIZE, 0, MASK_SIZE),
    };
  }

  function drawBrushPoint(point) {
    mctx.save();
    mctx.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
    mctx.fillStyle = "#fff";
    mctx.strokeStyle = "#fff";
    mctx.lineCap = "round";
    mctx.lineJoin = "round";
    mctx.lineWidth = brush * 2;
    if (lastPoint) {
      mctx.beginPath();
      mctx.moveTo(lastPoint.x, lastPoint.y);
      mctx.lineTo(point.x, point.y);
      mctx.stroke();
    } else {
      mctx.beginPath();
      mctx.arc(point.x, point.y, brush, 0, Math.PI * 2);
      mctx.fill();
    }
    mctx.restore();
  }

  function moveBrushRing(event) {
    const rect = view.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const size = Math.max(6, brush * 2 * (rect.width / MASK_SIZE));
    ring.style.width = `${size}px`;
    ring.style.height = `${size}px`;
    ring.style.left = `${event.clientX - wrapRect.left}px`;
    ring.style.top = `${event.clientY - wrapRect.top}px`;
    ring.hidden = false;
    ring.classList.toggle("is-eraser", tool === "eraser");
  }

  view.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    view.setPointerCapture(event.pointerId);
    drawing = true;
    lastPoint = null;
    pushUndo();
    const point = pointerMaskPoint(event);
    drawBrushPoint(point);
    lastPoint = point;
    repaintView();
  });

  view.addEventListener("pointermove", (event) => {
    moveBrushRing(event);
    if (!drawing) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointerMaskPoint(event);
    drawBrushPoint(point);
    lastPoint = point;
    repaintView();
  });

  const endStroke = () => {
    if (!drawing) return;
    drawing = false;
    lastPoint = null;
    repaintView();
    refreshState();
    syncMaskToPanel();
  };
  view.addEventListener("pointerup", endStroke);
  view.addEventListener("pointercancel", endStroke);
  view.addEventListener("pointerleave", () => {
    ring.hidden = true;
  });

  sizeInput.addEventListener("input", () => {
    brush = clamp(Number(sizeInput.value) || startBrush, 2, 48);
    sizeVal.textContent = String(brush);
    const target = findItem(genId);
    if (target) {
      target.maskBrush = brush;
      scheduleItemsSave();
    }
  });

  root.querySelectorAll("[data-tool]").forEach((button) => {
    button.addEventListener("click", () => {
      tool = button.dataset.tool === "eraser" ? "eraser" : "brush";
      root.querySelectorAll("[data-tool]").forEach((other) => {
        other.classList.toggle("is-active", other === button);
      });
      ring.classList.toggle("is-eraser", tool === "eraser");
    });
  });

  root.querySelectorAll("[data-op]").forEach((button) => {
    button.addEventListener("click", () => {
      const op = button.dataset.op;
      if (op === "undo") undo();
      else if (op === "redo") redo();
      else if (op === "clear") clearMask();
      else if (op === "toggle-mask") {
        showMask = !showMask;
        toggleMaskBtn.classList.toggle("is-active", showMask);
        toggleMaskBtn.setAttribute("aria-pressed", showMask ? "true" : "false");
        repaintView();
      }
    });
  });

  function syncMaskToPanel() {
    const currentEl = itemEls.get(genId);
    const maskEl = genMaskCanvasOf(currentEl);
    if (maskEl) {
      const ctx = maskEl.getContext("2d");
      if (ctx) {
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, maskEl.width, maskEl.height);
        ctx.drawImage(maskCanvas, 0, 0, maskEl.width, maskEl.height);
        ctx.restore();
      }
      /* 小画布已经写上了，出图会直接读它；清掉旧兜底值，免得上一次残留的遮罩盖住这次 */
      genRunMasks.delete(genId);
    } else {
      /* 面板被视口裁掉、拿不到小画布时，直接把这轮遮罩交给运行态兜底 */
      genRunMasks.set(genId, maskPngUrl(maskCanvas));
    }
    genMaskState.set(genId, hasMaskPixels(mctx));
    refreshGenPanel(genId);
  }

  function onKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      destroy();
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "z") {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && event.key.toLowerCase() === "y") {
      event.preventDefault();
      event.stopPropagation();
      redo();
      return;
    }
    if (event.key === "[" || event.key === "]") {
      event.preventDefault();
      event.stopPropagation();
      brush = clamp(brush + (event.key === "]" ? 1 : -1), 2, 48);
      sizeInput.value = String(brush);
      sizeVal.textContent = String(brush);
    }
  }

  let resizeObserver = null;
  function destroy() {
    if (closed) return;
    syncMaskToPanel();
    closed = true;
    window.removeEventListener("keydown", onKeyDown, true);
    resizeObserver?.disconnect();
    root.remove();
    setModalOpen(false);
    if (active && active.root === root) active = null;
  }

  root.querySelectorAll('[data-action="cancel"]').forEach((button) => {
    button.addEventListener("click", () => destroy());
  });

  document.body.appendChild(root);
  setModalOpen(true);
  active = { root, destroy };

  baseImg.addEventListener("load", () => layout());
  baseImg.addEventListener("error", () => {
    stageError.hidden = false;
    wrap.hidden = true;
  });
  baseImg.src = baseUrl;
  if (baseImg.complete && baseImg.naturalWidth) layout();

  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(() => layout());
    resizeObserver.observe(stage);
  }
  window.addEventListener("keydown", onKeyDown, true);

  importPanelMask(mctx, panelMask);
  genMaskState.set(genId, hasMaskPixels(mctx));
  layout();
  refreshState();
  requestAnimationFrame(() => {
    layout();
    dialog.focus({ preventScroll: true });
  });
}