/* canvas-items/chart-element.js —— 图表块的卡面：一块外壳 + 里面放渲好的 SVG。
 *
 * 渲染是异步的，创建时先把壳搭好，渲完再塞进来；
 * 同一个块被重建（切画布、改尺寸）时按这块自己的渲染序号作废旧结果，避免后到的旧图画盖住新图。
 * 渲染状态挂在 DOM 上而不是 item 上：item 是要落盘的，别让临时字段跟着进 items.json。
 *
 * 参考宽度取卡片实际宽度（40px 一档）：甘特图这类按宽度铺时间轴的图，
 * 按卡片宽度渲才不会被整体缩小成看不清的一条。
 */

import { renderMermaid } from "./mermaid-render.js";

const WIDTH_STEP = 40;

/* 卡片里真正能放图的宽度：扣掉 stage 自己的内边距 */
export function chartPaintWidth(stage) {
  const cs = getComputedStyle(stage);
  const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const raw = Math.max(320, stage.clientWidth - pad);
  return Math.round(raw / WIDTH_STEP) * WIDTH_STEP;
}

export function createChartCard(item) {
  const card = document.createElement("div");
  card.className = "canvas-chart-card";

  const stage = document.createElement("div");
  stage.className = "canvas-chart-stage";

  const empty = document.createElement("p");
  empty.className = "canvas-chart-state";
  empty.hidden = true;

  card.append(stage, empty);
  /* 画布上的图表不吃指针事件：点它应该是选中/拖动这块，而不是跟图里的节点较劲 */
  stage.style.pointerEvents = "none";

  /* 等一帧再渲：刚建出来的卡片还没进 DOM，这时量到的宽度是 0，
     按最小宽度渲一遍既慢又难看 */
  requestAnimationFrame(() => {
    if (!stage.isConnected) return;
    void paintChart(stage, empty, item);
  });

  /* 块被拉大拉小时按新宽度重排：等手停下来再渲，别每一帧都算一遍 */
  let timer = 0;
  const ro = new ResizeObserver(() => {
    if (!stage.isConnected) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!stage.isConnected) return;
      if (!stage.__paintedWidth) return;
      if (stage.__paintedWidth === chartPaintWidth(stage)) return;
      void paintChart(stage, empty, item);
    }, 320);
  });
  ro.observe(stage);

  return card;
}

export async function paintChart(stage, stateEl, item) {
  const seq = (stage.__seq || 0) + 1;
  stage.__seq = seq;
  const source = item.source || "";
  const width = chartPaintWidth(stage);
  const result = await renderMermaid(source, item.chartStyle, width);
  /* 这中间可能又改了一次源码、或者块已经被换掉，旧结果直接丢掉 */
  if (stage.__seq !== seq || !stage.isConnected) return;
  stage.__paintedSource = source;
  stage.__paintedStyle = item.chartStyle;
  stage.__paintedWidth = width;
  if (result.error) {
    stage.textContent = "";
    stage.hidden = true;
    stateEl.hidden = false;
    stateEl.textContent = result.error;
    stateEl.classList.add("is-error");
    return;
  }
  stateEl.hidden = true;
  stateEl.classList.remove("is-error");
  stage.hidden = false;
  stage.innerHTML = result.svg;
  const svg = stage.querySelector("svg");
  if (svg) {
    /* 宽高交给 CSS 的 max-width/max-height：小图不放大，大图等比缩 */
    svg.removeAttribute("height");
    svg.removeAttribute("width");
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.style.maxWidth = "100%";
    svg.style.maxHeight = "100%";
  }
  /* 告诉上层"这张图刚渲好"：图表块要据此自动把高度贴合到内容比例。
     这里只发信号，不动 item —— chart-element 太底层，改数据要放上层做，免得依赖成环。 */
  stage.dispatchEvent(new CustomEvent("chart:painted", { bubbles: true }));
}

/* 源码/配色变了：重画。卡片可能还没建（懒挂载），没有就跳过，建的时候自然会渲。 */
export function repaintChart(el, item) {
  const card = el?.querySelector(".canvas-chart-card");
  const stage = card?.querySelector(".canvas-chart-stage");
  const stateEl = card?.querySelector(".canvas-chart-state");
  if (!stage || !stateEl) return;
  void paintChart(stage, stateEl, item);
}
