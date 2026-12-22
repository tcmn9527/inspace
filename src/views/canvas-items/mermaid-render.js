/* Mermaid 图表渲染：块上只存源码，这里负责把代码变成 SVG。
 *
 * 渲染是异步的（Mermaid 内部要 await），同一份源码 + 同一套配色只渲一次，
 * 结果按 "配色|源码" 缓存起来：改一次源码、切一次主题才算新的一份。
 * 语法错误不抛到外面，直接给一段错误说明——画布上留一块红字比整块消失强。
 *
 * 配色：Mermaid 自带的 default/dark 是灰扑扑的，深色界面上尤其闷。
 * 这里统一走 base 主题 + 自己喂 themeVariables：
 *   - follow：跟着应用主题的强调色走，和画布其他元素一个调子；
 *   - 其余几套是固定的彩色方案，深色/浅色界面下都能看清。
 */

const MERMAID_URL_TAG = "mermaid-vendor";

/* 可选配色：id → 名称。顺序就是右键菜单里的顺序，follow 放第一个。 */
export const CHART_STYLES = [
  ["follow", "跟随主题"],
  ["vivid", "鲜明"],
  ["soft", "柔和"],
  ["cool", "冷调"],
  ["warm", "暖调"],
  ["mono", "单色"],
  ["ocean", "海蓝"],
  ["forest", "森绿"],
  ["sunset", "日落"],
  ["berry", "莓紫"],
  ["slate", "石板"],
  ["candy", "糖果"],
  ["earth", "大地"],
  ["neon", "霓虹"],
  ["pastel", "粉彩"],
  ["nordic", "北欧"],
  ["autumn", "秋叶"],
  ["sakura", "樱花"],
  ["cyber", "赛博"],
  ["mint", "薄荷"],
];

export const DEFAULT_CHART_STYLE = "follow";

/* 菜单里那颗色点用每套方案的主色，和「海蓝 / 森绿 / 日落」这些名字一眼对得上；
   跟随主题就用当前强调色。文字色多为白/浅色，在浅色菜单上反而看不出方案。 */
export function chartStyleSwatchColor(id) {
  if (id === "follow") return "var(--accent)";
  return PRESETS[id]?.primary || PRESETS.vivid.primary;
}

let inited = false;
let initKey = "";
let seq = 0;
const cache = new Map();
const CACHE_LIMIT = 80;
/* Mermaid 的 initialize 是全局状态，两个 render 并发跑会互相把配色顶掉，
   渲出来张冠李戴（切配色时最明显）。所有渲染排成一队，一次只跑一个。 */
let queue = Promise.resolve();
function enqueue(task) {
  const next = queue.then(task, task);
  queue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function lib() {
  return window.mermaid || null;
}

function isDark() {
  return document.documentElement.dataset.themeIsDark === "1";
}

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/* 把任意 CSS 颜色（hsl/rgb/关键字）转成 [r,g,b]：借一个临时元素让浏览器自己算 */
let probeEl = null;
function toRgb(color) {
  if (!probeEl) {
    probeEl = document.createElement("span");
    probeEl.style.cssText = "position:absolute;left:-99999px;top:0;width:0;height:0;";
    document.body.append(probeEl);
  }
  probeEl.style.color = "";
  probeEl.style.color = color;
  const got = getComputedStyle(probeEl).color;
  const m = got.match(/-?\d+(?:\.\d+)?/g);
  if (!m || m.length < 3) return [128, 128, 128];
  return [Number(m[0]), Number(m[1]), Number(m[2])];
}

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

function mix(a, b, t) {
  return `#${hex2(a[0] + (b[0] - a[0]) * t)}${hex2(a[1] + (b[1] - a[1]) * t)}${hex2(a[2] + (b[2] - a[2]) * t)}`;
}

function rgba(rgb, alpha) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

/* 相对亮度（W3C）：按背景明暗返回黑或白字，保证导图节点在任何底色上都读得清。
   阈值用 0.45 而非 0.5——人眼对暗底更敏感，稍微偏亮也该用黑字。 */
function contrastText(rgb) {
  const lin = rgb.slice(0, 3).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const l = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return l > 0.45 ? "#1a1c1f" : "#ffffff";
}

function fontFamily() {
  return cssVar("--font-ui", '"Segoe UI Variable", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif');
}

function luminance(rgb) {
  const lin = rgb.slice(0, 3).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/* xychart（柱线图）不吃 themeVariables 里那套主色文字：标题/坐标轴/刻度默认全用
   primaryTextColor——固定配色里 primaryTextColor 常是白色，落在白底上直接看不见；
   柱/线颜色又是 Mermaid 自带的米色色板，不会跟着「配色」变。
   这里按当前方案 + 界面深浅单独喂 xyChart 的一组颜色。 */
function xyChartConfig(styleId) {
  const dark = isDark();
  const bg = toRgb(cssVar("--bg", dark ? "#1b1d21" : "#ffffff"));
  const fg = toRgb(cssVar("--fg", dark ? "#e8eaed" : "#1a1c1f"));
  const muted = toRgb(cssVar("--muted", dark ? "#9aa0a8" : "#5d636b"));
  const accent = toRgb(cssVar("--accent", dark ? "#7aa7ff" : "#2f6fe0"));
  const preset = styleId === "follow" ? null : PRESETS[styleId] || PRESETS.vivid;
  const rawPalette = preset
    ? [preset.primary, preset.secondary, preset.tertiary, ...preset.pie]
    : [
        mix(bg, accent, dark ? 0.78 : 0.9),
        mix(bg, accent, dark ? 0.52 : 0.68),
        mix(bg, accent, dark ? 0.92 : 1),
        mix(bg, accent, dark ? 0.36 : 0.48),
        mix(bg, fg, dark ? 0.5 : 0.4),
        mix(bg, accent, dark ? 0.66 : 0.78),
        mix(bg, accent, dark ? 0.24 : 0.34),
      ];
  const seen = new Set();
  const palette = [];
  for (const color of rawPalette) {
    if (!color) continue;
    const rgb = toRgb(color);
    const key = rgb.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    /* 浅色系（赛博的亮青、柔和/粉彩）在浅底上书/柱/线都发虚：和背景对比不够就压深一点 */
    palette.push(contrastRatio(rgb, bg) < 1.35 ? mix(rgb, fg, 0.32) : color);
    if (palette.length >= 8) break;
  }
  const fgHex = mix(fg, fg, 0);
  const mutedHex = mix(muted, muted, 0);
  return {
    backgroundColor: mix(bg, bg, 0),
    titleColor: fgHex,
    dataLabelColor: fgHex,
    legendTextColor: fgHex,
    xAxisTitleColor: fgHex,
    xAxisLabelColor: fgHex,
    xAxisTickColor: mutedHex,
    xAxisLineColor: mutedHex,
    yAxisTitleColor: fgHex,
    yAxisLabelColor: fgHex,
    yAxisTickColor: mutedHex,
    yAxisLineColor: mutedHex,
    plotColorPalette: palette.join(","),
  };
}
const PRESETS = {
  vivid: {
    primary: "#4C8DFF", primaryText: "#ffffff", primaryBorder: "#2F6FE0",
    secondary: "#FF9350", secondaryText: "#3A1B00",
    tertiary: "#34C77B", tertiaryText: "#04240F",
    line: "#8D99A8",
    pie: ["#4C8DFF", "#FF9350", "#34C77B", "#B37BFF", "#FF6B8A", "#F5C542", "#39C6D6", "#8D99A8"],
  },
  soft: {
    primary: "#D8E8FB", primaryText: "#23384D", primaryBorder: "#9FC4EA",
    secondary: "#FBE3C9", secondaryText: "#4A3116",
    tertiary: "#D5EFDF", tertiaryText: "#1B3C2A",
    line: "#A9B6C4",
    pie: ["#D8E8FB", "#FBE3C9", "#D5EFDF", "#E7DCFB", "#FBD9E2", "#F7EFC6", "#D3F0F3", "#E2E6EA"],
  },
  cool: {
    primary: "#7FD8E8", primaryText: "#03303A", primaryBorder: "#46B6CC",
    secondary: "#A9C7F5", secondaryText: "#132B4D",
    tertiary: "#B9EBD3", tertiaryText: "#0F3527",
    line: "#7FA3B5",
    pie: ["#7FD8E8", "#A9C7F5", "#B9EBD3", "#8FB8E8", "#9FE0D8", "#C3D9F7", "#6FC7D8", "#A8BECB"],
  },
  warm: {
    primary: "#FFB27A", primaryText: "#3D1D00", primaryBorder: "#E08B4E",
    secondary: "#FFD48A", secondaryText: "#3D2A00",
    tertiary: "#FF9E9E", tertiaryText: "#3D0F0F",
    line: "#C0997A",
    pie: ["#FFB27A", "#FFD48A", "#FF9E9E", "#F7C48B", "#F0A98C", "#FFE3A8", "#E8A87A", "#C9A88F"],
  },
  mono: {
    primary: "#E3E6EA", primaryText: "#22262B", primaryBorder: "#B4BAC2",
    secondary: "#D2D7DD", secondaryText: "#22262B",
    tertiary: "#C6CBD2", tertiaryText: "#22262B",
    line: "#9AA2AB",
    pie: ["#DDE1E6", "#C9CFD6", "#B6BDC5", "#A3ABB4", "#8F98A2", "#7C8691", "#69737E", "#565F69"],
  },
  ocean: {
    primary: "#2196F3", primaryText: "#ffffff", primaryBorder: "#1565C0",
    secondary: "#4DD0E1", secondaryText: "#00323A",
    tertiary: "#B3E5FC", tertiaryText: "#0B3954",
    line: "#6A93B0",
    pie: ["#2196F3", "#4DD0E1", "#0288D1", "#80DEEA", "#B3E5FC", "#1E88E5", "#4FC3F7", "#90A4AE"],
  },
  forest: {
    primary: "#43A047", primaryText: "#ffffff", primaryBorder: "#2E7D32",
    secondary: "#A5D6A7", secondaryText: "#12351A",
    tertiary: "#C8E6C9", tertiaryText: "#1B3D22",
    line: "#7E9B80",
    pie: ["#43A047", "#A5D6A7", "#2E7D32", "#81C784", "#C8E6C9", "#66BB6A", "#AED581", "#8D9E8F"],
  },
  sunset: {
    primary: "#FF7043", primaryText: "#ffffff", primaryBorder: "#E64A19",
    secondary: "#FFCA28", secondaryText: "#3A2A00",
    tertiary: "#BA68C8", tertiaryText: "#ffffff",
    line: "#B98A6E",
    pie: ["#FF7043", "#FFCA28", "#BA68C8", "#FF8A65", "#FFE082", "#9575CD", "#F4511E", "#C9A88F"],
  },
  berry: {
    primary: "#9C27B0", primaryText: "#ffffff", primaryBorder: "#6A1B9A",
    secondary: "#F48FB1", secondaryText: "#4A0E24",
    tertiary: "#CE93D8", tertiaryText: "#3B1442",
    line: "#9C7BA6",
    pie: ["#9C27B0", "#F48FB1", "#CE93D8", "#BA68C8", "#F06292", "#7B1FA2", "#E1BEE7", "#A48BA8"],
  },
  slate: {
    primary: "#607D8B", primaryText: "#ffffff", primaryBorder: "#455A64",
    secondary: "#B0BEC5", secondaryText: "#1E2A2F",
    tertiary: "#CFD8DC", tertiaryText: "#232E33",
    line: "#8698A2",
    pie: ["#607D8B", "#B0BEC5", "#455A64", "#90A4AE", "#CFD8DC", "#78909C", "#546E7A", "#9EACB4"],
  },
  candy: {
    primary: "#FF80AB", primaryText: "#4A0E24", primaryBorder: "#F06292",
    secondary: "#B39DDB", secondaryText: "#241447",
    tertiary: "#80DEEA", tertiaryText: "#003B42",
    line: "#B98CA8",
    pie: ["#FF80AB", "#B39DDB", "#80DEEA", "#FFAB91", "#F48FB1", "#9FA8DA", "#80CBC4", "#C0A7BC"],
  },
  earth: {
    primary: "#A1887F", primaryText: "#ffffff", primaryBorder: "#7B5E52",
    secondary: "#C5B09A", secondaryText: "#33251A",
    tertiary: "#D7C4A3", tertiaryText: "#33291A",
    line: "#A2907E",
    pie: ["#A1887F", "#C5B09A", "#8D6E63", "#D7C4A3", "#BCAAA4", "#6D4C41", "#EFEBE9", "#A99A8C"],
  },
  neon: {
    primary: "#00E5FF", primaryText: "#00252B", primaryBorder: "#00B8D4",
    secondary: "#FF4081", secondaryText: "#ffffff",
    tertiary: "#76FF03", tertiaryText: "#123300",
    line: "#4F7C86",
    pie: ["#00E5FF", "#FF4081", "#76FF03", "#FFEA00", "#651FFF", "#18FFFF", "#F50057", "#B2EBF2"],
  },
  pastel: {
    primary: "#F8BBD0", primaryText: "#4A1230", primaryBorder: "#EFA6BE",
    secondary: "#C5CAE9", secondaryText: "#22284A",
    tertiary: "#B2DFDB", tertiaryText: "#123B37",
    line: "#A9AFC0",
    pie: ["#F8BBD0", "#C5CAE9", "#B2DFDB", "#FFE0B2", "#D1C4E9", "#B3E5FC", "#DCEDC8", "#D7CCC8"],
  },
  nordic: {
    primary: "#78909C", primaryText: "#ffffff", primaryBorder: "#546E7A",
    secondary: "#B0BEC5", secondaryText: "#263238",
    tertiary: "#CFD8DC", tertiaryText: "#2B3438",
    line: "#8FA3AD",
    pie: ["#78909C", "#B0BEC5", "#546E7A", "#CFD8DC", "#90A4AE", "#607D8B", "#E0E6E9", "#9BB0B9"],
  },
  autumn: {
    primary: "#EF6C00", primaryText: "#ffffff", primaryBorder: "#C75B00",
    secondary: "#F9A825", secondaryText: "#3A2A00",
    tertiary: "#8D6E63", tertiaryText: "#ffffff",
    line: "#B08A6A",
    pie: ["#EF6C00", "#F9A825", "#8D6E63", "#F57C00", "#FFCA28", "#A1887F", "#E65100", "#C9A87F"],
  },
  sakura: {
    primary: "#F06292", primaryText: "#ffffff", primaryBorder: "#D14C7C",
    secondary: "#F8BBD0", secondaryText: "#4A1230",
    tertiary: "#CE93D8", tertiaryText: "#3B1442",
    line: "#C08CA4",
    pie: ["#F06292", "#F8BBD0", "#CE93D8", "#FFAB91", "#F48FB1", "#B39DDB", "#FFE0B2", "#D8A8BE"],
  },
  cyber: {
    primary: "#7C4DFF", primaryText: "#ffffff", primaryBorder: "#5E35D6",
    secondary: "#18FFFF", secondaryText: "#003A3F",
    tertiary: "#FF4081", tertiaryText: "#ffffff",
    line: "#7A6FBF",
    pie: ["#7C4DFF", "#18FFFF", "#FF4081", "#B388FF", "#69F0AE", "#FFEA00", "#448AFF", "#9E8FD6"],
  },
  mint: {
    primary: "#26A69A", primaryText: "#ffffff", primaryBorder: "#00796B",
    secondary: "#80CBC4", secondaryText: "#0C302C",
    tertiary: "#B2DFDB", tertiaryText: "#123B37",
    line: "#6E9E98",
    pie: ["#26A69A", "#80CBC4", "#00796B", "#B2DFDB", "#4DB6AC", "#A7D8C9", "#E0F2F1", "#8FB3AE"],
  },
};

/* 把某套方案算成 Mermaid 的 themeVariables */
function buildVariables(styleId) {
  const dark = isDark();
  const bg = toRgb(cssVar("--bg", dark ? "#1b1d21" : "#ffffff"));
  const fg = toRgb(cssVar("--fg", dark ? "#e8eaed" : "#1a1c1f"));
  const accent = toRgb(cssVar("--accent", dark ? "#7aa7ff" : "#2f6fe0"));

  /* 界面用的那几个灰阶：分组底、标签底、网格线都从它派生，跟画布融在一起 */
  const base = {
    background: mix(bg, bg, 0),
    textColor: mix(fg, fg, 0),
    lineColor: "",
    mainBkg: "",
    nodeBorder: "",
    clusterBkg: "",
    clusterBorder: "",
    edgeLabelBackground: mix(bg, bg, 0),
    titleColor: mix(fg, fg, 0),
    /* 饼图标题和图例画在画布底色上，不是压在色块里。Mermaid 默认用 mainContrastColor
       按主色明度自动挑黑/白，深色主色方案就挑成白字，落在浅底上完全看不见。
       钉成正文色，深浅主题下都读得清。 */
    pieTitleTextColor: mix(fg, fg, 0),
    pieLegendTextColor: mix(fg, fg, 0),
    fontFamily: fontFamily(),
    fontSize: "14px",
    /* 柱线图专用的文字/坐标轴/色板配置（Mermaid 从 themeVariables.xyChart 读取） */
    xyChart: xyChartConfig(styleId),
  };

  if (styleId === "follow") {
    const fill = mix(bg, accent, dark ? 0.3 : 0.16);
    const fill2 = mix(bg, accent, dark ? 0.18 : 0.1);
    const fill3 = mix(bg, fg, dark ? 0.08 : 0.05);
    const border = mix(bg, accent, dark ? 0.6 : 0.45);
    return {
      ...base,
      primaryColor: fill,
      primaryTextColor: mix(fg, fg, 0),
      primaryBorderColor: border,
      secondaryColor: fill2,
      secondaryTextColor: mix(fg, fg, 0),
      secondaryBorderColor: mix(bg, accent, dark ? 0.42 : 0.3),
      tertiaryColor: fill3,
      tertiaryTextColor: mix(fg, fg, 0),
      tertiaryBorderColor: mix(bg, fg, dark ? 0.22 : 0.16),
      lineColor: mix(fg, accent, 0.45),
      /* 箭头用强调色，比中性线色更有指向性：默认 arrowheadColor 走背景反色，
         会算出灰扑扑的一块，夹在彩色节点之间像糊掉的三角。 */
      arrowheadColor: accent,
      mainBkg: fill,
      nodeBorder: border,
      clusterBkg: mix(bg, accent, dark ? 0.1 : 0.05),
      clusterBorder: mix(bg, accent, dark ? 0.3 : 0.2),
      ...chartFurniture(dark, bg, fg, accent, null),
    };
  }

  const preset = PRESETS[styleId] || PRESETS.vivid;
  const pieVars = {};
  preset.pie.forEach((color, i) => {
    pieVars[`pie${i + 1}`] = color;
  });
  return {
    ...base,
    primaryColor: preset.primary,
    primaryTextColor: preset.primaryText,
    primaryBorderColor: preset.primaryBorder,
    secondaryColor: preset.secondary,
    secondaryTextColor: preset.secondaryText,
    secondaryBorderColor: preset.primaryBorder,
    tertiaryColor: preset.tertiary,
    tertiaryTextColor: preset.tertiaryText,
    tertiaryBorderColor: preset.primaryBorder,
    lineColor: preset.line,
    arrowheadColor: preset.primary,
    mainBkg: preset.primary,
    nodeBorder: preset.primaryBorder,
    clusterBkg: dark ? rgba(toRgb(preset.primary), 0.14) : rgba(toRgb(preset.primary), 0.22),
    clusterBorder: preset.primaryBorder,
    /* 时序图里那块浅色的"备注"，不设的话在深色界面上会是一块刺眼的白 */
    noteBkgColor: dark ? mix(bg, toRgb(preset.primary), 0.16) : preset.secondary,
    noteTextColor: dark ? mix(fg, fg, 0) : preset.secondaryText,
    noteBorderColor: preset.primaryBorder,
    ...pieVars,
    ...chartFurniture(dark, bg, fg, toRgb(preset.primary), preset),
  };
}

/* 多层级图表（思维导图 / 旅程图 / 类图等）共用的层级色带。
   固定配色：主/副/三级色打头，后面接该方案的 pie 色带，凑够 8 色；
   跟随主题：由强调色和正文色派生一组从深到浅的层次色。 */
function scaleFills(dark, bg, fg, tint, preset) {
  if (preset) {
    return [preset.primary, preset.secondary, preset.tertiary,
      ...(preset.pie || [])].filter(Boolean).slice(0, 8);
  }
  return [
    mix(bg, tint, dark ? 0.52 : 0.42),
    mix(bg, tint, dark ? 0.42 : 0.32),
    mix(bg, fg, dark ? 0.3 : 0.24),
    mix(bg, tint, dark ? 0.62 : 0.5),
    mix(bg, tint, dark ? 0.34 : 0.26),
    mix(bg, fg, dark ? 0.22 : 0.18),
    mix(bg, tint, dark ? 0.7 : 0.58),
    mix(bg, fg, dark ? 0.38 : 0.32),
  ];
}

/* 思维导图 8 层节点的背景 + 文字色：文字按各自背景对比度取黑或白，不再出现深底深字。 */
function mindmapScales(dark, bg, fg, tint, preset) {
  const fills = scaleFills(dark, bg, fg, tint, preset);
  const out = {};
  /* Mermaid 导图最多到第 12 层（THEME_COLOR_LIMIT），超出的层级也会引用 cScaleN，
     所以整套铺到 12，循环取色，别让深层节点退回默认的深底深字。 */
  for (let i = 0; i <= 12; i += 1) {
    const fill = fills[i % fills.length] || fills[0];
    out[`cScale${i}`] = fill;
    out[`cScaleLabel${i}`] = contrastText(toRgb(fill));
    /* 根节点和 gitGraph 用 gitN / gitBranchLabelN，跟导图主体对齐成一套 */
    if (i < 8) {
      out[`git${i}`] = fill;
      out[`gitBranchLabel${i}`] = contrastText(toRgb(fill));
    }
  }
  return out;
}

/* 甘特图、时序图、类图这些各自有一组变量，不填就会用 Mermaid 默认的橙红配色 */
function chartFurniture(dark, bg, fg, tint, preset) {
  const line = mix(bg, fg, dark ? 0.28 : 0.24);
  const soft = preset
    ? dark
      ? mix(bg, toRgb(preset.primary), 0.22)
      : rgba(toRgb(preset.primary), 0.3)
    : mix(bg, tint, dark ? 0.24 : 0.14);
  const softAlt = preset
    ? dark
      ? mix(bg, toRgb(preset.secondary || preset.primary), 0.18)
      : rgba(toRgb(preset.secondary || preset.primary), 0.24)
    : mix(bg, tint, dark ? 0.16 : 0.09);
  const accent = preset ? toRgb(preset.primaryBorder || preset.primary) : tint;
  return {
    /* 甘特图 */
    sectionBkgColor: soft,
    altSectionBkgColor: softAlt,
    sectionBkgColor2: softAlt,
    taskBkgColor: preset ? preset.primary : mix(bg, tint, dark ? 0.42 : 0.34),
    taskTextColor: preset ? preset.primaryText : mix(fg, fg, 0),
    taskTextDarkColor: preset ? preset.primaryText : mix(fg, fg, 0),
    taskTextOutsideColor: mix(fg, fg, 0),
    taskBorderColor: preset ? preset.primaryBorder : mix(bg, tint, 0.55),
    activeTaskBkgColor: preset ? preset.secondary : mix(bg, tint, dark ? 0.55 : 0.48),
    activeTaskBorderColor: preset ? preset.primaryBorder : mix(bg, tint, 0.7),
    doneTaskBkgColor: mix(bg, fg, dark ? 0.16 : 0.14),
    doneTaskBorderColor: line,
    critBkgColor: "#e2564a",
    critBorderColor: "#c8433a",
    gridColor: line,
    todayLineColor: accent,
    /* 时序图 */
    actorBkg: preset ? preset.primary : mix(bg, tint, dark ? 0.3 : 0.16),
    actorBorder: preset ? preset.primaryBorder : mix(bg, tint, 0.55),
    actorTextColor: preset ? preset.primaryText : mix(fg, fg, 0),
    actorLineColor: line,
    signalColor: mix(fg, fg, 0),
    signalTextColor: mix(fg, fg, 0),
    labelBoxBkgColor: preset ? preset.secondary : mix(bg, tint, dark ? 0.24 : 0.12),
    labelBoxBorderColor: preset ? preset.primaryBorder : mix(bg, tint, 0.4),
    labelTextColor: preset ? preset.secondaryText : mix(fg, fg, 0),
    loopTextColor: mix(fg, fg, 0),
    activationBorderColor: preset ? preset.primaryBorder : mix(bg, tint, 0.5),
    activationBkgColor: preset ? preset.primary : mix(bg, tint, dark ? 0.26 : 0.14),
    sequenceNumberColor: dark ? "#111" : "#fff",
    /* 类图 / 状态图 / ER。类节点底是 fillType0（饱和色），字色要按它取对比，
       不能一律正文色——深紫底上黑字会糊成一团。 */
    classText: contrastText(toRgb(preset ? preset.primary : mix(bg, tint, dark ? 0.3 : 0.16))),
    fillType0: preset ? preset.primary : mix(bg, tint, dark ? 0.3 : 0.16),
    fillType1: preset ? preset.secondary : mix(bg, tint, dark ? 0.22 : 0.1),
    fillType2: preset ? preset.tertiary : mix(bg, fg, dark ? 0.1 : 0.06),
    /* 象限图 */
    quadrant1Fill: soft,
    quadrant2Fill: softAlt,
    quadrant3Fill: mix(bg, fg, dark ? 0.06 : 0.04),
    quadrant4Fill: preset ? rgba(toRgb(preset.tertiary), dark ? 0.16 : 0.22) : mix(bg, tint, 0.08),
    quadrant1Text: mix(fg, fg, 0),
    quadrant2Text: mix(fg, fg, 0),
    quadrant3Text: mix(fg, fg, 0),
    quadrant4Text: mix(fg, fg, 0),
    quadrantPointFill: preset ? preset.primaryBorder : mix(bg, tint, 0.6),
    quadrantPointTextFill: mix(fg, fg, 0),
    quadrantXAxisTextFill: mix(fg, fg, 0),
    quadrantYAxisTextFill: mix(fg, fg, 0),
    quadrantInternalBorderStrokeFill: line,
    quadrantExternalBorderStrokeFill: line,
    quadrantTitleFill: mix(fg, fg, 0),
    /* 思维导图 / 时间线。
       Mermaid 导图节点背景走 cScaleN、文字走 cScaleLabelN（不是 gitBranchLabelN，
       那套只给 gitGraph 用）。默认 cScaleLabelN 全等于一个固定色，深底上就糊成一片。
       这里给 8 层各配背景 + 按该背景明暗算出的黑/白字，逐层都看得清。 */
    ...mindmapScales(dark, bg, fg, tint, preset),
    /* 其他零碎 */
    errorBkgColor: "#e2564a",
    errorTextColor: "#ffffff",
  };
}

/* 图表内部那几处容易被 Mermaid 自动挑错颜色的文字：
   分区标题、任务条上的字、时间轴刻度、图标题。
   统一按「当前配色 + 界面深浅」写死，保证在任何底色上都读得出来。 */
function buildThemeCss(styleId) {
  const dark = isDark();
  const preset = PRESETS[styleId] || null;
  const bg = mix(toRgb(cssVar("--bg", dark ? "#1b1d21" : "#ffffff")), [0, 0, 0], 0);
  const fg = mix(toRgb(cssVar("--fg", dark ? "#e8eaed" : "#1a1c1f")), [0, 0, 0], 0);
  const muted = mix(toRgb(cssVar("--muted", dark ? "#9aa0a8" : "#5d636b")), [0, 0, 0], 0);
  /* 任务条上的字：条是深色就用白字，浅色条就用深字 */
  const onTask = preset ? preset.primaryText : fg;
  /* 箭头/连线的强调色：跟节点主色一致，别用中性灰 */
  const connector = preset ? preset.primary : mix(bg, toRgb(cssVar("--accent", "")), isDark() ? 0.55 : 0.62);
  return `
    .taskText, .taskTextOutsideRight, .taskTextOutsideLeft,
    .taskTextClickable { fill: ${onTask} !important; }
    .sectionTitle { fill: ${fg} !important; }
    .grid .tick text { fill: ${muted} !important; }
    .titleText, .titleText tspan { fill: ${fg} !important; }
    /* 饼图标题和图例落在画布底色上：Mermaid 默认按主色自动挑白字，浅底上全糊掉，
       这里再钉一道，themeVariables 万一没被采用也压得住。 */
    .pieTitleText, .pieTitleText tspan,
    .legend text, .legend tspan, .legendLabel { fill: ${fg} !important; }
    /* 连线标签：底色和文字都钉死，避免配色方案的浅底/白字组合看不清 */
    .edgeLabel, .edgeLabel .label, .edgeLabel .label rect {
      background-color: ${bg} !important;
      fill: ${bg} !important;
    }
    .edgeLabel .label span, .edgeLabel .label text, .edgeLabel tspan {
      color: ${fg} !important;
      fill: ${fg} !important;
    }
    .done0, .done1, .done2, .done3 { stroke: ${muted} !important; }
    /* 连线箭头：Mermaid 给 marker 填的是背景反色算出的灰紫，夹在彩色节点间像糊掉的三角。
       跟节点主色统一，箭头和连线连成一体，指向更清楚。 */
    .marker { fill: ${connector} !important; stroke: ${connector} !important; }
    .flowchart-link, .edgePath .path { stroke: ${connector} !important; }
    /* 旅程图：Mermaid 把分区/环节文字色写死成一种深色，压在深色块上会糊。
       section-type/task-type 是 journey 专属 class（甘特图不用这两个），
       这里把各层底色钉成饱和深色带、文字统一白字，深浅主题下都清晰。 */
    ${journeyCss(preset, dark)}
    ${gitGraphCss(preset, dark)}
  `;
}

/* Git 图的分支名与提交号标签：底色是 git/secondary 系的饱和色，
   Mermaid 默认给深字，压在紫/青块上偏暗。压深底色 + 白字，逐层都清楚。 */
function gitGraphCss(preset, dark) {
  const fills = scaleFills(dark,
    toRgb(cssVar("--bg", dark ? "#1b1d21" : "#ffffff")),
    toRgb(cssVar("--fg", dark ? "#e8eaed" : "#1a1c1f")),
    toRgb(cssVar("--accent", "")), preset);
  /* 分支名标签底是 gitN（饱和色），压深后配白字 */
  const branchRules = [];
  for (let i = 0; i < fills.length; i += 1) {
    const deep = mix(toRgb(fills[i]), [0, 0, 0], dark ? 0.16 : 0.28);
    branchRules.push(`.branchLabel${i} rect, .branchLabel${i} path { fill: ${deep} !important; }`);
  }
  const commitBg = mix(toRgb(fills[1]), [0, 0, 0], dark ? 0.16 : 0.3);
  return `${branchRules.join('\n')}
    .commit-label-bkg { fill: ${commitBg} !important; }
    .commit-label, .branchLabel, .branchLabel text, .branchLabel tspan {
      color: #ffffff !important; fill: #ffffff !important;
    }`;
}

/* 旅程图分区与环节的配色：用层级色带压深做底，白字压上去。
   只作用于 journey 的 section-type-N / task-type-N class，不影响其他图表。 */
function journeyCss(preset, dark) {
  const fills = scaleFills(dark,
    toRgb(cssVar("--bg", dark ? "#1b1d21" : "#ffffff")),
    toRgb(cssVar("--fg", dark ? "#e8eaed" : "#1a1c1f")),
    toRgb(cssVar("--accent", "")), preset);
  const rules = [];
  for (let i = 0; i < fills.length; i += 1) {
    const deep = mix(toRgb(fills[i]), [0, 0, 0], dark ? 0.18 : 0.32);
    rules.push(`.section-type-${i} rect, .section-type-${i} path,
      .task-type-${i} rect, .task-type-${i} path { fill: ${deep} !important; }`);
  }
  /* 文字用 text.task / text.journey-section 及 foreignObject 里对应的 div；
     这些都是 journey 专属 class，不会误伤其他图表。 */
  rules.push(`.journey-section text, .journey-section tspan,
    text.journey-section, text.task, text.task tspan,
    foreignObject:has(> div.task) .label { color: #ffffff !important; fill: #ffffff !important; }`);
  return rules.join("\n");
}

function ensureInit(styleId, width) {
  const m = lib();
  if (!m) return false;
  const key = `${styleId}|${width}|${isDark() ? "d" : "l"}|${cssVar("--accent", "")}|${cssVar("--bg", "")}|${cssVar("--fg", "")}`;
  /* 比对 key 只是省下重复 initialize；Mermaid 换了配色后不重新 initialize
     仍会用上一套变量渲，所以 key 变了必须重设 */
  if (inited && initKey === key) return true;
  m.initialize({
    startOnLoad: false,
    /* strict：源码里不许塞 <script>、on* 属性；图表块是用户自己写的，没必要放开更宽的权限 */
    securityLevel: "strict",
    theme: "base",
    themeVariables: buildVariables(styleId),
    /* 甘特图的分区标题、任务文字这些 Mermaid 内部会按对比度自己挑深/浅色，
       挑出来经常和我们的底色撞在一起看不清，索性用一段 CSS 强行按配色方案来 */
    themeCSS: buildThemeCss(styleId),
    fontFamily: fontFamily(),
    flowchart: { htmlLabels: true, curve: "basis", useMaxWidth: false, padding: 12 },
    sequence: { useMaxWidth: false, mirrorActors: false, bottomMarginAdj: 6 },
    /* 甘特图的时间轴按给定宽度铺开：给卡片实际宽度，字才不会被整体缩小 */
    gantt: { useMaxWidth: false, useWidth: width, barHeight: 22, barGap: 6, topPadding: 46 },
    er: { useMaxWidth: false },
    class: { useMaxWidth: false },
    state: { useMaxWidth: false },
    journey: { useMaxWidth: false },
    pie: { useMaxWidth: false, textPosition: 0.62 },
    mindmap: { useMaxWidth: false },
    timeline: { useMaxWidth: false },
    gitGraph: { useMaxWidth: false },
    quadrantChart: { useMaxWidth: false },
    /* 大图别让 Mermaid 自己算到天荒地老 */
    maxTextSize: 60000,
    maxEdges: 800,
  });
  inited = true;
  initKey = key;
  return true;
}

function trimCache() {
  while (cache.size > CACHE_LIMIT) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
}

/* 渲染成一段 SVG 字符串。失败时返回 { error }，调用方把错误原样写进卡片。
   width 是这次渲染用的参考宽度（卡片有多宽就按多宽排）。 */
export async function renderMermaid(source, styleId = DEFAULT_CHART_STYLE, width = 960) {
  const text = String(source || "").trim();
  const style = CHART_STYLES.some(([id]) => id === styleId) ? styleId : DEFAULT_CHART_STYLE;
  const ref = Math.max(320, Math.round((Number(width) || 960) / 40) * 40);
  if (!text) return { error: "还没有图表代码，双击这块开始写" };
  if (!ensureInit(style, ref)) return { error: "Mermaid 还没加载好，稍等一下再试" };
  const key = `${style}|${ref}|${initKey}|${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const id = `mermaid-block-${(seq += 1)}`;
  return enqueue(async () => {
    /* 排队期间配色/主题/宽度可能又变了：进队后再对齐一次全局配置 */
    if (!ensureInit(style, ref)) return { error: "Mermaid 还没加载好，稍等一下再试" };
    const cached = cache.get(key);
    if (cached) return cached;
    /* 给一张固定宽度的"桌子"再渲：不指定的话 Mermaid 按 0 宽去排，
       甘特图这种按宽度算时间轴的图会被挤成一条，字全糊在一起 */
    const holder = document.createElement("div");
    holder.style.cssText = `position:absolute;left:-100000px;top:0;width:${ref}px;height:0;overflow:hidden;`;
    document.body.append(holder);
    try {
      const { svg } = await lib().render(id, text, holder);
      const out = { svg };
      cache.set(key, out);
      trimCache();
      return out;
    } catch (error) {
      /* 渲染失败时 Mermaid 可能留下一个空壳节点，清掉免得叠在画布上 */
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
      return { error: cleanMessage(error) };
    } finally {
      holder.remove();
    }
  });
}

function cleanMessage(error) {
  const raw = typeof error === "string" ? error : error?.message || String(error);
  /* Mermaid 的报错前半段是"解析图定义时出错"之类，后面跟着一大段定位信息，
     卡片上只留前面最有用的两行 */
  const lines = raw.split("\n").map((s) => s.trim()).filter(Boolean);
  return lines.slice(0, 3).join("\n") || "图表代码有语法错误";
}

/* 主题一换，深浅配色就变了：把缓存清掉，让画布上的图表重画一遍 */
export function resetMermaidTheme() {
  cache.clear();
  inited = false;
}

export function mermaidReady() {
  return Boolean(lib());
}

/* Mermaid 是随页面一起加载的本地脚本（vendor 下），不用联网 */
export function mermaidScriptTag() {
  return MERMAID_URL_TAG;
}
