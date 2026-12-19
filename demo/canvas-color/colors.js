/* 画布预置颜色 demo 共用：色板数据 + 明暗判定 + 一个小型 HSV 取色器。
 * 4 套方案共用同一份色板与自定义取色器，方便横向比较布局差异。
 */

export const THEME_BG = "#e6f1f4";

export const PRESETS = [
  { id: "theme", name: "跟随主题", value: "", group: "base", theme: true },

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

  { id: "grad-dawn", name: "晨雾", value: "linear-gradient(135deg, #eef4f9 0%, #f6efe4 100%)", group: "grad" },
  { id: "grad-lake", name: "湖光", value: "linear-gradient(150deg, #e7f3f5 0%, #d9e7f3 100%)", group: "grad" },
  { id: "grad-hills", name: "远山", value: "linear-gradient(160deg, #ddebe6 0%, #e8e3d8 100%)", group: "grad" },
  { id: "grad-dusk", name: "暮色", value: "linear-gradient(135deg, #1b2334 0%, #2b1f3a 100%)", group: "grad", dark: true },
];

export const GROUP_NAMES = { paper: "暖纸", fresh: "清透", dark: "暗夜", grad: "渐变" };
export const GROUP_ORDER = ["paper", "fresh", "dark", "grad"];

export function isGradient(value) {
  return /gradient\(/i.test(String(value || ""));
}

/* 值 → 预设（"" 命中「跟随主题」；找不到返回 null） */
export function findPreset(value) {
  const v = value || "";
  return PRESETS.find((p) => p.value === v) || null;
}

/* 菜单行尾 / 标题处用的短名：跟随主题 / 预设名 / 渐变 / 手动 */
export function labelFor(value) {
  if (!value) return "跟随主题";
  const p = findPreset(value);
  if (p) return p.name;
  return isGradient(value) ? "渐变" : "手动";
}

/* 自定义色展示用的 hex（大写 #RRGGBB；渐变或空返回 ""） */
export function hexOf(value) {
  if (!value || isGradient(value)) return "";
  return String(value).toUpperCase();
}

export function normalizeHex(hex) {
  let v = String(hex || "").trim().replace(/^#/, "");
  if (v.length === 3 || v.length === 4) v = v.slice(0, 3).replace(/./g, (c) => c + c);
  if (v.length === 8) v = v.slice(0, 6);
  return /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : null;
}

export function hexToRgb(hex) {
  const v = normalizeHex(hex);
  if (!v) return null;
  return { r: parseInt(v.slice(1, 3), 16), g: parseInt(v.slice(3, 5), 16), b: parseInt(v.slice(5, 7), 16) };
}

function rgbToHsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (mx === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h: ((h % 360) + 360) % 360, s: mx ? d / mx : 0, v: mx };
}

function hsvToHex(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (n) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

/* 底色深浅：决定点阵颜色（浅底深点 / 深底浅点）。预设按自带 dark 标记，自定义按亮度算。 */
export function luminance(hex) {
  const c = hexToRgb(hex);
  if (!c) return 1;
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
}

export function isDarkValue(value) {
  if (!value) return false;
  const p = findPreset(value);
  if (p) return Boolean(p.dark);
  if (isGradient(value)) {
    const stops = [...String(value).matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => normalizeHex(m[0])).filter(Boolean);
    if (!stops.length) return false;
    return stops.reduce((sum, one) => sum + luminance(one), 0) / stops.length < 0.48;
  }
  const hex = normalizeHex(value);
  return hex ? luminance(hex) < 0.48 : false;
}

/* 把底色应用到画布舞台：背景 + 点阵明暗（对应真实应用里 --canvas-bg / 点阵换色） */
export function applyStage(value) {
  const root = document.documentElement;
  const dark = isDarkValue(value);
  root.style.setProperty("--canvas-bg", value || THEME_BG);
  root.style.setProperty("--dot", dark ? "rgba(255,255,255,.22)" : "rgba(18,48,58,.24)");
  root.dataset.tone = dark ? "dark" : "light";
  return { dark };
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function checkIcon(size = 10) {
  return (
    `<svg viewBox="0 0 12 12" width="${size}" height="${size}" aria-hidden="true">` +
    `<path d="M2.2 6.3 4.8 8.9 9.8 3.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  );
}

export function themeIcon(size = 14) {
  return (
    `<svg viewBox="0 0 20 20" width="${size}" height="${size}" aria-hidden="true">` +
    `<path d="M10 3.2a6.8 6.8 0 1 0 0 13.6z" fill="currentColor"/>` +
    `<path d="M10 3.2a6.8 6.8 0 0 1 0 13.6" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>`
  );
}

export function paletteIcon(size = 15) {
  return (
    `<svg viewBox="0 0 20 20" width="${size}" height="${size}" aria-hidden="true">` +
    `<path d="M10 2.6c-4.1 0-7.4 3.2-7.4 7.3S5.9 17.4 10 17.4c1.1 0 1.8-.7 1.8-1.6 0-.5-.2-.9-.5-1.3-.3-.3-.5-.7-.5-1.1 0-.9.7-1.6 1.6-1.6h1.9c1.7 0 3.1-1.3 3.1-3 0-3.6-3.2-6.2-7.4-6.2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<circle cx="6.6" cy="7.6" r="1.05" fill="currentColor"/><circle cx="10" cy="5.7" r="1.05" fill="currentColor"/><circle cx="13.4" cy="7.6" r="1.05" fill="currentColor"/></svg>`
  );
}

/* ---------- 迷你 HSV 取色器（纯色，SV 方块 + 色相条 + hex 输入） ---------- */

export function createMiniPicker({ value = "#fbfbf9", onChange } = {}) {
  const el = document.createElement("div");
  el.className = "mp";
  el.innerHTML = `
    <div class="mp-sv" aria-label="饱和度与明度"><span class="mp-cursor"></span></div>
    <div class="mp-hue" aria-label="色相"><span class="mp-hue-cur"></span></div>
    <div class="mp-row">
      <span class="mp-prev"></span>
      <input class="mp-hex" type="text" maxlength="7" spellcheck="false" aria-label="十六进制颜色" />
    </div>`;
  const sv = el.querySelector(".mp-sv");
  const cursor = el.querySelector(".mp-cursor");
  const hue = el.querySelector(".mp-hue");
  const hueCur = el.querySelector(".mp-hue-cur");
  const prev = el.querySelector(".mp-prev");
  const hexInput = el.querySelector(".mp-hex");

  let h = 200;
  let s = 0.08;
  let v = 0.92;

  const fromHex = (hex) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return false;
    const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    h = hsv.h;
    s = hsv.s;
    v = hsv.v;
    return true;
  };

  const paint = (fire = true) => {
    const hex = hsvToHex(h, s, v);
    sv.style.background = `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, hsl(${h} 100% 50%))`;
    cursor.style.left = `${s * 100}%`;
    cursor.style.top = `${(1 - v) * 100}%`;
    hueCur.style.left = `${(h / 360) * 100}%`;
    prev.style.background = hex;
    if (document.activeElement !== hexInput) hexInput.value = hex.toUpperCase();
    if (fire) onChange?.(hex);
  };

  const drag = (box, onMove) => {
    const move = (e) => {
      const r = box.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      onMove(x, y);
    };
    box.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try {
        box.setPointerCapture(e.pointerId);
      } catch {
        /* 合成事件没有 pointerId，忽略 */
      }
      move(e);
    });
    box.addEventListener("pointermove", (e) => {
      if (box.hasPointerCapture?.(e.pointerId)) move(e);
    });
  };

  drag(sv, (x, y) => {
    s = x;
    v = 1 - y;
    paint();
  });
  drag(hue, (x) => {
    h = x * 360;
    paint();
  });

  hexInput.addEventListener("focus", () => hexInput.select());
  hexInput.addEventListener("input", () => {
    const hex = normalizeHex(hexInput.value);
    if (hex && hexInput.value.replace(/\s/g, "").length >= 6) {
      fromHex(hex);
      paint();
    }
  });
  hexInput.addEventListener("blur", () => {
    hexInput.value = hsvToHex(h, s, v).toUpperCase();
  });

  fromHex(value);
  paint(false);

  return {
    el,
    get value() {
      return hsvToHex(h, s, v);
    },
    set(next) {
      if (!fromHex(next)) return;
      paint(false);
    },
  };
}
