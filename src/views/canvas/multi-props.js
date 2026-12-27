/* 多选面板的批量「样式」弹层（方案 A）：
 * 挂在底部多选浮条上方；字段 = 所有选中面板可批量外观能力的交集。
 * 同类型显示该类型全部可批量属性；混合类型只显示共同项；值不一致显示「混合」。
 * 修改实时应用到全部选中面板，沿用节流落盘。 */

import {
  ARROW_SIZE_DEFAULT,
  ARROW_SIZE_MAX,
  ARROW_SIZE_MIN,
  BORDER_DEFAULT_WIDTH,
  BORDER_MAX_WIDTH,
  LINE_WIDTH_DEFAULT,
  LINE_WIDTH_MAX,
  LINE_WIDTH_MIN,
  PAGE_RATIOS,
  PRESETS,
  findItem,
  itemEls,
  scheduleItemsSave,
  syncConnector,
  syncItemElement,
  updateSelection,
} from "../canvas.js";
import { closeColorPicker, openColorPicker, parseColor } from "../color-picker.js";
import { CHART_STYLES, chartStyleSwatchColor } from "../canvas-items/mermaid-render.js";
import { ensureBorderVisible } from "../canvas-items/util.js";
import { TEXT_LINE_HEIGHT_DEFAULT, TEXT_LINE_HEIGHT_MAX, TEXT_LINE_HEIGHT_MIN, TEXT_LINE_HEIGHT_STEP } from "../canvas-items/constants.js";
import { FILE_PANEL_STYLES, filePanelStyleOf, filePanelStyleThumbHtml, setFilePanelStyle } from "../canvas-items/file-panel-styles.js";

const TYPE_NAMES = {
  rect: "矩形",
  ellipse: "椭圆",
  text: "文字",
  image: "图片",
  chart: "图表",
  line: "直线",
  arrow: "箭头",
  connector: "连线",
  audio: "音乐",
  playlist: "歌单",
  video: "视频",
  picture: "画面",
  file: "文件",
  ebook: "电子书",
  wxarticle: "公众号文章",
  ttarticle: "头条文章",
  link: "链接",
  page: "提案页",
  gen: "生图",
  genvideo: "生视频",
};

/* 各类型可批量编辑的外观能力。只列真实渲染链路会响应的字段，避免「改了但看不出来」。 */
const TYPE_CAPS = {
  rect: ["preset", "fill", "borderColor", "borderWidth", "radius"],
  ellipse: ["preset", "fill", "borderColor", "borderWidth"],
  text: [
    "preset",
    "textColor",
    "fontSize",
    "bold",
    "italic",
    "underline",
    "strike",
    "lineHeight",
    "align",
    "fill",
    "borderColor",
    "borderWidth",
    "radius",
  ],
  image: ["borderColor", "borderWidth", "radius"],
  chart: ["chartStyle", "fill", "borderColor", "borderWidth", "radius"],
  picture: ["fill", "borderColor", "borderWidth", "radius"],
  line: ["strokeColor", "lineWidth"],
  arrow: ["strokeColor", "lineWidth", "arrowSize"],
  connector: ["strokeColor", "lineShape", "lineArrow", "bend"],
  audio: ["fill", "radius"],
  playlist: ["radius"],
  video: ["radius"],
  file: ["panelStyle", "radius"],
  link: ["fill", "radius", "iconColor"],
  page: ["ratio"],
  wxarticle: ["radius"],
  ttarticle: ["radius"],
  gen: ["borderColor", "borderWidth", "radius"],
  genvideo: ["borderColor", "borderWidth", "radius"],
  ebook: ["radius"],
};

const FIELD_ORDER = [
  "preset",
  "panelStyle",
  "fill",
  "borderColor",
  "strokeColor",
  "lineWidth",
  "arrowSize",
  "textColor",
  "iconColor",
  "fontSize",
  "bold",
  "italic",
  "underline",
  "strike",
  "lineHeight",
  "align",
  "borderWidth",
  "radius",
  "chartStyle",
  "lineShape",
  "lineArrow",
  "bend",
  "ratio",
];

const SHAPE_PRESETS = [
  { label: "透明", fill: "", border: "", radius: 12, swatch: "transparent" },
  { label: "白卡", fill: "linear-gradient(135deg, #ffffff, #eef2f7)", border: "#d7dbe3", radius: 14, swatch: "soft" },
  { label: "雾面", fill: "linear-gradient(135deg, #f5f8fc, #e4eaf4)", border: "", radius: 16, swatch: "soft" },
  { label: "浅灰", fill: "linear-gradient(135deg, #f2f3f5, #dfe2e8)", border: "", radius: 16, swatch: "soft" },
  { label: "暖黄", fill: "linear-gradient(135deg, #fff9e0, #ffe6a3)", border: "", radius: 18, swatch: "soft" },
  { label: "浅绿", fill: "linear-gradient(135deg, #eef9ee, #cbe9cf)", border: "", radius: 18, swatch: "soft" },
  { label: "墨黑", fill: "linear-gradient(135deg, #2b303b, #13161d)", border: "", radius: 14, swatch: "soft" },
  { label: "重点框", fill: "linear-gradient(135deg, #ffffff, #fff0f0)", border: "#e5484d", radius: 20, swatch: "focus" },
];

const ELLIPSE_PRESETS = [
  { label: "透明", fill: "", border: "", swatch: "transparent" },
  { label: "白圆", fill: "linear-gradient(135deg, #ffffff, #eef2f7)", border: "#d7dbe3", swatch: "soft" },
  { label: "雾面", fill: "linear-gradient(135deg, #f5f8fc, #e4eaf4)", border: "", swatch: "soft" },
  { label: "浅灰", fill: "linear-gradient(135deg, #f2f3f5, #dfe2e8)", border: "", swatch: "soft" },
  { label: "暖黄", fill: "linear-gradient(135deg, #fff9e0, #ffe6a3)", border: "", swatch: "soft" },
  { label: "浅绿", fill: "linear-gradient(135deg, #eef9ee, #cbe9cf)", border: "", swatch: "soft" },
  { label: "墨黑", fill: "linear-gradient(135deg, #2b303b, #13161d)", border: "", swatch: "soft" },
  { label: "重点圈", fill: "linear-gradient(135deg, #ffffff, #fff0f0)", border: "#e5484d", swatch: "focus" },
];

const TEXT_PRESETS = [
  { label: "全透明", color: "", fill: "", border: "" },
  { label: "黑字白底", color: "#1a1a1a", fill: "#ffffff", border: "" },
  { label: "白字黑底", color: "#ffffff", fill: "#1a1a1a", border: "" },
  { label: "黄便签", color: "#3a2f00", fill: "#fff4c2", border: "" },
  { label: "蓝底白字", color: "#ffffff", fill: "#2563eb", border: "" },
  { label: "红线稿", color: "#d92d20", fill: "", border: "" },
  { label: "绿便签", color: "#1a3a1a", fill: "#e3f5e1", border: "" },
  { label: "描边卡", color: "", fill: "", border: "#9a9a9a" },
];

const FILL_SWATCHES = [
  { label: "透明", value: "" },
  { label: "白", value: "#ffffff" },
  { label: "暖黄", value: "linear-gradient(135deg, #fff9e0, #ffe6a3)" },
  { label: "浅绿", value: "linear-gradient(135deg, #eef9ee, #cbe9cf)" },
  { label: "雾面", value: "linear-gradient(135deg, #f5f8fc, #e4eaf4)" },
  { label: "墨黑", value: "linear-gradient(135deg, #2b303b, #13161d)" },
  { label: "浅红", value: "linear-gradient(135deg, #fff5f5, #ffe0e0)" },
];

const BORDER_SWATCHES = [
  { label: "无边框", value: "" },
  { label: "浅灰", value: "#d7dbe3" },
  { label: "蓝", value: "#4a78c2" },
  { label: "红", value: "#e5484d" },
  { label: "绿", value: "#2f9e63" },
  { label: "橙", value: "#e09b2d" },
  { label: "紫", value: "#8b5cf6" },
  { label: "深灰", value: "#1f2937" },
  { label: "蓝紫渐变", value: "linear-gradient(135deg, #4a78c2, #8b5cf6)" },
];

const STROKE_SWATCHES = [
  { label: "深灰", value: "#4b5563" },
  { label: "蓝", value: "#4a78c2" },
  { label: "红", value: "#e5484d" },
  { label: "绿", value: "#2f9e63" },
  { label: "橙", value: "#e09b2d" },
  { label: "紫", value: "#8b5cf6" },
  { label: "浅灰", value: "#9aa1ac" },
  { label: "蓝紫渐变", value: "linear-gradient(135deg, #4a78c2, #8b5cf6)" },
];

const TEXT_COLOR_SWATCHES = [
  { label: "跟随主题", value: "" },
  { label: "深色", value: "#1f2937" },
  { label: "白色", value: "#ffffff" },
  { label: "红", value: "#d92d20" },
  { label: "蓝", value: "#2563eb" },
  { label: "绿", value: "#2f9e63" },
  { label: "橙", value: "#e09b2d" },
  { label: "紫", value: "#8b5cf6" },
];

const ICON_SWATCHES = [
  { label: "跟随主题", value: "" },
  { label: "蓝", value: "#4a78c2" },
  { label: "红", value: "#e5484d" },
  { label: "绿", value: "#2f9e63" },
  { label: "橙", value: "#e09b2d" },
  { label: "紫", value: "#8b5cf6" },
  { label: "深灰", value: "#1f2937" },
];

const RADIUS_MAX = 100;
const FONT_STEPS = [12, 14, 16, 18, 20, 24, 32, 48, 64, 96, 128, 160, 200];
/* 和单块取色同口径：背景、边框、线条都支持渐变 + 透明度；文字色/图标色保持纯色。 */
const GRADIENT_FIELDS = new Set(["fill", "borderColor", "strokeColor"]);

let multiProps = null;

function paletteOf(field) {
  if (field === "fill") return FILL_SWATCHES;
  if (field === "borderColor") return BORDER_SWATCHES;
  if (field === "strokeColor") return STROKE_SWATCHES;
  if (field === "textColor") return TEXT_COLOR_SWATCHES;
  if (field === "iconColor") return ICON_SWATCHES;
  return [];
}

function defaultCustomColor(field) {
  if (field === "fill") return "#ffffff";
  if (field === "textColor") return "#1f2937";
  return "#4a78c2";
}

/* 预制样式家族：矩形、圆形、文字各有一套预设，不能混着套；混选时不出预制样式。 */
function presetFamily(items) {
  if (!items.length) return "";
  if (items.every((item) => item.type === "rect")) return "shape";
  if (items.every((item) => item.type === "ellipse")) return "ellipse";
  if (items.every((item) => item.type === "text")) return "text";
  if (items.every((item) => item.type === "link")) return "link";
  return "";
}

function presetsForFamily(family) {
  if (family === "text") return TEXT_PRESETS;
  if (family === "ellipse") return ELLIPSE_PRESETS;
  return SHAPE_PRESETS;
}

export function multiCommonFields(items) {
  if (!items?.length) return [];
  const capsList = items.map((item) => TYPE_CAPS[item.type] || []);
  let fields = FIELD_ORDER.filter((field) => capsList.every((caps) => caps.includes(field)));
  if (fields.includes("preset") && !presetFamily(items)) {
    fields = fields.filter((field) => field !== "preset");
  }
  /* 纯文字多选：把字形合并成一行「字形」开关组，并把文字相关属性提到背景/边框前面 */
  if (items.every((item) => item.type === "text")) {
    const textOrder = [
      "preset",
      "textColor",
      "fontSize",
      "fontStyle",
      "lineHeight",
      "align",
      "fill",
      "borderColor",
      "borderWidth",
      "radius",
    ];
    return textOrder.filter((field) => (field === "fontStyle" ? fields.includes("bold") : fields.includes(field)));
  }
  return fields;
}

export function multiPropsAvailable(ids) {
  const items = (ids || []).map((id) => findItem(id)).filter(Boolean);
  return items.length > 1 && multiCommonFields(items).length > 0;
}

/* 单选浮条也共用一个「样式」入口：只要这个面板有可编辑外观就显示 */
export function singlePropsAvailable(item) {
  return Boolean(item) && multiCommonFields([item]).length > 0;
}

export function isMultiPropsOpen() {
  return Boolean(multiProps);
}

/* ---------- 读写值 ---------- */

function fieldValue(item, field) {
  switch (field) {
    case "panelStyle":
      return filePanelStyleOf(item).id;
    case "fill":
      return (item.type === "picture" ? item.paperColor : item.fillColor) || "";
    case "borderColor":
      return item.borderColor || "";
    case "strokeColor":
      return item.type === "connector" ? item.color || "" : item.borderColor || "";
    case "lineWidth":
      return Number.isFinite(item.lineWidth) ? item.lineWidth : LINE_WIDTH_DEFAULT;
    case "arrowSize":
      return Number.isFinite(item.arrowSize) ? item.arrowSize : ARROW_SIZE_DEFAULT;
    case "textColor":
      return item.color || "";
    case "iconColor":
      return item.iconColor || "";
    case "borderWidth":
      return Number.isFinite(item.borderWidth) ? item.borderWidth : BORDER_DEFAULT_WIDTH;
    case "radius":
      return Number.isFinite(item.radius) ? item.radius : 0;
    case "fontSize":
      return Number.isFinite(item.fontSize) ? item.fontSize : 14;
    case "bold":
    case "italic":
    case "underline":
    case "strike":
      return item[field] === true;
    case "lineHeight":
      return Number.isFinite(item.lineHeight) ? item.lineHeight : TEXT_LINE_HEIGHT_DEFAULT;
    case "align":
      return item.align || "left";
    case "chartStyle":
      return item.chartStyle || "follow";
    case "lineShape":
      return item.shape === "elbow" ? "elbow" : "curve";
    case "lineArrow":
      return item.arrow === "none" ? "none" : item.arrow === "both" ? "both" : "end";
    case "bend":
      return Boolean(item.bend);
    case "ratio":
      return PAGE_RATIOS[item.ratio] ? item.ratio : "a4";
    default:
      return "";
  }
}

function fieldState(items, field) {
  const values = items.map((item) => fieldValue(item, field));
  const first = values[0];
  const mixed = values.some((value) => value !== first);
  return { value: first, mixed, values };
}

function syncItem(item) {
  if (item.type === "connector") {
    syncConnector(item);
    return;
  }
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
}

function applyFieldOne(item, field, value) {
  if (!(TYPE_CAPS[item.type] || []).includes(field)) return;
  switch (field) {
    case "panelStyle":
      setFilePanelStyle(item, value);
      syncItem(item);
      break;
    case "fill":
      if (item.type === "picture") item.paperColor = value;
      else item.fillColor = value;
      syncItem(item);
      break;
    case "borderColor":
      item.borderColor = value;
      /* 文字块边框随颜色开关，和单块取色同口径 */
      if (item.type === "text") item.bordered = Boolean(value);
      syncItem(item);
      break;
    case "strokeColor":
      if (item.type === "connector") item.color = value;
      else item.borderColor = value;
      syncItem(item);
      break;
    case "lineWidth":
      item.lineWidth = Math.max(
        LINE_WIDTH_MIN,
        Math.min(LINE_WIDTH_MAX, Math.round(Number(value) || LINE_WIDTH_DEFAULT)),
      );
      syncItem(item);
      break;
    case "arrowSize":
      item.arrowSize = Math.max(
        ARROW_SIZE_MIN,
        Math.min(ARROW_SIZE_MAX, Math.round(Number(value) || ARROW_SIZE_DEFAULT)),
      );
      syncItem(item);
      break;
    case "textColor":
      item.color = value;
      syncItem(item);
      break;
    case "iconColor":
      item.iconColor = value;
      syncItem(item);
      break;
    case "borderWidth": {
      const width = Math.max(0, Math.min(BORDER_MAX_WIDTH, Math.round(Number(value) || 0)));
      item.borderWidth = width;
      if (width > 0) ensureBorderVisible(item);
      syncItem(item);
      break;
    }
    case "radius":
      item.radius = Math.max(0, Math.min(RADIUS_MAX, Math.round(Number(value) || 0)));
      syncItem(item);
      break;
    case "fontSize":
      item.fontSize = Math.max(8, Math.min(200, Math.round(Number(value) || 14)));
      syncItem(item);
      if (item.type === "text") {
        const el = itemEls.get(item.id);
        if (el) item.h = el.offsetHeight;
      }
      break;
    case "bold":
    case "italic":
    case "underline":
    case "strike":
      item[field] = value === true || value === "true";
      syncItem(item);
      break;
    case "lineHeight":
      item.lineHeight = Number(
        Math.min(
          TEXT_LINE_HEIGHT_MAX,
          Math.max(
            TEXT_LINE_HEIGHT_MIN,
            Math.round((Number(value) || TEXT_LINE_HEIGHT_DEFAULT) / TEXT_LINE_HEIGHT_STEP) * TEXT_LINE_HEIGHT_STEP,
          ),
        ).toFixed(1),
      );
      syncItem(item);
      if (item.type === "text") {
        const el = itemEls.get(item.id);
        if (el) item.h = el.offsetHeight;
      }
      break;
    case "align":
      item.align = value;
      syncItem(item);
      if (item.type === "text") {
        const el = itemEls.get(item.id);
        if (el) item.h = el.offsetHeight;
      }
      break;
    case "chartStyle":
      item.chartStyle = value;
      syncItem(item);
      break;
    case "lineShape":
      if (item.type === "connector") item.shape = value;
      syncItem(item);
      break;
    case "lineArrow":
      if (item.type === "connector") item.arrow = value;
      syncItem(item);
      break;
    case "bend":
      if (item.type === "connector") {
        if (value) item.bend = true;
        else {
          delete item.bend;
          delete item.points;
        }
      }
      syncItem(item);
      break;
    case "ratio":
      if (item.type === "page" && PAGE_RATIOS[value]) {
        item.ratio = value;
        item.w = PAGE_RATIOS[value].w;
        item.h = PAGE_RATIOS[value].h;
        syncItem(item);
      }
      break;
    default:
      break;
  }
}

function applyField(items, field, value, { save = true, refresh = true } = {}) {
  for (const item of items) applyFieldOne(item, field, value);
  if (refresh) updateSelection();
  if (save) scheduleItemsSave();
}

function shapePresetMatches(item, preset) {
  if ((item.fillColor || "") !== preset.fill) return false;
  if ((item.borderColor || "") !== preset.border) return false;
  if (item.type === "rect" && Number.isFinite(preset.radius) && (item.radius || 0) !== preset.radius) {
    return false;
  }
  return true;
}

function textPresetMatches(item, preset) {
  return (
    (item.color || "") === (preset.color || "") &&
    (item.fillColor || "") === (preset.fill || "") &&
    (item.borderColor || "") === (preset.border || "") &&
    Boolean(item.bordered) === Boolean(preset.border)
  );
}

function applyPreset(items, family, index) {
  if (family === "shape" || family === "ellipse") {
    const preset = presetsForFamily(family)[index];
    if (!preset) return;
    for (const item of items) {
      if (item.type !== (family === "ellipse" ? "ellipse" : "rect")) continue;
      item.fillColor = preset.fill || "";
      item.borderColor = preset.border || "";
      if (item.type === "rect" && Number.isFinite(preset.radius)) item.radius = preset.radius;
      syncItem(item);
    }
  } else if (family === "text") {
    const preset = TEXT_PRESETS[index];
    if (!preset) return;
    for (const item of items) {
      if (item.type !== "text") continue;
      item.color = preset.color || "";
      item.fillColor = preset.fill || "";
      item.borderColor = preset.border || "";
      item.bordered = Boolean(preset.border);
      syncItem(item);
    }
  } else {
    return;
  }
  updateSelection();
  scheduleItemsSave();
}

/* ---------- 文案与控件 ---------- */

function fieldLabel(field, family) {
  switch (field) {
    case "preset":
      return family === "text" ? "文字样式" : "预制样式";
    case "panelStyle":
      return "面板风格";
    case "fill":
      return "背景";
    case "borderColor":
      return "边框颜色";
    case "strokeColor":
      return "线条颜色";
    case "lineWidth":
      return "线宽";
    case "arrowSize":
      return "箭头大小";
    case "textColor":
      return "文字颜色";
    case "iconColor":
      return family === "link" ? "文字颜色" : "箭头颜色";
    case "fontSize":
      return "字号";
    case "bold":
      return "粗体";
    case "italic":
      return "斜体";
    case "underline":
      return "下划线";
    case "strike":
      return "删除线";
    case "lineHeight":
      return "行高";
    case "fontStyle":
      return "字形";
    case "align":
      return "文字对齐";
    case "borderWidth":
      return "边框宽度";
    case "radius":
      return "圆角";
    case "chartStyle":
      return "配色方案";
    case "lineShape":
      return "线型";
    case "lineArrow":
      return "箭头";
    case "bend":
      return "折点";
    case "ratio":
      return "页面比例";
    default:
      return field;
  }
}

function colorTextLabel(field, value) {
  if (value) {
    const raw = String(value);
    if (raw.startsWith("linear-gradient")) return "渐变";
    const parsed = parseColor(raw);
    if (parsed?.hex && parsed.alpha < 255) {
      return `${parsed.hex} ${Math.round((parsed.alpha / 255) * 100)}%`;
    }
    return raw;
  }
  if (field === "fill") return "透明";
  if (field === "borderColor" || field === "strokeColor") return "无边框";
  return "跟随主题";
}

function esc(text) {
  return String(text).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
}

function typeSummary(items) {
  const counts = new Map();
  for (const item of items) {
    const name = TYPE_NAMES[item.type] || item.type;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => `${name} ×${count}`).join("、");
}

function colorRowHtml(field, label) {
  const swatches = paletteOf(field);
  return `
    <div class="canvas-mp-row" data-field="${field}">
      <div class="canvas-mp-label"><span>${esc(label)}</span></div>
      <div class="canvas-mp-control">
        <span class="canvas-mp-color-value">
          <span class="canvas-mp-chip" data-color-chip></span>
          <span class="canvas-mp-color-text" data-color-text>—</span>
        </span>
        <span class="canvas-mp-swatch-row">
          ${swatches
            .map(
              (swatch, index) =>
                `<button type="button" class="canvas-mp-swatch${swatch.value ? "" : " is-empty"}" data-swatch-index="${index}" title="${esc(swatch.label)}" aria-label="${esc(swatch.label)}"${swatch.value ? ` style="background:${swatch.value}"` : ""}></button>`,
            )
            .join("")}
        </span>
        <button type="button" class="canvas-mp-custom" data-open-picker title="调色：纯色 / 渐变 / 透明度" aria-label="调色，支持纯色、渐变与透明度">
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <path d="M9 2.2a6.8 6.8 0 1 0 0 13.6h1.3a1.6 1.6 0 0 0 1.2-2.7 1.5 1.5 0 0 1 1.1-2.5h1.2A2.2 2.2 0 0 0 15.8 8.4C15.6 4.9 12.6 2.2 9 2.2Z"/>
            <circle cx="6" cy="8" r=".9"/><circle cx="8.2" cy="5.6" r=".9"/><circle cx="11.4" cy="6.3" r=".9"/>
          </svg>
          <span>调色</span>
        </button>
      </div>
    </div>`;
}

function sliderRowHtml(field, label, min, max, step) {
  return `
    <div class="canvas-mp-row" data-field="${field}">
      <div class="canvas-mp-label">
        <span>${esc(label)}</span>
        <span class="canvas-mp-mixed-tag" data-mixed-tag hidden>混合</span>
      </div>
      <div class="canvas-mp-control canvas-mp-slider-control">
        <input type="range" data-range min="${min}" max="${max}" step="${step}" value="${min}" aria-label="${esc(label)}">
        <span class="canvas-mp-num" data-num>—</span>
      </div>
    </div>`;
}

function segRowHtml(field, label, options) {
  return `
    <div class="canvas-mp-row" data-field="${field}">
      <div class="canvas-mp-label">
        <span>${esc(label)}</span>
        <span class="canvas-mp-mixed-tag" data-mixed-tag hidden>混合</span>
      </div>
      <div class="canvas-mp-control">
        <div class="canvas-mp-seg" role="group" aria-label="${esc(label)}">
          ${options
            .map((option) => {
            const dot = option.swatch
              ? `<span class="canvas-mp-seg-dot" style="background:${option.swatch}"></span>`
              : "";
            return `<button type="button" class="canvas-mp-seg-btn" data-seg-value="${esc(option.value)}" aria-pressed="false">${dot}${esc(option.label)}</button>`;
          })
            .join("")}
        </div>
      </div>
    </div>`;
}

function presetRowHtml(family, label) {
  const presets = presetsForFamily(family);
  return `
    <div class="canvas-mp-row" data-field="preset" data-preset-family="${family}">
      <div class="canvas-mp-label"><span>${esc(label)}</span></div>
      <div class="canvas-mp-preset-grid">
        ${presets
          .map((preset, index) => {
            const fillCss = preset.fill ? `background:${preset.fill};` : "";
            const borderCss = preset.border
              ? `border:2px solid ${preset.border};`
              : "border:1.2px dashed color-mix(in srgb, var(--fg) 28%, transparent);";
            const swatchStyle =
              family === "ellipse"
                ? `${fillCss}${borderCss}width:32px;height:32px;border-radius:50%`
                : family === "shape"
                  ? `${fillCss}${borderCss}border-radius:${Math.min(12, 4 + (preset.radius || 0) / 3)}px`
                  : `${fillCss}${borderCss}border-radius:7px;color:${preset.color || "var(--fg)"}`;
            const emptyClass = preset.fill ? "" : " is-empty";
            const ink = family === "text" ? `<span class="canvas-mp-preset-ink">Aa</span>` : "";
            return `<button type="button" class="canvas-mp-preset-card" data-preset-index="${index}" title="${esc(preset.label)}" aria-pressed="false">
              <span class="canvas-mp-preset-swatch${emptyClass}" style="${swatchStyle}">${ink}</span>
              <span class="canvas-mp-preset-name">${esc(preset.label)}</span>
            </button>`;
          })
          .join("")}
      </div>
    </div>`;
}

function optionsForField(field, items) {
  if (BOOL_FIELDS.has(field)) {
    return [
      { value: "true", label: "开启" },
      { value: "false", label: "关闭" },
    ];
  }
  if (field === "align") {
    return [
      { value: "left", label: "左对齐" },
      { value: "center", label: "居中" },
      { value: "right", label: "右对齐" },
    ];
  }
  if (field === "lineShape") {
    return [
      { value: "curve", label: "曲线" },
      { value: "elbow", label: "折线" },
    ];
  }
  if (field === "lineArrow") {
    return [
      { value: "none", label: "无" },
      { value: "end", label: "单向" },
      { value: "both", label: "双向" },
    ];
  }
  if (field === "bend") {
    return [
      { value: "false", label: "关闭" },
      { value: "true", label: "开启" },
    ];
  }
  if (field === "chartStyle") {
    return CHART_STYLES.map(([id, label]) => ({
      value: id,
      label,
      swatch: chartStyleSwatchColor(id),
    }));
  }
  if (field === "ratio") {
    return Object.entries(PAGE_RATIOS).map(([id, preset]) => ({ value: id, label: preset.label }));
  }
  return [];
}

function fontStyleRowHtml(label) {
  const toggles = [
    ["bold", "粗体"],
    ["italic", "斜体"],
    ["underline", "下划线"],
    ["strike", "删除线"],
  ];
  return `
    <div class="canvas-mp-row" data-field="fontStyle">
      <div class="canvas-mp-label">
        <span>${esc(label)}</span>
        <span class="canvas-mp-mixed-tag" data-mixed-tag hidden>混合</span>
      </div>
      <div class="canvas-mp-control">
        <div class="canvas-mp-seg" role="group" aria-label="${esc(label)}">
          ${toggles
            .map(
              ([prop, text]) =>
                `<button type="button" class="canvas-mp-seg-btn" data-toggle-prop="${prop}" aria-pressed="false">${esc(text)}</button>`,
            )
            .join("")}
        </div>
      </div>
    </div>`;
}

function fileStyleRowHtml(label) {
  return `
    <div class="canvas-mp-row canvas-mp-row-file-style" data-field="panelStyle">
      <div class="canvas-mp-label">
        <span>${esc(label)}</span>
        <span class="canvas-mp-mixed-tag" data-mixed-tag hidden>混合</span>
      </div>
      <div class="canvas-mp-control">
        <div class="canvas-mp-file-style-grid">
          ${FILE_PANEL_STYLES.map(
            (style) =>
              `<button type="button" class="canvas-mp-file-style" data-panel-style="${style.id}" title="${esc(style.label)} · ${esc(style.hint)}" aria-pressed="false">${filePanelStyleThumbHtml(style)}<span class="canvas-mp-file-style-name">${esc(style.label)}</span></button>`,
          ).join("")}
        </div>
      </div>
    </div>`;
}

function fieldRowHtml(field, items, family) {
  const label = fieldLabel(field, family);
  if (field === "preset") return presetRowHtml(family, label);
  if (field === "panelStyle") return fileStyleRowHtml(label);
  if (field === "fontStyle") return fontStyleRowHtml(label);
  if (field === "fill" || field === "borderColor" || field === "strokeColor" || field === "textColor" || field === "iconColor") {
    return colorRowHtml(field, label);
  }
  if (field === "borderWidth") return sliderRowHtml(field, label, 0, BORDER_MAX_WIDTH, 1);
  if (field === "lineWidth") return sliderRowHtml(field, label, LINE_WIDTH_MIN, LINE_WIDTH_MAX, 1);
  if (field === "arrowSize") return sliderRowHtml(field, label, ARROW_SIZE_MIN, ARROW_SIZE_MAX, 1);
  if (field === "radius") return sliderRowHtml(field, label, 0, RADIUS_MAX, 1);
  if (field === "fontSize") return sliderRowHtml(field, label, 8, 200, 1);
  if (field === "lineHeight") {
    return sliderRowHtml(field, label, TEXT_LINE_HEIGHT_MIN, TEXT_LINE_HEIGHT_MAX, TEXT_LINE_HEIGHT_STEP);
  }
  return segRowHtml(field, label, optionsForField(field, items));
}

/* ---------- 弹层生命周期 ---------- */

function updateStyleButton(open) {
  /* 多选条的「样式」和单选条的「样式」共用同一个弹层：两边按钮的已打开态一起同步 */
  for (const btn of document.querySelectorAll(
    '.canvas-selection-bar [data-selection-action="style"], .canvas-single-bar [data-single-action="style"]',
  )) {
    btn.classList.toggle("is-open", Boolean(open));
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  }
}

function positionPopup(el, anchor) {
  const bar =
    anchor?.closest?.(".canvas-selection-bar, .canvas-single-bar") ||
    document.querySelector(".canvas-single-bar:not([hidden]), .canvas-selection-bar:not([hidden])");
  const barRect = bar && !bar.hidden ? bar.getBoundingClientRect() : null;
  const anchorRect = anchor?.getBoundingClientRect?.();
  const rect = el.getBoundingClientRect();
  const anchorCenter = barRect
    ? barRect.left + barRect.width / 2
    : anchorRect
      ? anchorRect.left + anchorRect.width / 2
      : window.innerWidth / 2;
  const anchorTop = barRect ? barRect.top : anchorRect ? anchorRect.top : window.innerHeight;
  const left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, Math.round(anchorCenter - rect.width / 2)));
  const top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, Math.round(anchorTop - rect.height - 12)));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

export function closeMultiProps() {
  if (!multiProps) return;
  const active = multiProps;
  multiProps = null;
  document.removeEventListener("pointerdown", active.onDocDown, true);
  document.removeEventListener("keydown", active.onKeyDown, true);
  document.removeEventListener("inspace:items-removed", active.onItemsRemoved);
  window.removeEventListener("resize", active.onResize);
  active.el.remove();
  updateStyleButton(false);
  document.dispatchEvent(new CustomEvent("inspace:multi-props-closed"));
}

function sameIds(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

export function syncMultiPropsWithSelection(ids) {
  if (!multiProps) return;
  /* 单选弹层（1 项）和多选弹层（≥2 项）共用这一份状态：选中集合一变就收起 */
  if (!ids || !sameIds(multiProps.ids, ids)) closeMultiProps();
}

function currentItems() {
  if (!multiProps) return [];
  return multiProps.ids.map((id) => findItem(id)).filter(Boolean);
}

function syncUI() {
  if (!multiProps) return;
  const el = multiProps.el;
  const items = currentItems();
  if (!items.length) {
    closeMultiProps();
    return;
  }
  const family = presetFamily(items);

  const presetRow = el.querySelector('[data-field="preset"]');
  if (presetRow) {
    const presets = presetsForFamily(family);
    for (const btn of presetRow.querySelectorAll("[data-preset-index]")) {
      const index = Number(btn.dataset.presetIndex);
      const preset = presets[index];
      if (!preset) continue;
      const active = items.every((item) =>
        family === "text" ? textPresetMatches(item, preset) : shapePresetMatches(item, preset),
      );
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  for (const row of el.querySelectorAll(".canvas-mp-row[data-field]")) {
    const field = row.dataset.field;
    if (field === "preset") continue;
    const state = fieldState(items, field);
    const mixedTag = row.querySelector("[data-mixed-tag]");
    if (mixedTag) mixedTag.hidden = !state.mixed;

    if (field === "panelStyle") {
      row.classList.toggle("is-mixed", state.mixed);
      for (const btn of row.querySelectorAll("[data-panel-style]")) {
        const on = !state.mixed && btn.dataset.panelStyle === state.value;
        btn.classList.toggle("is-active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
      continue;
    }

    if (ROWS_COLOR.has(field)) {
      const chip = row.querySelector("[data-color-chip]");
      const text = row.querySelector("[data-color-text]");
      const pickerBtn = row.querySelector("[data-open-picker]");
      const value = state.value || "";
      row.classList.toggle("is-mixed", state.mixed);
      if (chip) {
        chip.classList.toggle("is-mixed", state.mixed);
        chip.classList.toggle("is-empty", !state.mixed && !value);
        chip.style.background = state.mixed ? "" : value;
      }
      if (text) text.textContent = state.mixed ? "混合" : colorTextLabel(field, value);
      if (pickerBtn) pickerBtn.classList.toggle("is-open", multiProps?.pickerField === field);
      const swatches = paletteOf(field);
      for (const btn of row.querySelectorAll("[data-swatch-index]")) {
        const swatch = swatches[Number(btn.dataset.swatchIndex)];
        const active = !state.mixed && swatch && (value || "") === swatch.value;
        btn.classList.toggle("is-active", Boolean(active));
      }
      continue;
    }

    if (ROWS_RANGE.has(field)) {
      const slider = row.querySelector("[data-range]");
      const num = row.querySelector("[data-num]");
      row.classList.toggle("is-mixed", state.mixed);
      const step = Number(slider?.step) || 1;
      const decimals = step < 1 ? 1 : 0;
      if (slider) {
        if (state.mixed) {
          const nums = state.values.map(Number).filter(Number.isFinite);
          const avg = nums.length ? nums.reduce((sum, n) => sum + n, 0) / nums.length : Number(slider.min);
          const snapped = Math.round(avg / step) * step;
          slider.value = String(Number(Math.max(Number(slider.min), Math.min(Number(slider.max), snapped)).toFixed(3)));
        } else {
          slider.value = String(Number(state.value) || 0);
        }
      }
      if (num) {
        if (state.mixed) num.textContent = "混合";
        else if (field === "lineHeight") num.textContent = Number(state.value || 0).toFixed(decimals);
        else num.textContent = `${Math.round(Number(state.value) || 0)}px`;
      }
      continue;
    }

    if (field === "fontStyle") {
      let anyMixed = false;
      for (const btn of row.querySelectorAll("[data-toggle-prop]")) {
        const prop = btn.dataset.toggleProp;
        const propState = fieldState(items, prop);
        const on = !propState.mixed && propState.value === true;
        btn.classList.toggle("is-on", on);
        btn.classList.toggle("is-mixed", propState.mixed);
        btn.setAttribute("aria-pressed", propState.mixed ? "mixed" : on ? "true" : "false");
        if (propState.mixed) anyMixed = true;
      }
      row.classList.toggle("is-mixed", anyMixed);
      continue;
    }

    if (ROWS_SEG.has(field)) {
      row.classList.toggle("is-mixed", state.mixed);
      const current = BOOL_FIELDS.has(field) || field === "bend" ? String(Boolean(state.value)) : String(state.value);
      for (const btn of row.querySelectorAll("[data-seg-value]")) {
        const on = !state.mixed && btn.dataset.segValue === current;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
      if (field === "chartStyle") {
        for (const btn of row.querySelectorAll("[data-seg-value]")) {
          btn.classList.toggle("is-on", !state.mixed && btn.dataset.segValue === current);
        }
      }
    }
  }
}

const BOOL_FIELDS = new Set(["bold", "italic", "underline", "strike"]);
const ROWS_COLOR = new Set(["fill", "borderColor", "strokeColor", "textColor", "iconColor"]);
const ROWS_RANGE = new Set(["borderWidth", "lineWidth", "arrowSize", "radius", "fontSize", "lineHeight"]);
const ROWS_SEG = new Set(["bold", "italic", "underline", "strike", "align", "chartStyle", "lineShape", "lineArrow", "bend", "ratio"]);

/* 多选颜色编辑接入画布统一取色盘（支持纯色、双色标渐变、透明度、hex 输入）。
 * 取色盘打开期间的颜色变更实时应用到全部选中面板；Esc 取消时逐项还原打开前快照（混合态也不会被清空）。 */
function openMultiColorPicker(field, anchor) {
  if (!multiProps) return;
  const items = currentItems();
  if (!items.length) return;
  const snapshot = items.map((item) => ({
    id: item.id,
    value: fieldValue(item, field),
    bordered: item.type === "text" && field === "borderColor" ? Boolean(item.bordered) : undefined,
  }));
  const state = fieldState(items, field);
  const ids = items.map((item) => item.id);
  const popRect = multiProps.el.getBoundingClientRect();
  const btnRect = anchor.getBoundingClientRect();
  const POP_WIDTH = 228;
  let x = popRect.right + 8;
  if (x + POP_WIDTH > window.innerWidth - 8) x = Math.max(8, popRect.left - POP_WIDTH - 8);
  const y = btnRect.top - 10;
  let changed = false;

  multiProps.pickerField = field;
  syncUI();

  openColorPicker({
    x,
    y,
    value: state.mixed ? "" : state.value || "",
    seed: state.mixed || !state.value ? defaultCustomColor(field) : undefined,
    presets: PRESETS,
    allowAlpha: true,
    allowGradient: GRADIENT_FIELDS.has(field),
    onChange: (color) => {
      changed = true;
      const live = ids.map((id) => findItem(id)).filter(Boolean);
      applyField(live, field, color || "", { save: false, refresh: true });
      if (multiProps) syncUI();
    },
    onDone: () => {
      if (changed) scheduleItemsSave();
    },
    onClose: (commit) => {
      if (!commit) {
        for (const entry of snapshot) {
          const item = findItem(entry.id);
          if (!item) continue;
          applyFieldOne(item, field, entry.value);
          if (entry.bordered !== undefined) item.bordered = entry.bordered;
        }
        updateSelection();
      } else if (changed) {
        scheduleItemsSave();
      }
      if (multiProps) {
        multiProps.pickerField = null;
        syncUI();
      }
    },
  });
}

/* 操作弹层里的其它控件（色卡 / 滑条 / 预设）时，把还开着的取色盘按确定收掉，避免视图停留在旧字段 */
function dismissFieldPicker() {
  if (document.querySelector(".color-pop")) closeColorPicker(true);
}

export function openMultiProps(ids, anchor = null) {
  closeMultiProps();
  const items = (ids || []).map((id) => findItem(id)).filter(Boolean);
  const fields = multiCommonFields(items);
  if (!items.length || !fields.length) return;
  const single = items.length === 1;
  const family = presetFamily(items);
  const mixedTypes = new Set(items.map((item) => item.type)).size > 1;

  const el = document.createElement("div");
  el.className = `canvas-multi-props${single ? " is-single" : ""}`;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", single ? "编辑面板样式" : "批量编辑样式");
  const sub = single ? esc(typeSummary(items)) : `${esc(typeSummary(items))}${mixedTypes ? " · 仅显示共同可编辑属性" : ""}`;
  const foot = single ? "修改立即应用到当前面板" : `修改立即应用到全部 ${items.length} 个选中面板`;
  el.innerHTML = `
    <div class="canvas-mp-head">
      <div class="canvas-mp-heading">
        <div class="canvas-mp-title">${single ? "面板样式" : "统一样式"}</div>
        <div class="canvas-mp-sub">${sub}</div>
      </div>
      <button type="button" class="canvas-mp-close" aria-label="关闭" title="关闭">×</button>
    </div>
    <div class="canvas-mp-body">${fields.map((field) => fieldRowHtml(field, items, family)).join("")}</div>
    <div class="canvas-mp-foot">${foot}</div>`;
  document.body.append(el);

  const activeItems = () => currentItems();
  const afterApply = () => syncUI();

  el.querySelector(".canvas-mp-close")?.addEventListener("click", () => closeMultiProps());

  for (const row of el.querySelectorAll(".canvas-mp-row[data-field]")) {
    const field = row.dataset.field;

    if (field === "preset") {
      const presetFamilyName = row.dataset.presetFamily;
      for (const btn of row.querySelectorAll("[data-preset-index]")) {
        btn.addEventListener("click", () => {
          dismissFieldPicker();
          const index = Number(btn.dataset.presetIndex);
          applyPreset(activeItems(), presetFamilyName, index);
          afterApply();
        });
      }
      continue;
    }

    if (field === "panelStyle") {
      for (const btn of row.querySelectorAll("[data-panel-style]")) {
        btn.addEventListener("click", () => {
          dismissFieldPicker();
          applyField(activeItems(), field, btn.dataset.panelStyle);
          afterApply();
        });
      }
      continue;
    }

    if (ROWS_COLOR.has(field)) {
      const swatches = paletteOf(field);
      for (const btn of row.querySelectorAll("[data-swatch-index]")) {
        btn.addEventListener("click", () => {
          dismissFieldPicker();
          const swatch = swatches[Number(btn.dataset.swatchIndex)];
          if (!swatch) return;
          applyField(activeItems(), field, swatch.value);
          afterApply();
        });
      }
      row.querySelector("[data-open-picker]")?.addEventListener("click", (event) => {
        openMultiColorPicker(field, event.currentTarget);
      });
      continue;
    }

    if (ROWS_RANGE.has(field)) {
      const slider = row.querySelector("[data-range]");
      slider?.addEventListener("input", () => {
        dismissFieldPicker();
        applyField(activeItems(), field, Number(slider.value));
        afterApply();
      });
      slider?.addEventListener("pointerdown", () => {
        /* 拖动滑条时不让画布把手势接走 */
        if (multiProps) multiProps.dragging = true;
      });
      slider?.addEventListener("pointerup", () => {
        if (multiProps) multiProps.dragging = false;
      });
      continue;
    }

    if (field === "fontStyle") {
      for (const btn of row.querySelectorAll("[data-toggle-prop]")) {
        btn.addEventListener("click", () => {
          dismissFieldPicker();
          const prop = btn.dataset.toggleProp;
          const items = activeItems();
          const allOn = items.every((item) => item[prop] === true);
          applyField(items, prop, !allOn);
          afterApply();
        });
      }
      continue;
    }

    if (ROWS_SEG.has(field)) {
      for (const btn of row.querySelectorAll("[data-seg-value]")) {
        btn.addEventListener("click", () => {
          dismissFieldPicker();
          const raw = btn.dataset.segValue;
          const value = field === "bend" || BOOL_FIELDS.has(field) ? raw === "true" : raw;
          applyField(activeItems(), field, value);
          afterApply();
        });
      }
    }
  }

  const onDocDown = (event) => {
    if (event.target?.closest?.(".color-pop")) return;
    const path = event.composedPath();
    if (path.includes(el)) return;
    const styleBtn = event.target?.closest?.('[data-selection-action="style"], [data-single-action="style"]');
    if (styleBtn) return;
    closeMultiProps();
  };
  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    /* 取色盘打开时先由它处理 Esc（取消并还原快照），别把外层弹层先关掉 */
    if (document.querySelector(".color-pop")) return;
    event.preventDefault();
    event.stopPropagation();
    closeMultiProps();
  };
  const onItemsRemoved = (event) => {
    const removed = event.detail?.ids;
    if (!removed || !multiProps) return;
    if (multiProps.ids.some((id) => removed.includes(id))) closeMultiProps();
  };
  const onResize = () => {
    if (multiProps) positionPopup(multiProps.el, multiProps.anchor);
  };

  multiProps = {
    el,
    ids: items.map((item) => item.id),
    anchor,
    onDocDown,
    onKeyDown,
    onItemsRemoved,
    onResize,
    dragging: false,
    pickerField: null,
  };
  /* 双击控件不要触发浏览器原生选中/搜索行为 */
  el.addEventListener("mousedown", (event) => {
    if (event.target?.closest?.("input[type='color'], input[type='range']")) return;
    event.preventDefault();
  });
  el.addEventListener("selectstart", (event) => {
    if (event.target?.closest?.("input[type='range'], input[type='color']")) return;
    event.preventDefault();
  });
  el.addEventListener("dblclick", (event) => event.preventDefault());

  document.addEventListener("pointerdown", onDocDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("inspace:items-removed", onItemsRemoved);
  window.addEventListener("resize", onResize);

  syncUI();
  positionPopup(el, anchor);
  updateStyleButton(true);
}

/* 单选浮条「样式」入口：只作用当前这一块，弹层与多选样式共用一套字段和交互 */
export function openSingleStyleProps(id, anchor = null) {
  openMultiProps([id], anchor);
}

export function toggleMultiProps(ids, anchor = null) {
  if (multiProps) {
    closeMultiProps();
    return false;
  }
  openMultiProps(ids, anchor);
  return isMultiPropsOpen();
}