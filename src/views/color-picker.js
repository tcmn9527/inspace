/* 块上取色用的取色盘：SV 方块挑饱和度/明度、色相条挑色相、也能直接敲 #rrggbb。
 *
 * 用法：
 *   openColorPicker({ x, y, value, presets, onChange, onDone })
 *   - onChange(color) 拖动/点选时实时回调，调用方直接改卡片内联样式即可（不落库）
 *   - onDone(color)   面板关闭时回调一次，调用方在这里写库
 *   - Esc 视为取消：先把颜色还原成打开时的值，再关闭（不调用 onDone）
 *   - allowAlpha 打开后多一条透明度滑条，颜色以 #rrggbbaa 返回（只有画布用）
 *
 * 面板是挂在 body 下的独立浮层，不是 #ctx-menu 的子节点：点它内部既不会触发
 * 「点外部关菜单」，也不会被右键菜单重建时误伤。同一时刻只会存在一个面板。 */

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/* #rgb / #rrggbb / #rrggbbaa 都认；返回 { hex, alpha }（alpha 0-255），非法返回 null */
export function parseColor(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim().replace(/^#/, "");
  if (value.length === 3 || value.length === 4) {
    value = value
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)) return null;
  value = value.toLowerCase();
  return {
    hex: `#${value.slice(0, 6)}`,
    alpha: value.length === 8 ? parseInt(value.slice(6), 16) : 255,
  };
}

/* 只要 #rrggbb（旧调用方） */
export function parseHex(raw) {
  return parseColor(raw)?.hex ?? null;
}

/* ---------- 渐变值 ----------
   渐变以 CSS linear-gradient 字符串形式流转（和单色 hex 一样当字符串存）。
   两色占比模型（方案 B · 双色标轨道）：
     l = 纯起色段结束位置（0-100），r = 纯终色段起点（0-100），恒有 l <= r。
     0 → l 纯起色，l → r 过渡带，r → 100% 纯终色；l === r 即硬边占比。
   规范输出：linear-gradient(<deg>deg, <from> 0%, [<from> <l>%,] [<to> <r>%,] <to> 100%)
     l = 0 且 r = 100 时省掉中间两个色标（与旧的两色全渐变视觉完全一致）。
   旧数据 / 预置里的 linear-gradient(<deg>deg, #a, #b) 解析为 l = 0, r = 100。 */
const GRAD_PREFIX_RE = /^linear-gradient\(\s*(-?[\d.]+)deg\s*,\s*(.+)\)$/i;
const GRAD_STOP_RE = /^(#[0-9a-f]{3}(?:[0-9a-f]{3})?)(?:\s+([\d.]+)%)?$/i;

function normalizeGradHex(raw) {
  const v = raw.replace("#", "").toLowerCase();
  return `#${v.length === 3 ? v.split("").map((c) => c + c).join("") : v}`;
}

export function parseGradient(raw) {
  const m = typeof raw === "string" ? GRAD_PREFIX_RE.exec(raw.trim()) : null;
  if (!m) return null;
  const angle = Number(m[1]) || 0;
  const parts = m[2].split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  const stops = [];
  for (const part of parts) {
    const sm = GRAD_STOP_RE.exec(part);
    if (!sm) return null;
    const pos = sm[2] === undefined ? null : Number(sm[2]);
    if (pos !== null && !Number.isFinite(pos)) return null;
    stops.push({ color: normalizeGradHex(sm[1]), pos });
  }
  const from = stops[0].color;
  const to = stops[stops.length - 1].color;
  /* 旧式两色全渐变（不带百分比） */
  if (stops.length === 2 && stops[0].pos === null && stops[1].pos === null) {
    return { angle, from, to, l: 0, r: 100 };
  }
  /* 占比反推要求每档色标都带位置；历史预置里带 0% / 100% 的写法也走这条 */
  if (stops.some((s) => s.pos === null)) return null;
  if (from === to) {
    /* 全同色才算纯色渐变；首尾同色但中间夹别的颜色不是两色模型能表达的 */
    return stops.every((s) => s.color === from) ? { angle, from, to, l: 0, r: 100 } : null;
  }
  if (new Set(stops.map((s) => s.color)).size > 2) return null;
  /* 只认两色：起色在前、终色在后，不能回头 */
  let seenTo = false;
  for (const s of stops) {
    if (s.color === to) seenTo = true;
    else if (seenTo) return null;
  }
  const fromPos = stops.filter((s) => s.color === from).map((s) => s.pos);
  const toPos = stops.filter((s) => s.color === to).map((s) => s.pos);
  const asc = (arr) => arr.every((v, i) => i === 0 || v >= arr[i - 1]);
  if (!asc(fromPos) || !asc(toPos)) return null;
  const l = fromPos[fromPos.length - 1];
  const r = toPos[0];
  if (l > r) return null;
  return {
    angle,
    from,
    to,
    l: clamp(Math.round(l), 0, 100),
    r: clamp(Math.round(r), 0, 100),
  };
}

export function buildGradient(angle, from, to, l = 0, r = 100) {
  const A = String(from || "").toLowerCase();
  const B = String(to || "").toLowerCase();
  const lv = l == null ? 0 : Number(l);
  const rv = r == null ? 100 : Number(r);
  const a = clamp(Math.round(Number.isFinite(lv) ? lv : 0), 0, 100);
  const b = clamp(Math.round(Number.isFinite(rv) ? rv : 100), a, 100);
  const stops = [`${A} 0%`];
  if (a > 0) stops.push(`${A} ${a}%`);
  if (b < 100) stops.push(`${B} ${b}%`);
  stops.push(`${B} 100%`);
  return `linear-gradient(${Math.round(Number(angle) || 0)}deg, ${stops.join(", ")})`;
}

/* 给 SVG linearGradient 之类的非 CSS 渲染用：把占比换算成 [offset, color] 档位 */
export function gradientStops(grad) {
  const stops = [["0%", grad.from]];
  if (grad.l > 0) stops.push([`${grad.l}%`, grad.from]);
  if (grad.r < 100) stops.push([`${grad.r}%`, grad.to]);
  stops.push(["100%", grad.to]);
  return stops;
}

export const isGradient = (raw) => Boolean(parseGradient(raw));

/* 完全透明也保留色值（#rrggbb00），跟「无填充」的空字符串是两回事 */
function withAlpha(hex, alpha) {
  if (!hex) return "";
  const a = Math.round(clamp(alpha, 0, 255));
  return a >= 255 ? hex : `${hex}${a.toString(16).padStart(2, "0")}`;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex({ r, g, b }) {
  const part = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

function rgbToHsv({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

function hsvToRgb(h, s, v) {
  const c = v * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] =
    hp < 1 ? [c, x, 0]
    : hp < 2 ? [x, c, 0]
    : hp < 3 ? [0, c, x]
    : hp < 4 ? [0, x, c]
    : hp < 5 ? [x, 0, c]
    : [c, 0, x];
  const m = v - c;
  return { r: (r1 + m) * 255, g: (g1 + m) * 255, b: (b1 + m) * 255 };
}

let open = null; // 当前打开的面板状态

export function closeColorPicker(commit = true) {
  if (!open) return;
  const state = open;
  open = null;
  document.removeEventListener("pointerdown", state.onDocDown, true);
  document.removeEventListener("keydown", state.onKeyDown, true);
  state.panel.remove();
  if (commit) state.onDone?.(state.current);
  /* 无论确认还是取消都通知一声：调用方靠它收尾实时预览（取消时要还原） */
  state.onClose?.(commit);
}

/**
 * 建一块取色板，返回 { el, current, cancel }。
 * 只负责面板本身：不定位、不挂 document 监听，由调用方决定放在哪、什么时候落库。
 * @param {object} opts
 * @param {string} opts.value 打开时的颜色；空字符串表示当前就是透明
 * @param {string} [opts.seed] value 为空时取色盘初始停靠的颜色（只影响显示，不改值）
 * @param {string[]} [opts.presets] 预设色块（点一下即用）
 * @param {boolean} [opts.allowAlpha] 显示透明度滑条，结果带 alpha（画布用）
 * @param {(color: string) => void} [opts.onChange] 每次变化实时回调
 */
export function createColorPanel({
  value,
  seed,
  presets = [],
  allowAlpha = false,
  allowGradient = false,
  onChange,
} = {}) {
  const initialGrad = allowGradient ? parseGradient(value) : null;
  const initialColor = parseColor(value);
  const initial = allowGradient
    ? (initialGrad ? String(value).trim() : (initialColor?.hex ?? ""))
    : allowAlpha
      ? withAlpha(initialColor?.hex ?? "", initialColor?.alpha ?? 255)
      : initialColor?.hex ?? "";
  // 已有颜色时停靠在实际颜色上；seed 只用于「当前无颜色」的占位显示
  const startHex = initialGrad?.from || parseHex(value) || parseHex(seed) || "#000000";
  let baseHex = initialColor?.hex ?? "";
  let alpha = allowAlpha ? initialColor?.alpha ?? 255 : 255;
  let current = initial;
  /* 渐变状态：模式 + 两端色 + 角度 + 占比（l 纯起色结束位置 / r 纯终色起点，l <= r）。
     编辑端点时 SV/色相条操作的是 activeStop；渐变模式下由轨道上的两个色标手柄调占比。 */
  let mode = initialGrad ? "gradient" : "solid";
  let grad = initialGrad || { angle: 90, from: startHex, to: "#ffffff", l: 0, r: 100 };
  let activeStop = "from";
  let gradDrag = null; /* 正在拖的色标：{ which: "from" | "to" } */
  const hsv = rgbToHsv(hexToRgb(startHex));

  /* 把 HSV 状态载入成指定色值（切换色标时同步 SV 方块 / 色相条位置） */
  const loadHsv = (hex) => {
    const c = parseColor(hex);
    if (!c) return;
    const next = rgbToHsv(hexToRgb(c.hex));
    hsv.h = next.h;
    hsv.s = next.s;
    hsv.v = next.v;
  };
  /* 渐变模式下，取色盘（SV + 色相条 + 色值行）永远编辑当前 activeStop 色标 */
  const syncPickerToStop = () => {
    const hex = grad[activeStop] || grad.from || "#000000";
    baseHex = hex;
    loadHsv(hex);
  };

  const panel = document.createElement("div");
  panel.className = "color-pop";
  /* 面板自己拦下按下：调用方可能正处在一个「失焦就退出」的编辑态里，
     点色盘的空白处不该把它带退出。输入框 / 标签要留给自己拿焦点。 */
  panel.addEventListener("pointerdown", (e) => {
    if (e.target.closest("input, textarea, label")) return;
    e.preventDefault();
  });
  panel.innerHTML = `
    <div class="color-pop-modes" ${allowGradient ? "" : "hidden"}>
      <button type="button" class="color-pop-mode" data-mode="solid">纯色</button>
      <button type="button" class="color-pop-mode" data-mode="gradient">渐变</button>
    </div>
    <div class="color-pop-grad" hidden>
      <div class="color-pop-grad-track">
        <div class="color-pop-grad-preview"></div>
        <button type="button" class="color-pop-stop is-from" data-stop="from" aria-label="起色标：纯起色段结束位置">
          <span class="color-pop-stop-line" aria-hidden="true"></span>
          <span class="color-pop-stop-dot" aria-hidden="true"></span>
        </button>
        <button type="button" class="color-pop-stop is-to" data-stop="to" aria-label="终色标：纯终色段起点">
          <span class="color-pop-stop-line" aria-hidden="true"></span>
          <span class="color-pop-stop-dot" aria-hidden="true"></span>
        </button>
        <span class="color-pop-stop-tag is-from" aria-hidden="true"><i></i><b></b></span>
        <span class="color-pop-stop-tag is-to" aria-hidden="true"><i></i><b></b></span>
      </div>
      <div class="color-pop-grad-colors">
        <button type="button" class="color-pop-grad-color" data-color="from" title="编辑渐变起点颜色">
          <span class="color-pop-grad-sw" aria-hidden="true"></span>
          <span class="color-pop-grad-lab">起点</span>
          <code class="color-pop-grad-hx"></code>
        </button>
        <button type="button" class="color-pop-grad-color" data-color="to" title="编辑渐变终点颜色">
          <span class="color-pop-grad-sw" aria-hidden="true"></span>
          <span class="color-pop-grad-lab">终点</span>
          <code class="color-pop-grad-hx"></code>
        </button>
      </div>
      <div class="color-pop-grad-angle-row">
        <span class="color-pop-grad-angle-lab">角度</span>
        <input type="range" class="color-pop-grad-angle" min="0" max="360" step="1" aria-label="渐变角度" />
        <span class="color-pop-grad-angle-value"></span>
      </div>
      <p class="color-pop-grad-tip">正在调整 <b></b> 的颜色</p>
    </div>
    <div class="color-pop-sv" role="slider" aria-label="饱和度和明度" tabindex="0">
      <span class="color-pop-cursor"></span>
    </div>
    <div class="color-pop-hue" role="slider" aria-label="色相" tabindex="0">
      <span class="color-pop-hue-cursor"></span>
    </div>
    <div class="color-pop-alpha-row" hidden>
      <div class="color-pop-alpha" role="slider" aria-label="透明度" tabindex="0">
        <span class="color-pop-alpha-cursor"></span>
      </div>
      <span class="color-pop-alpha-value"></span>
    </div>
    <div class="color-pop-foot">
      <span class="color-pop-chip"></span>
      <input class="color-pop-hex" spellcheck="false" maxlength="200" aria-label="十六进制色值" />
    </div>
    <div class="color-pop-presets"></div>
  `;

  const modesEl = panel.querySelector(".color-pop-modes");
  const gradEl = panel.querySelector(".color-pop-grad");
  const gradTrack = panel.querySelector(".color-pop-grad-track");
  const gradPreview = panel.querySelector(".color-pop-grad-preview");
  const gradColorFrom = panel.querySelector('.color-pop-grad-color[data-color="from"]');
  const gradColorTo = panel.querySelector('.color-pop-grad-color[data-color="to"]');
  const gradHxEls = panel.querySelectorAll(".color-pop-grad-color .color-pop-grad-hx");
  const stopFrom = gradTrack.querySelector(".color-pop-stop.is-from");
  const stopTo = gradTrack.querySelector(".color-pop-stop.is-to");
  const stopTagFrom = gradTrack.querySelector(".color-pop-stop-tag.is-from");
  const stopTagTo = gradTrack.querySelector(".color-pop-stop-tag.is-to");
  const gradAngle = panel.querySelector(".color-pop-grad-angle");
  const gradAngleValue = panel.querySelector(".color-pop-grad-angle-value");
  const gradTipStop = panel.querySelector(".color-pop-grad-tip b");
  const sv = panel.querySelector(".color-pop-sv");
  const cursor = panel.querySelector(".color-pop-cursor");
  const hueBar = panel.querySelector(".color-pop-hue");
  const hueCursor = panel.querySelector(".color-pop-hue-cursor");
  const alphaRow = panel.querySelector(".color-pop-alpha-row");
  const alphaBar = panel.querySelector(".color-pop-alpha");
  const alphaCursor = panel.querySelector(".color-pop-alpha-cursor");
  const alphaValue = panel.querySelector(".color-pop-alpha-value");
  const chip = panel.querySelector(".color-pop-chip");
  const hexInput = panel.querySelector(".color-pop-hex");
  const presetRow = panel.querySelector(".color-pop-presets");

  const paint = () => {
    const isGrad = mode === "gradient";
    const shown = current || "transparent";
    const stopHex = isGrad ? (grad[activeStop] || "") : "";
    /* 渐变模式下给面板打标：保留 SV 方块 / 色相条 / 色值行，编辑当前选中的色标，
       只由 CSS 收起纯色预设。 */
    panel.classList.toggle("is-gradient", isGrad);
    /* 模式切换 + 渐变编辑区（只有 allowGradient 时才出现） */
    modesEl.hidden = !allowGradient;
    gradEl.hidden = !isGrad;
    if (allowGradient) {
      for (const b of modesEl.querySelectorAll(".color-pop-mode")) {
        b.classList.toggle("is-active", b.dataset.mode === mode);
      }
    }
    if (isGrad) {
      /* 轨道始终水平（90°）方便两个色标对位；真实角度只作用于输出串与块上效果 */
      gradPreview.style.background = buildGradient(90, grad.from, grad.to, grad.l, grad.r);
      gradColorFrom.style.setProperty("--c", grad.from);
      gradColorTo.style.setProperty("--c", grad.to);
      gradHxEls[0].textContent = grad.from.toUpperCase();
      gradHxEls[1].textContent = grad.to.toUpperCase();
      gradColorFrom.classList.toggle("is-active", activeStop === "from");
      gradColorTo.classList.toggle("is-active", activeStop === "to");
      stopFrom.style.left = `${grad.l}%`;
      stopTo.style.left = `${grad.r}%`;
      stopFrom.style.setProperty("--c", grad.from);
      stopTo.style.setProperty("--c", grad.to);
      stopTagFrom.style.setProperty("--pos", `${grad.l}%`);
      stopTagTo.style.setProperty("--pos", `${grad.r}%`);
      stopTagFrom.style.setProperty("--c", grad.from);
      stopTagTo.style.setProperty("--c", grad.to);
      stopTagFrom.querySelector("b").textContent = `${grad.l}%`;
      stopTagTo.querySelector("b").textContent = `${grad.r}%`;
      gradTrack.classList.toggle("is-merged", grad.l === grad.r && !gradDrag);
      gradAngle.value = String(grad.angle);
      gradAngleValue.textContent = `${Math.round(grad.angle)}°`;
      gradTipStop.textContent = activeStop === "from" ? "起点" : "终点";
    }
    sv.style.background =
      `linear-gradient(to top, #000, rgba(0, 0, 0, 0)), ` +
      `linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))`;
    cursor.style.left = `${hsv.s * 100}%`;
    cursor.style.top = `${(1 - hsv.v) * 100}%`;
    /* 渐变模式下方块游标 / 色块 / 色值行都显示当前色标的颜色 */
    cursor.style.background = isGrad ? (stopHex || "transparent") : shown;
    hueCursor.style.left = `${clamp(hsv.h / 360, 0, 1) * 100}%`;
    /* 颜色交给 --chip-color：棋盘格垫在下面，不透明色盖住格子，半透明才透出来 */
    chip.style.setProperty("--chip-color", isGrad ? (stopHex || "transparent") : shown);
    chip.classList.remove("is-gradient");
    alphaRow.hidden = !allowAlpha || isGrad;
    if (allowAlpha && !isGrad) {
      alphaBar.classList.toggle("is-disabled", !baseHex);
      alphaBar.style.backgroundImage =
        `linear-gradient(to right, transparent, ${baseHex || "transparent"}), ` +
        `repeating-conic-gradient(#e6e6e6 0% 25%, #ffffff 0% 50%)`;
      alphaCursor.style.left = `${(alpha / 255) * 100}%`;
      alphaValue.textContent = `${Math.round((alpha / 255) * 100)}%`;
    }
    if (document.activeElement !== hexInput) {
      hexInput.value = isGrad ? (stopHex || "") : current;
      hexInput.placeholder = isGrad ? "色值" : (current ? "" : "透明");
    }
  };

  const emit = () => {
    paint();
    onChange?.(current);
  };

  /* 统一出口：纯色模式输出 hex(/alpha)，渐变模式输出 linear-gradient 串 */
  const commitColor = () => {
    current = mode === "gradient"
      ? buildGradient(grad.angle, grad.from, grad.to, grad.l, grad.r)
      : withAlpha(baseHex, alpha);
    emit();
  };

  const setFromHsv = () => {
    baseHex = rgbToHex(hsvToRgb(hsv.h, hsv.s, hsv.v));
    if (mode === "gradient") grad[activeStop] = baseHex;
    commitColor();
  };

  const setFromHex = (hex, nextAlpha = alpha) => {
    const next = rgbToHsv(hexToRgb(hex));
    // 纯黑/纯白这类没有色相的颜色，保留用户刚选好的色相，免得色相条自己跳回红
    if (next.s > 0.001) hsv.h = next.h;
    hsv.s = next.s;
    hsv.v = next.v;
    baseHex = hex;
    if (mode === "gradient") grad[activeStop] = hex;
    if (allowAlpha) alpha = clamp(nextAlpha, 0, 255);
    commitColor();
  };

  const setFromAlpha = (nextAlpha) => {
    if (!baseHex) return;
    alpha = clamp(nextAlpha, 0, 255);
    commitColor();
  };

  /* SV 方块：按下即取色并捕获指针，拖动时连续跟手 */
  const trackSv = (e) => {
    const rect = sv.getBoundingClientRect();
    hsv.s = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    hsv.v = 1 - clamp((e.clientY - rect.top) / rect.height, 0, 1);
    setFromHsv();
  };
  sv.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    sv.setPointerCapture(e.pointerId);
    trackSv(e);
    const move = (ev) => trackSv(ev);
    const up = () => {
      sv.removeEventListener("pointermove", move);
      sv.removeEventListener("pointerup", up);
      sv.removeEventListener("pointercancel", up);
    };
    sv.addEventListener("pointermove", move);
    sv.addEventListener("pointerup", up);
    sv.addEventListener("pointercancel", up);
  });

  /* 色相条 */
  const trackHue = (e) => {
    const rect = hueBar.getBoundingClientRect();
    hsv.h = clamp((e.clientX - rect.left) / rect.width, 0, 1) * 359.9;
    setFromHsv();
  };
  hueBar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    hueBar.setPointerCapture(e.pointerId);
    trackHue(e);
    const move = (ev) => trackHue(ev);
    const up = () => {
      hueBar.removeEventListener("pointermove", move);
      hueBar.removeEventListener("pointerup", up);
      hueBar.removeEventListener("pointercancel", up);
    };
    hueBar.addEventListener("pointermove", move);
    hueBar.addEventListener("pointerup", up);
    hueBar.addEventListener("pointercancel", up);
  });

  /* 透明度条：左端全透明、右端当前色，底下垫棋盘格表示透出来的底 */
  const trackAlpha = (e) => {
    if (!baseHex) return;
    const rect = alphaBar.getBoundingClientRect();
    setFromAlpha(clamp((e.clientX - rect.left) / rect.width, 0, 1) * 255);
  };
  alphaBar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    alphaBar.setPointerCapture(e.pointerId);
    trackAlpha(e);
    const move = (ev) => trackAlpha(ev);
    const up = () => {
      alphaBar.removeEventListener("pointermove", move);
      alphaBar.removeEventListener("pointerup", up);
      alphaBar.removeEventListener("pointercancel", up);
    };
    alphaBar.addEventListener("pointermove", move);
    alphaBar.addEventListener("pointerup", up);
    alphaBar.addEventListener("pointercancel", up);
  });

  /* 直接敲色值：输入过程中合法就跟手，回车/失焦时把显示规整回合法色值。
     渐变模式下：敲 #rrggbb 改的是当前选中的色标；粘贴完整 linear-gradient(...) 仍可整串替换。 */
  const applyGradientText = (raw) => {
    const text = String(raw || "").trim();
    if (/^linear-gradient\(/i.test(text)) {
      const g = parseGradient(text);
      if (!g) return false;
      grad = g;
      syncPickerToStop();
      commitColor();
      return true;
    }
    const next = parseColor(text);
    if (!next) return false;
    setFromHex(next.hex);
    return true;
  };
  hexInput.addEventListener("input", () => {
    const raw = hexInput.value.trim();
    if (mode === "gradient") {
      if (/^linear-gradient\(/i.test(raw)) {
        const g = parseGradient(raw);
        if (g) {
          grad = g;
          syncPickerToStop();
          commitColor();
        }
        return;
      }
      const next = parseColor(raw);
      if (next) setFromHex(next.hex);
      return;
    }
    const next = parseColor(raw);
    if (next && withAlpha(next.hex, next.alpha) !== current) {
      setFromHex(next.hex, next.alpha);
    }
  });
  hexInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      hexInput.blur();
    }
  });
  hexInput.addEventListener("change", () => {
    if (mode === "gradient") {
      if (applyGradientText(hexInput.value)) {
        /* change 早于 blur：此刻 activeElement 还可能停在输入框，手动把显示收回到当前色标 hex */
        hexInput.value = grad[activeStop] || "";
      } else {
        hexInput.value = grad[activeStop] || "";
      }
      return;
    }
    const next = parseColor(hexInput.value);
    if (next) setFromHex(next.hex, next.alpha);
    else hexInput.value = current;
  });

  /* 模式切换：纯色 ↔ 渐变。切到渐变时用当前色和一个反差色做两端；
     切回纯色时把 activeStop 的颜色作为纯色值。 */
  for (const b of modesEl.querySelectorAll(".color-pop-mode")) {
    b.addEventListener("click", () => {
      const want = b.dataset.mode;
      if (want === mode) return;
      if (want === "gradient") {
        grad = { angle: 90, from: baseHex || startHex, to: "#ffffff", l: 0, r: 100 };
        activeStop = "from";
        mode = "gradient";
        syncPickerToStop();
      } else {
        baseHex = grad[activeStop] || baseHex || startHex;
        mode = "solid";
        const c = parseColor(baseHex);
        if (c) { alpha = c.alpha; }
        loadHsv(baseHex);
      }
      commitColor();
    });
  }
  /* 渐变两端色块：只切换「当前编辑的色标」，颜色交给下方色盘（SV / 色相条 / hex）调，
     不再弹系统原生取色器 */
  const pickGradStop = (which) => {
    activeStop = which;
    syncPickerToStop();
    paint();
  };
  gradColorFrom.addEventListener("click", () => pickGradStop("from"));
  gradColorTo.addEventListener("click", () => pickGradStop("to"));
  gradAngle.addEventListener("input", () => {
    grad.angle = Number(gradAngle.value) || 0;
    commitColor();
  });

  /* ---------- 渐变占比：双色标轨道（方案 B） ---------- */

  const gradPct = (v) => clamp(Math.round(Number(v) || 0), 0, 100);

  /* 移动一个色标到 p。
     两标重合（硬边）时：往远离另一标的方向拖 → 拆出过渡带；
     往越过另一标的方向拖 → 整个硬边一起移动，不会卡死不动。 */
  const moveGradStop = (which, p) => {
    const pos = gradPct(p);
    const wasMerged = grad.l === grad.r;
    if (which === "from") {
      if (wasMerged && pos > grad.r) grad.l = grad.r = pos;
      else grad.l = clamp(pos, 0, grad.r);
    } else {
      if (wasMerged && pos < grad.l) grad.l = grad.r = pos;
      else grad.r = clamp(pos, grad.l, 100);
    }
    commitColor();
  };

  const gradPctAt = (e) => {
    const rect = gradPreview.getBoundingClientRect();
    if (!rect.width) return 0;
    return ((e.clientX - rect.left) / rect.width) * 100;
  };

  const stopBtnOf = (which) => (which === "from" ? stopFrom : stopTo);

  const startGradDrag = (which, e) => {
    gradDrag = { which };
    activeStop = which;
    syncPickerToStop();
    paint();
    const h = stopBtnOf(which);
    h.classList.add("is-dragging");
    gradTrack.classList.remove("is-merged");
    try {
      h.setPointerCapture(e.pointerId);
    } catch (err) {
      /* 合成事件没有有效 pointerId，忽略 */
    }
    e.preventDefault();
  };

  const onGradDragMove = (e) => {
    if (!gradDrag) return;
    moveGradStop(gradDrag.which, gradPctAt(e));
  };

  const endGradDrag = (e) => {
    if (!gradDrag) return;
    const h = stopBtnOf(gradDrag.which);
    h.classList.remove("is-dragging");
    try {
      h.releasePointerCapture(e.pointerId);
    } catch (err) {
      /* 同上 */
    }
    /* 两标靠得很近时松手吸附成硬边 */
    if (grad.r !== grad.l && grad.r - grad.l <= 2) {
      const mid = Math.round((grad.l + grad.r) / 2);
      grad.l = mid;
      grad.r = mid;
    }
    gradDrag = null;
    commitColor();
  };

  stopFrom.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    startGradDrag("from", e);
  });

  stopTo.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    /* 重合时圆点左右错开、热区是同一个：按在左半抓起色标，右半抓终色标 */
    if (grad.l === grad.r) {
      const rect = stopTo.getBoundingClientRect();
      startGradDrag(e.clientX < rect.left + rect.width / 2 ? "from" : "to", e);
      return;
    }
    startGradDrag("to", e);
  });

  [stopFrom, stopTo].forEach((h) => {
    h.addEventListener("pointermove", onGradDragMove);
    h.addEventListener("pointerup", endGradDrag);
    h.addEventListener("pointercancel", endGradDrag);
  });

  /* 点轨道空白处：抓最近的色标直接拖 */
  gradTrack.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".color-pop-stop")) return;
    const p = gradPct(gradPctAt(e));
    const which = Math.abs(p - grad.l) <= Math.abs(p - grad.r) ? "from" : "to";
    startGradDrag(which, e);
    moveGradStop(which, p);
  });

  /* 键盘：两个色标各自微调（Shift ×5）；重合硬边时整体移动 */
  const bindStopKeys = (el, which) => {
    el.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 5 : 1;
      let p = which === "from" ? grad.l : grad.r;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") p -= step;
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") p += step;
      else if (e.key === "Home") p = which === "from" ? 0 : grad.l;
      else if (e.key === "End") p = which === "from" ? grad.r : 100;
      else return;
      e.preventDefault();
      e.stopPropagation();
      activeStop = which;
      syncPickerToStop();
      moveGradStop(which, p);
    });
  };
  bindStopKeys(stopFrom, "from");
  bindStopKeys(stopTo, "to");

  for (const preset of presets) {
    const spec =
      typeof preset === "string"
        ? { color: preset, value: preset, label: preset }
        : {
            color: String(preset?.color || ""),
            value: preset?.value ?? preset?.color ?? "",
            label: String(preset?.label || preset?.color || ""),
            theme: preset?.theme === true,
          };
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "color-pop-preset";
    if (spec.theme) dot.classList.add("is-theme");
    dot.style.background = spec.color;
    dot.title = spec.label;
    dot.setAttribute("aria-label", spec.theme ? "使用主题背景" : `使用 ${spec.label}`);
    dot.addEventListener("click", () => {
      /* 预设色都是单色：点了就退回纯色模式 */
      mode = "solid";
      if (spec.value === "") {
        baseHex = "";
        alpha = 255;
        current = "";
        emit();
        return;
      }
      setFromHex(String(spec.value));
    });
    presetRow.append(dot);
  }
  presetRow.hidden = presets.length === 0;

  paint();
  return {
    el: panel,
    /* current 是随拖动不断变的局部变量，必须每次现取；快照下来会永远是打开时的颜色 */
    get current() {
      return current;
    },
    /* Esc 取消：退回打开时的颜色，调用方此时不要落库 */
    cancel() {
      current = initial;
      onChange?.(initial);
    },
  };
}

/**
 * 独立浮层形态的取色盘：贴在给定坐标上，点外面关掉。
 * 参数同上，另外 onDone 在关闭时落库、Esc 视为取消。
 * withButtons：底部带「取消 / 确定」，确定才落库（给需要显式确认的场景用）。
 * dismissCommits：点外面是否算确定，默认 true；配 withButtons 时一般传 false。
 */
export function openColorPicker({
  x = 0,
  y = 0,
  aboveBottom = null,
  value,
  seed,
  presets = [],
  allowAlpha = false,
  allowGradient = false,
  withButtons = false,
  dismissCommits = true,
  onChange,
  onDone,
  onClose,
} = {}) {
  closeColorPicker(true); // 旧面板先按「确定」收尾，保证它的变更不会丢

  const panel = createColorPanel({
    value,
    seed,
    presets,
    allowAlpha,
    allowGradient,
    onChange,
  });
  document.body.append(panel.el);
  if (withButtons) {
    const actions = document.createElement("div");
    actions.className = "color-pop-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "plain-btn";
    cancel.textContent = "取消";
    cancel.addEventListener("click", () => {
      panel.cancel();
      closeColorPicker(false);
    });
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "plain-btn color-pop-confirm";
    confirm.textContent = "确定";
    confirm.addEventListener("click", () => closeColorPicker(true));
    actions.append(cancel, confirm);
    panel.el.append(actions);
  }
  const rect = panel.el.getBoundingClientRect();
  panel.el.style.left = `${clamp(x, 8, window.innerWidth - rect.width - 8)}px`;
  const topY = Number.isFinite(Number(aboveBottom)) && aboveBottom !== null
    ? Number(aboveBottom) - 10 - rect.height
    : y;
  panel.el.style.top = `${clamp(topY, 8, window.innerHeight - rect.height - 8)}px`;

  const onDocDown = (e) => {
    if (!e.composedPath().includes(panel.el)) closeColorPicker(dismissCommits);
  };
  const onKeyDown = (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    e.preventDefault();
    panel.cancel();
    closeColorPicker(false);
  };

  open = {
    panel: panel.el,
    onDone,
    onClose,
    onDocDown,
    onKeyDown,
    get current() {
      return panel.current;
    },
  };
  // 面板高度会随内容定，定位算完再挂监听，避免开面板那一下就被自己关掉
  document.addEventListener("pointerdown", onDocDown, true);
  document.addEventListener("keydown", onKeyDown, true);
}
