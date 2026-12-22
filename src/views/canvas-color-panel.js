/* 「画布颜色…」色板（方案 B）：色系分组预置色 + 自定义纯色/渐变。
 *
 * 由 menu.js 在 colorPicker 配置带 palette: true 时创建（二级浮层里展开）。
 * 接口对齐 color-picker.js 的 createColorPanel：{ el, get current() }，
 * 颜色变化实时回调 onChange(color)，收起时由调用方 onDone(panel.current) 落库。
 *
 * 结构：
 *   - 顶部色系标签：暖纸 / 清透 / 暗夜 / 渐变
 *   - 3 列色卡（色块 + 色名），点一下立即应用
 *   - 底栏固定「跟随主题」+「自定义颜色…」；自定义展开后：
 *       纯色 → 迷你 HSV 取色器（SV 方块 + 色相条 + hex）
 *       渐变 → 双色标轨道（拖起/终色标调纯色段与过渡带，两标重合即硬边占比）
 *              + 起/终颜色块（点选当前色标）+ 角度滑条 + 同一个取色器改当前色标
 *   渐变字符串跟 color-picker.js 的 buildGradient 同格式
 *   （linear-gradient(135deg, #from 0%, #from L%, #to R%, #to 100%)）
 */
import {
  CANVAS_COLOR_GROUPS,
  CANVAS_COLOR_PRESETS,
  buildGradientColor,
  canvasColorHex,
  findCanvasColorPreset,
  isGradientColor,
  normalizeHex,
  parseGradientStops,
} from "./canvas-color-presets.js";

const ICON_CHECK =
  '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">' +
  '<path d="M2.2 6.3 4.8 8.9 9.8 3.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_THEME =
  '<svg viewBox="0 0 20 20" width="11" height="11" aria-hidden="true">' +
  '<path d="M10 3.6a6.4 6.4 0 1 0 0 12.8z" fill="currentColor"/>' +
  '<path d="M10 3.6a6.4 6.4 0 0 1 0 12.8" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
const ICON_PALETTE =
  '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">' +
  '<path d="M10 2.6c-4.1 0-7.4 3.2-7.4 7.3S5.9 17.4 10 17.4c1.1 0 1.8-.7 1.8-1.6 0-.5-.2-.9-.5-1.3-.3-.3-.5-.7-.5-1.1 0-.9.7-1.6 1.6-1.6h1.9c1.7 0 3.1-1.3 3.1-3 0-3.6-3.2-6.2-7.4-6.2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
  '<circle cx="6.6" cy="7.6" r="1.05" fill="currentColor"/><circle cx="10" cy="5.7" r="1.05" fill="currentColor"/><circle cx="13.4" cy="7.6" r="1.05" fill="currentColor"/></svg>';
const ICON_CHEV =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
  '<path d="M6.2 3.8 10.4 8l-4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/* ---------- HSV 小工具（纯色取色器用） ---------- */

function rgbFromHex(hex) {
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

/* 迷你取色器：SV 方块（饱和度/明度）+ 色相条 + hex 输入。
   set() 不触发 onChange，只用于切换编辑对象/回填；拖动过程不 set，免得 HSV 按 hex 往返抖动。 */
function createMiniPicker({ value = "#fbfbf9", onChange } = {}) {
  const el = document.createElement("div");
  el.className = "cc-mp";
  el.innerHTML = `
    <div class="cc-mp-sv" aria-label="饱和度与明度"><span class="cc-mp-cursor"></span></div>
    <div class="cc-mp-hue" aria-label="色相"><span class="cc-mp-hue-cur"></span></div>
    <div class="cc-mp-row">
      <span class="cc-mp-prev"></span>
      <input class="cc-mp-hex" type="text" maxlength="7" spellcheck="false" aria-label="十六进制颜色" />
    </div>`;
  const sv = el.querySelector(".cc-mp-sv");
  const cursor = el.querySelector(".cc-mp-cursor");
  const hue = el.querySelector(".cc-mp-hue");
  const hueCur = el.querySelector(".cc-mp-hue-cur");
  const prev = el.querySelector(".cc-mp-prev");
  const hexInput = el.querySelector(".cc-mp-hex");

  let h = 200;
  let s = 0.08;
  let v = 0.92;

  const fromHex = (hex) => {
    const rgb = rgbFromHex(hex);
    if (!rgb) return false;
    const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    h = hsv.h;
    s = hsv.s;
    v = hsv.v;
    return true;
  };

  const paint = (fire = true) => {
    const hex = hsvToHex(h, s, v);
    sv.style.background = `linear-gradient(to top, #000, rgba(0, 0, 0, 0)), linear-gradient(to right, #fff, hsl(${h} 100% 50%))`;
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
      e.stopPropagation();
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

/* ---------- 画布颜色面板 ---------- */

export function createCanvasColorPanel({ value = "", onChange, onLayout } = {}) {
  let currentValue = typeof value === "string" ? value : "";
  /* 初始落在当前预置色所属的色系（自定义/跟随主题默认停在暖纸） */
  const startPreset = findCanvasColorPreset(currentValue);
  let activeGroup = startPreset?.group || "paper";
  let mode = "solid";
  let activeStop = "from";
  let lastCustom = "#fbfbf9";
  let grad = { angle: 135, from: "#eef4f9", to: "#f6efe4", l: 0, r: 100 };
  let lastGrad = { ...grad };
  let gradDrag = null; /* 正在拖的色标：{ which: "from" | "to" } */

  const initialGrad = parseGradientStops(currentValue);
  if (initialGrad) grad = { ...grad, ...initialGrad };
  if (currentValue && !isGradientColor(currentValue)) {
    const hex = normalizeHex(currentValue);
    if (hex) lastCustom = hex;
  }

  const root = document.createElement("div");
  root.className = "cc-panel";
  root.innerHTML = `
    <div class="cc-tabs" role="tablist" aria-label="色系"></div>
    <div class="cc-grid" role="group" aria-label="预置颜色"></div>
    <div class="cc-foot">
      <button class="cc-foot-row" data-role="theme" type="button">
        <span class="cc-mini-sw">${ICON_THEME}</span>
        <span class="cc-row-text">跟随主题</span>
        <span class="cc-row-meta"><span class="cc-check">${ICON_CHECK}</span></span>
      </button>
      <button class="cc-foot-row cc-custom-row" data-role="custom" type="button" aria-expanded="false">
        <span class="cc-row-ico">${ICON_PALETTE}</span>
        <span class="cc-row-text">自定义颜色…</span>
        <span class="cc-row-meta">
          <span class="cc-custom-val"></span>
          <span class="cc-chev">${ICON_CHEV}</span>
        </span>
      </button>
    </div>
    <div class="cc-custom" hidden>
      <div class="cc-mode" role="tablist" aria-label="自定义类型">
        <button class="cc-mode-btn is-on" data-mode="solid" type="button" role="tab" aria-selected="true">纯色</button>
        <button class="cc-mode-btn" data-mode="gradient" type="button" role="tab" aria-selected="false">渐变</button>
      </div>
      <div class="cc-grad" hidden>
        <div class="cc-grad-track">
          <div class="cc-grad-prev" aria-label="渐变预览"></div>
          <button
            class="cc-grad-stop is-from"
            data-grad-stop="from"
            type="button"
            aria-label="起色标：纯起色段结束位置"
          >
            <span class="cc-grad-stop-line" aria-hidden="true"></span>
            <span class="cc-grad-stop-dot" aria-hidden="true"></span>
          </button>
          <button
            class="cc-grad-stop is-to"
            data-grad-stop="to"
            type="button"
            aria-label="终色标：纯终色段起点"
          >
            <span class="cc-grad-stop-line" aria-hidden="true"></span>
            <span class="cc-grad-stop-dot" aria-hidden="true"></span>
          </button>
          <span class="cc-grad-tag is-from" aria-hidden="true"><i></i><b></b></span>
          <span class="cc-grad-tag is-to" aria-hidden="true"><i></i><b></b></span>
        </div>
        <div class="cc-stops">
          <button class="cc-stop is-on" data-stop="from" type="button" title="编辑渐变起点颜色">
            <span class="cc-stop-sw"></span>
            <span class="cc-stop-txt">起点</span>
            <span class="cc-stop-hx"></span>
          </button>
          <button class="cc-stop" data-stop="to" type="button" title="编辑渐变终点颜色">
            <span class="cc-stop-sw"></span>
            <span class="cc-stop-txt">终点</span>
            <span class="cc-stop-hx"></span>
          </button>
        </div>
        <div class="cc-angle">
          <span class="cc-angle-lab">角度</span>
          <input class="cc-range" type="range" min="0" max="360" step="1" value="135" aria-label="渐变角度" />
          <span class="cc-angle-val">135°</span>
        </div>
      </div>
      <p class="cc-grad-edit" hidden>正在调整 <b>起点</b> 的颜色</p>
      <div class="cc-picker-host"></div>
      <p class="cc-hint">拖动取色，画布底色与点阵实时更新</p>
    </div>`;

  const tabsEl = root.querySelector(".cc-tabs");
  const grid = root.querySelector(".cc-grid");
  const themeRow = root.querySelector('[data-role="theme"]');
  const customRow = root.querySelector('[data-role="custom"]');
  const customVal = root.querySelector(".cc-custom-val");
  const customBox = root.querySelector(".cc-custom");
  const modeBtns = [...root.querySelectorAll(".cc-mode-btn")];
  const gradBox = root.querySelector(".cc-grad");
  const gradPrev = root.querySelector(".cc-grad-prev");
  const gradTrack = root.querySelector(".cc-grad-track");
  const gradStopFrom = root.querySelector(".cc-grad-stop.is-from");
  const gradStopTo = root.querySelector(".cc-grad-stop.is-to");
  const gradTagFrom = root.querySelector(".cc-grad-tag.is-from");
  const gradTagTo = root.querySelector(".cc-grad-tag.is-to");
  const stopFrom = root.querySelector('[data-stop="from"]');
  const stopTo = root.querySelector('[data-stop="to"]');
  const stopFromSw = stopFrom.querySelector(".cc-stop-sw");
  const stopToSw = stopTo.querySelector(".cc-stop-sw");
  const stopFromHx = stopFrom.querySelector(".cc-stop-hx");
  const stopToHx = stopTo.querySelector(".cc-stop-hx");
  const gradAngle = root.querySelector(".cc-range");
  const gradAngleVal = root.querySelector(".cc-angle-val");
  const gradEdit = root.querySelector(".cc-grad-edit");
  const gradEditStop = gradEdit.querySelector("b");
  const hint = root.querySelector(".cc-hint");

  /* ---------- 色系标签 ---------- */

  for (const g of CANVAS_COLOR_GROUPS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cc-tab";
    b.setAttribute("role", "tab");
    b.dataset.group = g.id;
    b.textContent = g.name;
    b.addEventListener("click", () => {
      activeGroup = g.id;
      renderCards();
      syncTabs();
    });
    tabsEl.append(b);
  }

  function syncTabs() {
    tabsEl.querySelectorAll(".cc-tab").forEach((b) => b.classList.toggle("is-on", b.dataset.group === activeGroup));
  }

  /* ---------- 色卡 ---------- */

  function renderCards() {
    grid.textContent = "";
    for (const p of CANVAS_COLOR_PRESETS.filter((x) => x.group === activeGroup)) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "cc-card";
      card.dataset.id = p.id;
      card.title = p.name;

      const sw = document.createElement("span");
      sw.className = "cc-sw";
      sw.style.setProperty("--sw", p.value);
      sw.innerHTML = `<span class="cc-sw-check">${ICON_CHECK}</span>`;

      const name = document.createElement("span");
      name.className = "cc-name";
      name.textContent = p.name;

      card.append(sw, name);
      card.addEventListener("click", () => {
        currentValue = p.value;
        if (!customBox.hidden) adoptValueIntoCustom();
        apply();
      });
      grid.append(card);
    }
    syncSelection();
  }

  /* ---------- 自定义编辑器 ---------- */

  function adoptValueIntoCustom() {
    activeStop = "from";
    if (isGradientColor(currentValue)) {
      const pg = parseGradientStops(currentValue);
      if (pg) grad = { ...pg };
      mode = "gradient";
      syncCustomUI(true);
      return;
    }
    if (currentValue) {
      const hex = normalizeHex(currentValue);
      if (hex) lastCustom = hex;
      mode = "solid";
      syncCustomUI(true);
      return;
    }
    mode = "solid";
    syncCustomUI(true);
  }

  function syncCustomUI(resetPicker = false) {
    const isGrad = mode === "gradient";
    modeBtns.forEach((b) => {
      const on = (b.dataset.mode === "gradient") === isGrad;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-selected", String(on));
    });
    gradBox.hidden = !isGrad;
    gradEdit.hidden = !isGrad;

    if (isGrad) {
      /* 轨道始终水平（90°）方便色标对位；真实角度作用于输出串与画布底色 */
      gradPrev.style.background = buildGradientColor(90, grad.from, grad.to, grad.l, grad.r);
      stopFromSw.style.setProperty("--sw", grad.from);
      stopToSw.style.setProperty("--sw", grad.to);
      stopFromHx.textContent = grad.from.toUpperCase();
      stopToHx.textContent = grad.to.toUpperCase();
      stopFrom.classList.toggle("is-on", activeStop === "from");
      stopTo.classList.toggle("is-on", activeStop === "to");
      gradStopFrom.style.left = `${grad.l}%`;
      gradStopTo.style.left = `${grad.r}%`;
      gradStopFrom.style.setProperty("--c", grad.from);
      gradStopTo.style.setProperty("--c", grad.to);
      gradTagFrom.style.setProperty("--pos", `${grad.l}%`);
      gradTagTo.style.setProperty("--pos", `${grad.r}%`);
      gradTagFrom.style.setProperty("--c", grad.from);
      gradTagTo.style.setProperty("--c", grad.to);
      gradTagFrom.querySelector("b").textContent = `${grad.l}%`;
      gradTagTo.querySelector("b").textContent = `${grad.r}%`;
      gradTrack.classList.toggle("is-merged", grad.l === grad.r && !gradDrag);
      gradAngle.value = String(grad.angle);
      gradAngleVal.textContent = `${grad.angle}°`;
      gradEditStop.textContent = activeStop === "from" ? "起点" : "终点";
      hint.textContent = "拖轨道色标调占比，下方取色器改当前色标颜色";
      if (resetPicker) picker.set(grad[activeStop]);
    } else {
      stopFrom.classList.add("is-on");
      stopTo.classList.remove("is-on");
      hint.textContent = "拖动取色，画布底色与点阵实时更新";
      if (resetPicker) picker.set(lastCustom);
    }
  }

  /* ---------- 选中态 / 行尾值 ---------- */

  function syncSelection() {
    const preset = findCanvasColorPreset(currentValue);
    const custom = Boolean(currentValue) && !preset;
    const customGrad = custom && isGradientColor(currentValue);

    grid.querySelectorAll(".cc-card").forEach((card) => {
      const on = Boolean(preset) && card.dataset.id === preset.id;
      card.classList.toggle("is-on", on);
      card.querySelector(".cc-sw").classList.toggle("is-on", on);
    });

    themeRow.classList.toggle("is-on", !currentValue);
    customRow.classList.toggle("is-custom", custom);
    if (!custom) {
      customVal.textContent = "";
    } else if (customGrad) {
      const pg = parseGradientStops(currentValue);
      customVal.textContent = `${Math.round(pg?.angle ?? grad.angle)}°`;
    } else {
      customVal.textContent = canvasColorHex(currentValue);
    }
  }

  /* ---------- 取色器 ---------- */

  const picker = createMiniPicker({
    value: lastCustom,
    onChange: (hex) => {
      if (mode === "gradient") {
        grad[activeStop] = hex;
        lastGrad = { ...grad };
        currentValue = buildGradientColor(grad.angle, grad.from, grad.to, grad.l, grad.r);
      } else {
        lastCustom = hex;
        currentValue = hex;
      }
      apply();
    },
  });
  root.querySelector(".cc-picker-host").append(picker.el);

  /* ---------- 事件 ---------- */

  themeRow.addEventListener("click", () => {
    currentValue = "";
    if (!customBox.hidden) {
      mode = "solid";
      syncCustomUI(true);
      onLayout?.();
    }
    apply();
  });

  customRow.addEventListener("click", () => {
    const open = customRow.classList.toggle("is-open");
    customRow.setAttribute("aria-expanded", String(open));
    customBox.hidden = !open;
    if (open) adoptValueIntoCustom();
    onLayout?.();
  });

  modeBtns.forEach((b) => {
    b.addEventListener("click", () => {
      const next = b.dataset.mode === "gradient" ? "gradient" : "solid";
      if (next === mode) return;
      mode = next;
      activeStop = "from";
      if (next === "gradient") {
        grad = { ...lastGrad };
        currentValue = buildGradientColor(grad.angle, grad.from, grad.to, grad.l, grad.r);
      } else {
        currentValue = lastCustom;
      }
      syncCustomUI(true);
      apply();
      onLayout?.();
    });
  });

  stopFrom.addEventListener("click", () => {
    if (mode !== "gradient" || activeStop === "from") return;
    activeStop = "from";
    picker.set(grad.from);
    syncCustomUI(false);
  });

  stopTo.addEventListener("click", () => {
    if (mode !== "gradient" || activeStop === "to") return;
    activeStop = "to";
    picker.set(grad.to);
    syncCustomUI(false);
  });

  gradAngle.addEventListener("input", () => {
    grad.angle = Number(gradAngle.value) || 0;
    lastGrad = { ...grad };
    currentValue = buildGradientColor(grad.angle, grad.from, grad.to, grad.l, grad.r);
    apply();
  });

  /* ---------- 占比：双色标轨道（与 color-picker 同一套交互） ---------- */

  function moveGradStop(which, p) {
    p = Math.max(0, Math.min(100, Math.round(Number(p) || 0)));
    const wasMerged = grad.l === grad.r;
    if (which === "from") {
      if (wasMerged && p > grad.r) grad.l = grad.r = p;
      else grad.l = Math.max(0, Math.min(grad.r, p));
    } else {
      if (wasMerged && p < grad.l) grad.l = grad.r = p;
      else grad.r = Math.max(grad.l, Math.min(100, p));
    }
    lastGrad = { ...grad };
    currentValue = buildGradientColor(grad.angle, grad.from, grad.to, grad.l, grad.r);
    apply();
  }

  function gradPctAt(e) {
    const rect = gradPrev.getBoundingClientRect();
    if (!rect.width) return 0;
    return ((e.clientX - rect.left) / rect.width) * 100;
  }

  function stopElOf(which) {
    return which === "from" ? gradStopFrom : gradStopTo;
  }

  function startGradDrag(which, e) {
    gradDrag = { which };
    activeStop = which;
    picker.set(grad[activeStop]);
    const h = stopElOf(which);
    h.classList.add("is-dragging");
    gradTrack.classList.remove("is-merged");
    try {
      h.setPointerCapture(e.pointerId);
    } catch {
      /* 合成事件没有 pointerId，忽略 */
    }
    e.preventDefault();
    e.stopPropagation();
  }

  function moveGradDrag(e) {
    if (!gradDrag) return;
    moveGradStop(gradDrag.which, gradPctAt(e));
  }

  function endGradDrag(e) {
    if (!gradDrag) return;
    const h = stopElOf(gradDrag.which);
    h.classList.remove("is-dragging");
    try {
      h.releasePointerCapture(e.pointerId);
    } catch {
      /* 同上 */
    }
    if (grad.r !== grad.l && grad.r - grad.l <= 2) {
      const mid = Math.round((grad.l + grad.r) / 2);
      grad.l = mid;
      grad.r = mid;
      lastGrad = { ...grad };
      currentValue = buildGradientColor(grad.angle, grad.from, grad.to, grad.l, grad.r);
    }
    gradDrag = null;
    apply();
  }

  gradStopFrom.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    startGradDrag("from", e);
  });

  gradStopTo.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    /* 重合时圆点左右错开、热区是同一个：按在左半抓起色标，右半抓终色标 */
    if (grad.l === grad.r) {
      const rect = gradStopTo.getBoundingClientRect();
      startGradDrag(e.clientX < rect.left + rect.width / 2 ? "from" : "to", e);
      return;
    }
    startGradDrag("to", e);
  });

  [gradStopFrom, gradStopTo].forEach((h) => {
    h.addEventListener("pointermove", moveGradDrag);
    h.addEventListener("pointerup", endGradDrag);
    h.addEventListener("pointercancel", endGradDrag);
  });

  gradTrack.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".cc-grad-stop")) return;
    const p = Math.max(0, Math.min(100, Math.round(gradPctAt(e))));
    const which = Math.abs(p - grad.l) <= Math.abs(p - grad.r) ? "from" : "to";
    startGradDrag(which, e);
    moveGradStop(which, p);
  });

  function bindStopKeys(el, which) {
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
      picker.set(grad[activeStop]);
      moveGradStop(which, p);
    });
  }
  bindStopKeys(gradStopFrom, "from");
  bindStopKeys(gradStopTo, "to");

  function apply() {
    syncSelection();
    onChange?.(currentValue);
    if (!customBox.hidden) syncCustomUI(false);
  }

  /* 主题色块直接吃主题变量（--bg），切换主题时跟着变 */
  syncTabs();
  renderCards();
  syncCustomUI(false);

  return {
    el: root,
    get current() {
      return currentValue;
    },
  };
}
