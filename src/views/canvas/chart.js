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
          <label class="chart-dialog-style-label">配色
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

  textarea.addEventListener("input", queuePreview);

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

/* 常用图表模板：右键「图表模板」一键换形状，省得记 Mermaid 每种图的语法。
   都挑了 Mermaid 11 里稳定支持的写法，粘进去就能渲。 */
export const CHART_TEMPLATES = [
  {
    label: "流程图",
    source: `flowchart TD
  A[开始] --> B{判断}
  B -->|是| C[执行]
  B -->|否| D[结束]
  C --> D`,
  },
  {
    label: "时序图",
    source: `sequenceDiagram
  participant 用户
  participant 应用
  用户->>应用: 打开画布
  应用-->>用户: 返回内容
  用户->>应用: 拖动块
  应用-->>用户: 保存位置`,
  },
  {
    label: "甘特图",
    source: `gantt
  title 项目排期
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 设计
  需求梳理 :a1, 2026-01-05, 7d
  出图     :a2, after a1, 10d
  section 开发
  编码     :b1, after a2, 14d
  联调     :b2, after b1, 5d`,
  },
  {
    label: "类图",
    source: `classDiagram
  class 画布 {
    +String 名称
    +打开()
    +保存()
  }
  class 块 {
    +String 类型
    +移动()
  }
  画布 "1" --> "*" 块`,
  },
  {
    label: "状态图",
    source: `stateDiagram-v2
  [*] --> 草稿
  草稿 --> 评审: 提交
  评审 --> 草稿: 打回
  评审 --> 完成: 通过
  完成 --> [*]`,
  },
  {
    label: "ER 图",
    source: `erDiagram
  画布 ||--o{ 块 : 包含
  块 ||--o{ 连接 : 起点
  画布 {
    string 名称
    string 路径
  }
  块 {
    string 类型
    int 宽
    int 高
  }`,
  },
  {
    label: "饼图",
    source: `pie title 时间分配
  "专注工作" : 5
  "会议沟通" : 2
  "学习充电" : 2
  "休息" : 1`,
  },
  {
    label: "思维导图",
    source: `mindmap
  root((想法))
    产品
      面向谁
      解决什么
    技术
      用什么做
      怎么验证
    节奏
      先做什么`,
  },
  {
    label: "时间线",
    source: `timeline
  title 一年节奏
  一季度 : 立项
  二季度 : 打样
  三季度 : 上线
  四季度 : 复盘`,
  },
  {
    label: "用户旅程",
    source: `journey
  title 使用流程
  section 进入
    打开应用: 5: 用户
    找到画布: 4: 用户
  section 使用
    拖入素材: 3: 用户
    整理排版: 4: 用户`,
  },
  {
    label: "象限图",
    source: `quadrantChart
  title 优先级
  x-axis 紧急 --> 不紧急
  y-axis 不重要 --> 重要
  quadrant-1 马上做
  quadrant-2 排期做
  quadrant-3 有空再说
  quadrant-4 交给别人
  修线上问题: [0.85, 0.85]
  写文档: [0.3, 0.7]`,
  },
  {
    label: "柱状 / 折线",
    source: `xychart-beta
  title "每月产出"
  x-axis [1月, 2月, 3月, 4月]
  y-axis "数量" 0 --> 100
  bar [32, 58, 41, 74]
  line [32, 58, 41, 74]`,
  },
  {
    label: "Git 分支",
    source: `gitGraph
  commit id: "初始"
  branch feature
  commit id: "改动"
  commit id: "再改"
  checkout main
  merge feature`,
  },
  {
    label: "需求图",
    source: `requirementDiagram
  requirement 能画图 {
    id: 1
    text: 画布上能放下各种块
    risk: low
    verifymethod: test
  }
  element 画布 {
    type: 界面
  }
  画布 - satisfies -> 能画图`,
  },
];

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

/* 让卡片贴合图表本身的比例：宽扁的甘特图不必占着方卡片的大片空白，
   竖长的流程图也不该被压成一小条。按渲染出来的 viewBox 调一次高度。 */
export function fitChartToContent(item) {
  const target = findItem(item?.id);
  if (!target || target.type !== "chart") return;
  const el = itemEls.get(target.id);
  const svg = el?.querySelector(".canvas-chart-stage svg");
  const vb = svg?.viewBox?.baseVal;
  if (!vb || !vb.width || !vb.height) {
    showToast("图表还没画好，稍等一下再试");
    return;
  }
  const stage = el.querySelector(".canvas-chart-stage");
  const cs = stage ? getComputedStyle(stage) : null;
  const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 20;
  const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 20;
  const innerW = Math.max(1, target.w - padX);
  const h = Math.round(innerW * (vb.height / vb.width) + padY);
  target.h = Math.min(4000, Math.max(CHART_MIN_HEIGHT, h));
  syncItemElement(el, target);
  scheduleItemsSave();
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
  });
}
