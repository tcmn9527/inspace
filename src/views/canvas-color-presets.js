/* 画布「预置颜色」数据 + 明暗判定（纯工具模块，不碰 DOM / canvas.js）。
 *
 * 被两处使用：
 *   - canvas-color-panel.js：「画布颜色…」方案 B 色系分组色板 + 自定义纯色/渐变
 *   - canvas.js 的 applyCanvasBackground()：深色底 / 深色渐变时把点阵点换成浅色
 *
 * 色板与 demo（demo/canvas-color/colors.js）同一套：跟随主题（空串，另置）
 * + 暖纸 6 + 清透 6 + 暗夜 6 + 渐变 4。
 */

export const CANVAS_COLOR_GROUPS = [
  { id: "paper", name: "暖纸" },
  { id: "fresh", name: "清透" },
  { id: "dark", name: "暗夜" },
  { id: "grad", name: "渐变" },
];

/* dark: true 标记暗夜系与暮色渐变（点阵换浅点）；其余浅底用主题的深色点 */
export const CANVAS_COLOR_PRESETS = [
  { id: "paper-white", name: "纸白", value: "#fbfbf9", group: "paper" },
  { id: "paper-cream", name: "米白", value: "#f7f0e6", group: "paper" },
  { id: "paper-ivory", name: "象牙", value: "#f3ede2", group: "paper" },
  { id: "paper-sand", name: "暖沙", value: "#ece2cf", group: "paper" },
  { id: "paper-mist", name: "雾灰", value: "#eef0f2", group: "paper" },
  { id: "paper-snow", name: "雪白", value: "#ffffff", group: "paper" },

  { id: "fresh-blue", name: "雾蓝", value: "#e6f0f7", group: "fresh" },
  { id: "fresh-mint", name: "薄荷", value: "#e7f3ec", group: "fresh" },
  { id: "fresh-rose", name: "樱粉", value: "#f8ecf0", group: "fresh" },
  { id: "fresh-lilac", name: "淡紫", value: "#f0edf8", group: "fresh" },
  { id: "fresh-salt", name: "海盐", value: "#e5f1f0", group: "fresh" },
  { id: "fresh-butter", name: "奶黄", value: "#faf3e2", group: "fresh" },

  { id: "dark-night", name: "墨夜", value: "#14161a", group: "dark", dark: true },
  { id: "dark-navy", name: "深蓝", value: "#0f1a2b", group: "dark", dark: true },
  { id: "dark-graphite", name: "石墨", value: "#24272d", group: "dark", dark: true },
  { id: "dark-moss", name: "墨绿", value: "#0f201c", group: "dark", dark: true },
  { id: "dark-umber", name: "深棕", value: "#221a14", group: "dark", dark: true },
  { id: "dark-plum", name: "紫夜", value: "#1b1628", group: "dark", dark: true },

  {
    id: "grad-dawn",
    name: "晨雾",
    value: "linear-gradient(135deg, #eef4f9, #f6efe4)",
    group: "grad",
  },
  {
    id: "grad-lake",
    name: "湖光",
    value: "linear-gradient(150deg, #e7f3f5, #d9e7f3)",
    group: "grad",
  },
  {
    id: "grad-hills",
    name: "远山",
    value: "linear-gradient(160deg, #ddebe6, #e8e3d8)",
    group: "grad",
  },
  {
    id: "grad-dusk",
    name: "暮色",
    value: "linear-gradient(135deg, #1b2334, #2b1f3a)",
    group: "grad",
    dark: true,
  },
  {
    id: "grad-glow",
    name: "霞光",
    value: "linear-gradient(135deg, #f9e8dd, #f2e1ea)",
    group: "grad",
  },
  {
    id: "grad-pine",
    name: "松烟",
    value: "linear-gradient(150deg, #1a2624, #15212a)",
    group: "grad",
    dark: true,
  },
];

export function isGradientColor(value) {
  return /gradient\(/i.test(String(value || ""));
}

export function normalizeHex(hex) {
  let v = String(hex || "").trim().replace(/^#/, "");
  if (v.length === 3 || v.length === 4) v = v.slice(0, 3).replace(/./g, (c) => c + c);
  if (v.length === 8) v = v.slice(0, 6);
  return /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : null;
}

/* 值 → 预设（精确匹配；历史带 `0% / 100%` 色标写法的渐变也按角度与两端色认回；
   自定义色返回 null） */
export function findCanvasColorPreset(value) {
  const v = value || "";
  const exact = CANVAS_COLOR_PRESETS.find((p) => p.value === v);
  if (exact) return exact;
  const want = gradientSignature(v);
  if (!want) return null;
  return CANVAS_COLOR_PRESETS.find((p) => gradientSignature(p.value) === want) || null;
}

function gradientSignature(value) {
  const pg = parseGradientStops(value);
  return pg ? `${Math.round(pg.angle)}|${pg.from}|${pg.to}` : null;
}

/* 菜单行尾 / 预览文字：跟随主题 / 预设名 / 渐变 / 手动 */
export function canvasColorLabel(value) {
  if (!value) return "跟随主题";
  const p = findCanvasColorPreset(value);
  if (p) return p.name;
  return isGradientColor(value) ? "渐变" : "手动";
}

export function canvasColorHex(value) {
  if (!value || isGradientColor(value)) return "";
  return String(value).toUpperCase();
}

function hexLuminance(hex) {
  let v = String(hex || "").trim().replace(/^#/, "");
  if (v.length === 3) v = v.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}/i.test(v)) return 1;
  const r = parseInt(v.slice(0, 2), 16);
  const g = parseInt(v.slice(2, 4), 16);
  const b = parseInt(v.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/* 深色底判定：暗夜预设 / 自定义渐变的色标平均亮度 / 自定义纯色亮度 */
export function isDarkCanvasColor(value) {
  if (!value) return false;
  const p = findCanvasColorPreset(value);
  if (p) return Boolean(p.dark);
  if (isGradientColor(value)) {
    const stops = [...String(value).matchAll(/#[0-9a-f]{3,8}\b/gi)]
      .map((m) => normalizeHex(m[0]))
      .filter(Boolean);
    if (!stops.length) return false;
    return stops.reduce((sum, one) => sum + hexLuminance(one), 0) / stops.length < 0.48;
  }
  const hex = normalizeHex(value);
  return hex ? hexLuminance(hex) < 0.48 : false;
}

/* 从任意 linear-gradient 串里拆出角度和两端色（兼容预置的 `#hex 0%` 写法与自定义的 `#hex` 写法） */
export function parseGradientStops(raw) {
  const m = /linear-gradient\(\s*(-?\d+(?:\.\d+)?)deg\s*,\s*(#[0-9a-f]{3,8})[^,]*,\s*(#[0-9a-f]{3,8})/i.exec(
    String(raw || "").trim(),
  );
  return m ? { angle: Number(m[1]) || 0, from: m[2].toLowerCase(), to: m[3].toLowerCase() } : null;
}

/* 与 color-picker.js 的 buildGradient 同一格式：linear-gradient(135deg, #from, #to) */
export function buildGradientColor(angle, from, to) {
  return `linear-gradient(${Math.round(angle)}deg, ${from.toLowerCase()}, ${to.toLowerCase()})`;
}
