/* Markdown 正文里的 Mermaid 图表：把 ```mermaid 代码块换成 SVG。
 *
 * 渲染走画布图表块那套（canvas-items/mermaid-render.js）：同一份源码 +
 * 同一套配色只渲一次，结果按 "配色|源码" 缓存着。
 *
 * 这里和图表块有一处不同：图表块有固定尺寸，Markdown 里的图是跟着正文宽度走的，
 * 所以参考宽度取容器实际宽度（40px 一档，和图表块一个口径）；
 * 容器还没量出宽度（刚塞进 DOM 还没排版）时等一帧再量。
 */

import { DEFAULT_CHART_STYLE, renderMermaid } from "./canvas-items/mermaid-render.js";

const WIDTH_STEP = 40;
const FALLBACK_WIDTH = 640;

/* 这一块真正能放图的宽度 */
function paintWidth(box) {
  const raw = box.clientWidth || box.offsetWidth || 0;
  if (!raw) return 0;
  return Math.max(320, Math.round(raw / WIDTH_STEP) * WIDTH_STEP);
}

function escapeText(text) {
  const div = document.createElement("div");
  div.textContent = String(text ?? "");
  return div.innerHTML;
}

function showError(box, message, source) {
  box.classList.add("is-error");
  box.innerHTML =
    `<div class="md-mermaid-error">${escapeText(message)}</div>` +
    `<pre class="md-mermaid-src"><code>${escapeText(source)}</code></pre>`;
}

/* 把容器里所有 mermaid 代码块渲染成 SVG。
   渲坏了的会记上 is-error，下次重绘不再去撞一遍语法错误。 */
export function hydrateMermaidCharts(container, options = {}) {
  if (!container) return;
  const boxes = [...container.querySelectorAll(".md-mermaid[data-md-mermaid]")];
  if (!boxes.length) return;
  const styleId = options.styleId || DEFAULT_CHART_STYLE;
  for (const box of boxes) {
    const source = box.dataset.mdSrc || "";
    if (!source) {
      box.classList.add("is-error");
      box.innerHTML = `<div class="md-mermaid-error">图表代码是空的</div>`;
      continue;
    }
    void renderOne(box, source, styleId);
  }
}

async function renderOne(box, source, styleId) {
  /* 容器还没排版就先量宽度，量到 0 就等一帧再试 */
  let width = paintWidth(box);
  if (!width) {
    await new Promise((r) => requestAnimationFrame(() => r()));
    if (!box.isConnected) return;
    width = paintWidth(box);
  }
  if (!width) width = FALLBACK_WIDTH;

  const seq = Number(box.dataset.mdSeq || 0) + 1;
  box.dataset.mdSeq = String(seq);
  box.dataset.mdStyle = styleId;
  const result = await renderMermaid(source, styleId, width);
  /* 这中间容器可能已经被换掉、或者源码又变了 */
  if (!box.isConnected || box.dataset.mdSeq !== String(seq)) return;
  if (result.error) {
    showError(box, result.error, source);
    return;
  }
  box.classList.remove("is-error");
  box.innerHTML = result.svg;
  const svg = box.querySelector("svg");
  if (svg) {
    /* 宽高交给 CSS：小图不放大，大图等比缩 */
    svg.removeAttribute("height");
    svg.removeAttribute("width");
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.style.maxWidth = "100%";
    svg.style.height = "auto";
  }
}

/* 主题一换，图表的配色就变了：把画布上的和阅读层里的都重画一遍。
   由 canvas/chart.js 在 resetMermaidTheme() 之后调用。 */
export function repaintMermaidCharts(root = document) {
  const boxes = [...root.querySelectorAll(".md-mermaid[data-md-mermaid]")];
  for (const box of boxes) {
    /* 渲坏的那几个留着错误提示，别再撞一次 */
    if (box.classList.contains("is-error")) continue;
    const source = box.dataset.mdSrc || "";
    if (!source) continue;
    void renderOne(box, source, box.dataset.mdStyle || DEFAULT_CHART_STYLE);
  }
}
