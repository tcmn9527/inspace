/* 图表块的源码编辑：左边写 Mermaid，右边即时看效果。
 *
 * 为什么不用卡片里的行内编辑：Mermaid 源码动辄十几行，卡片里那点地方连横向都放不下，
 * 而且改一行就得看整张图。这里给一张能同时看到源码和结果的大桌子，
 * 保存才写回块上（写回后画布那张卡片自己重渲）。
 *
 * 只能点「取消」「保存」或按 Esc 退出：点外部就关会把写了一半的代码吞掉。
 */

import { CLOSE_X_SVG } from "../dialog.js";
import { CHART_MIN_HEIGHT } from "../canvas-items/constants.js";
import { paintChart } from "../canvas-items/chart-element.js";
import { CHART_STYLES, renderMermaid, resetMermaidTheme } from "../canvas-items/mermaid-render.js";
import { repaintMermaidCharts } from "../markdown-charts.js";
import { CHART_TYPES, chartTypeOf } from "./chart-types.js";
import { findItem, itemEls, scheduleItemsSave, showToast, syncItemElement } from "../canvas.js";

let openEdit = null;

export function startChartEdit(id) {
  const item = findItem(id);
  if (!item || item.type !== "chart") return;
  openEdit?.(false);

  const close = (saved) => {
    if (!mask.isConnected) return;
    mask.remove();
    document.removeEventListener("keydown", onKey, true);
    openEdit = null;
    if (saved) {
      const target = findItem(id);
      if (target) {
        target.source = textarea.value;
        target.chartStyle = pickedStyle;
        const el = itemEls.get(target.id);
        if (el) syncItemElement(el, target);
        scheduleItemsSave();
        showToast("图表已更新");
      }
    }
  };
  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(false);
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  };

  const mask = document.createElement("div");
  mask.className = "dialog-mask chart-mask";
  mask.innerHTML = `
    <div class="chart-dialog" role="dialog" aria-modal="true" aria-label="图表源码">
      <div class="chart-dialog-head">
        <span class="chart-dialog-title">图表源码 · Mermaid</span>
        <div class="chart-dialog-head-right">
          <label class="chart-dialog-field-label">类型
            <select class="chart-dialog-type" aria-label="图表类型"></select>
          </label>
          <label class="chart-dialog-field-label">配色
            <select class="chart-dialog-style" aria-label="图表配色">
              ${CHART_STYLES.map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}
            </select>
          </label>
          <button type="button" class="chart-dialog-close" title="关闭">${CLOSE_X_SVG}</button>
        </div>
      </div>
      <div class="chart-dialog-body">
        <textarea class="chart-dialog-source" spellcheck="false" aria-label="Mermaid 源码"></textarea>
        <div class="chart-dialog-preview">
          <div class="chart-dialog-canvas"></div>
          <p class="chart-dialog-error" hidden></p>
        </div>
      </div>
      <div class="chart-dialog-foot">
        <span class="chart-dialog-hint">Ctrl + Enter 保存 · Esc 取消</span>
        <div class="chart-dialog-actions">
          <button type="button" class="dialog-btn chart-cancel">取消</button>
          <button type="button" class="dialog-btn chart-save">保存</button>
        </div>
      </div>
    </div>`;

  const textarea = mask.querySelector(".chart-dialog-source");
  const canvas = mask.querySelector(".chart-dialog-canvas");
  const errorEl = mask.querySelector(".chart-dialog-error");
  textarea.value = item.source || "";

  /* 边写边看：停手 350ms 再渲，别每敲一个字都排一遍版 */
  let timer = 0;
  let seq = 0;
  let pickedStyle = item.chartStyle || "follow";
  const preview = async () => {
    const mine = (seq += 1);
    /* 预览也按右边这块的实际宽度排，看到的就是卡片里那个排法 */
    const avail = Math.max(320, canvas.clientWidth - 36);
    const result = await renderMermaid(textarea.value, pickedStyle, Math.round(avail / 40) * 40);
    if (mine !== seq || !canvas.isConnected) return;
    if (result.error) {
      errorEl.hidden = false;
      errorEl.textContent = result.error;
      /* 清掉上一张图：留着旧预览会让人以为这段错代码画出了那个结果 */
      canvas.innerHTML = "";
      return;
    }
    errorEl.hidden = true;
    canvas.innerHTML = result.svg;
    const svg = canvas.querySelector("svg");
    if (svg) svg.removeAttribute("height");
  };
  const queuePreview = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void preview(), 350);
  };

  textarea.addEventListener("input", () => {
    /* 手改源码时，如果又改回了某张模板的原样，下拉跟着跳回去；否则显示"自定义" */
    syncTypeSelect();
    queuePreview();
  });

  /* 类型下拉：22 种图各带一份能直接渲的示例。选了就把示例铺进左边的源码框，
     用户再在示例上改；改到不匹配任何模板时下拉回到「自定义」。
     只是改源码框，点「取消」还是原样丢弃，所以误选不会毁掉已有内容。 */
  const typeSelect = mask.querySelector(".chart-dialog-type");
  typeSelect.innerHTML =
    `<option value="">自定义</option>` +
    CHART_TYPES.map((t, i) => `<option value="${i}">${t.label}</option>`).join("");
  function syncTypeSelect() {
    const hit = chartTypeOf(textarea.value);
    typeSelect.value = hit ? String(CHART_TYPES.indexOf(hit)) : "";
  }
  syncTypeSelect();
  typeSelect.addEventListener("change", () => {
    /* 「自定义」不是一种图，选它只表示"不套模板"：什么都不改，把选中项拨回真实状态 */
    if (typeSelect.value === "") {
      syncTypeSelect();
      return;
    }
    const type = CHART_TYPES[Number(typeSelect.value)];
    if (!type) return;
    textarea.value = type.source;
    /* 光标落到开头，从第一行开始改最顺手 */
    textarea.setSelectionRange(0, 0);
    textarea.focus();
    void preview();
  });

  const styleSelect = mask.querySelector(".chart-dialog-style");
  styleSelect.value = item.chartStyle || "follow";
  styleSelect.addEventListener("change", () => {
    /* 换配色就立刻重渲预览；保存时才写回块上 */
    pickedStyle = styleSelect.value;
    void preview();
  });
  mask.querySelector(".chart-dialog-close").addEventListener("click", () => close(false));
  mask.querySelector(".chart-cancel").addEventListener("click", () => close(false));
  mask.querySelector(".chart-save").addEventListener("click", () => close(true));
  /* 点外部不关：写了一半的代码不该因为一下误触就没了 */
  mask.addEventListener("pointerdown", (e) => {
    if (!mask.querySelector(".chart-dialog").contains(e.target)) e.preventDefault();
  });

  document.addEventListener("keydown", onKey, true);
  document.body.append(mask);
  openEdit = close;

  void preview();
  textarea.focus();
  /* 光标落在一段代码的开头更顺手：直接全选的话一敲就把示例冲了 */
  textarea.setSelectionRange(0, 0);
  return true;
}

/* 图表类型目录在 chart-types.js：右键「图表模板」和编辑弹层的「类型」下拉共用那一份 */
export const CHART_TEMPLATES = CHART_TYPES;

/* 换配色：每块自己记一份，切完立刻重渲（缓存按配色分开存，来回切不重复算） */
export function setChartStyle(item, styleId) {
  const target = findItem(item?.id);
  if (!target || target.type !== "chart") return;
  if (target.chartStyle === styleId) return;
  target.chartStyle = styleId;
  const el = itemEls.get(target.id);
  if (el) syncItemElement(el, target);
  scheduleItemsSave();
  const label = CHART_STYLES.find(([id]) => id === styleId)?.[1] || styleId;
  showToast(`图表配色：${label}`);
}

/* 按渲染出来的 viewBox 算卡片该有多高：宽扁的甘特图不必占着方卡片的大片空白，
   竖长的流程图也不该被压成一小条。返回贴合后的高度；图还没画好返回 null。 */
function fittedHeight(el) {
  const stage = el?.querySelector(".canvas-chart-stage");
  const svg = stage?.querySelector("svg");
  const vb = svg?.viewBox?.baseVal;
  if (!vb || !vb.width || !vb.height) return null;
  const cs = stage ? getComputedStyle(stage) : null;
  const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 20;
  const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 20;
  const item = findItem(el.dataset.id);
  const w = item?.w || el.offsetWidth;
  const innerW = Math.max(1, w - padX);
  return Math.min(4000, Math.max(CHART_MIN_HEIGHT, Math.round(innerW * (vb.height / vb.width) + padY)));
}

/* 自动贴合：图表每次渲好都把高度调到贴合内容，用户不必手动点菜单。
   监听 paintChart 发出来的 chart:painted 信号，在事件捕获阶段处理已经渲完的 SVG。 */
let autoFitWatched = false;
export function watchChartAutoFit() {
  if (autoFitWatched) return;
  autoFitWatched = true;
  document.addEventListener("chart:painted", (e) => {
    const stage = e.target;
    const el = stage?.closest?.(".canvas-item");
    const id = el?.dataset?.id;
    if (!id) return;
    const item = findItem(id);
    if (!item || item.type !== "chart") return;
    const h = fittedHeight(el);
    if (h === null || h === Math.round(item.h)) return;
    item.h = h;
    syncItemElement(el, item);
    /* 高度变了要把选中框、连线等跟着刷新，并落盘 */
    scheduleItemsSave();
    document.dispatchEvent(new CustomEvent("chart:auto-fit", { detail: { id, h } }));
  }, true);
}

/* 换模板：直接改源码，卡片自己会重渲 */
export function applyChartTemplate(item, source) {
  const target = findItem(item?.id);
  if (!target || target.type !== "chart") return;
  target.source = source;
  const el = itemEls.get(target.id);
  if (el) syncItemElement(el, target);
  scheduleItemsSave();
  showToast("已换成这张图的模板");
}

/* 主题切换：Mermaid 的调色是渲进 SVG 里的，换主题必须重画一遍才算真的换过去。
   只在第一次调用时挂监听，后面再调不重复挂。 */
let themeWatched = false;

export function watchChartTheme() {
  if (themeWatched) return;
  themeWatched = true;
  document.addEventListener("themechange", () => {
    resetMermaidTheme();
    for (const [id, el] of itemEls) {
      const item = findItem(id);
      if (item?.type !== "chart") continue;
      const stage = el.querySelector(".canvas-chart-stage");
      const stateEl = el.querySelector(".canvas-chart-state");
      if (stage && stateEl) void paintChart(stage, stateEl, item);
    }
    /* Markdown 正文里的 mermaid 图表也要重画：它们不在 itemEls 里，
       但配色同样是渲进 SVG 的，主题一变就得跟着换 */
    repaintMermaidCharts();
  });
}
