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
   这里只解析我们自家生成的规范形式：linear-gradient(<deg>deg, <hexA>, <hexB>)。 */
const GRAD_RE = /^linear-gradient\(\s*(-?[\d.]+)deg\s*,\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)$/i;
export function parseGradient(raw) {
  const m = typeof raw === "string" ? GRAD_RE.exec(raw.trim()) : null;
  if (!m) return null;
  return { angle: Number(m[1]) || 0, from: m[2].toLowerCase(), to: m[3].toLowerCase() };
}
export function buildGradient(angle, from, to) {
  return `linear-gradient(${Math.round(angle)}deg, ${from.toLowerCase()}, ${to.toLowerCase()})`;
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
    ? (initialGrad ? buildGradient(initialGrad.angle, initialGrad.from, initialGrad.to) : (initialColor?.hex ?? ""))
    : allowAlpha
      ? withAlpha(initialColor?.hex ?? "", initialColor?.alpha ?? 255)
      : initialColor?.hex ?? "";
  // 已有颜色时停靠在实际颜色上；seed 只用于「当前无颜色」的占位显示
  const startHex = initialGrad?.from || parseHex(value) || parseHex(seed) || "#000000";
  let baseHex = initialColor?.hex ?? "";
  let alpha = allowAlpha ? initialColor?.alpha ?? 255 : 255;
  let current = initial;
  /* 渐变状态：模式 + 两端色 + 角度。编辑端点时 SV/色相条操作的是 activeStop。 */
  let mode = initialGrad ? "gradient" : "solid";
  let grad = initialGrad || { angle: 90, from: startHex, to: "#ffffff" };
  let activeStop = "from";
  const hsv = rgbToHsv(hexToRgb(startHex));

  const panel = document.createElement("div");
  panel.className = "color-pop";
  /* 面板自己拦下按下：调用方可能正处在一个「失焦就退出」的编辑态里，
     点色盘的空白处不该把它带退出。输入框要留给自己拿焦点。 */
  panel.addEventListener("pointerdown", (e) => {
    if (e.target.closest("input, textarea")) return;
    e.preventDefault();
  });
  panel.innerHTML = `
    <div class="color-pop-modes" ${allowGradient ? "" : "hidden"}>
      <button type="button" class="color-pop-mode" data-mode="solid">纯色</button>
      <button type="button" class="color-pop-mode" data-mode="gradient">渐变</button>
    </div>
    <div class="color-pop-grad" hidden>
      <div class="color-pop-grad-line">
        <div class="color-pop-grad-preview"></div>
        <input type="color" class="color-pop-grad-from" aria-label="渐变起点颜色" />
        <input type="color" class="color-pop-grad-to" aria-label="渐变终点颜色" />
      </div>
      <input type="range" class="color-pop-grad-angle" min="0" max="360" step="1" aria-label="渐变角度" />
      <div class="color-pop-grad-angle-value"></div>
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
      <input class="color-pop-hex" spellcheck="false" maxlength="60" aria-label="十六进制色值" />
    </div>
    <div class="color-pop-presets"></div>
  `;

  const modesEl = panel.querySelector(".color-pop-modes");
  const gradEl = panel.querySelector(".color-pop-grad");
  const gradPreview = panel.querySelector(".color-pop-grad-preview");
  const gradFrom = panel.querySelector(".color-pop-grad-from");
  const gradTo = panel.querySelector(".color-pop-grad-to");
  const gradAngle = panel.querySelector(".color-pop-grad-angle");
  const gradAngleValue = panel.querySelector(".color-pop-grad-angle-value");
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
    /* 渐变模式下给面板打标：SV 方块/色相条/hex/预设色这些纯色控件由 CSS 收起，
       只留渐变编辑区（预览 + 两端色 + 角度），避免两套取色控件同时占地方。 */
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
      gradPreview.style.background = buildGradient(grad.angle, grad.from, grad.to);
      gradFrom.value = grad.from;
      gradTo.value = grad.to;
      gradAngle.value = String(grad.angle);
      gradAngleValue.textContent = `${Math.round(grad.angle)}°`;
      gradFrom.classList.toggle("is-active", activeStop === "from");
      gradTo.classList.toggle("is-active", activeStop === "to");
    }
    sv.style.background =
      `linear-gradient(to top, #000, rgba(0, 0, 0, 0)), ` +
      `linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))`;
    cursor.style.left = `${hsv.s * 100}%`;
    cursor.style.top = `${(1 - hsv.v) * 100}%`;
    cursor.style.background = shown;
    hueCursor.style.left = `${clamp(hsv.h / 360, 0, 1) * 100}%`;
    /* 颜色交给 --chip-color：棋盘格垫在下面，不透明色盖住格子，半透明才透出来。
       渐变模式下 chip 直接铺渐变串，一眼看出是渐变。 */
    chip.style.setProperty("--chip-color", shown);
    chip.classList.toggle("is-gradient", isGrad);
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
      hexInput.value = current;
      hexInput.placeholder = isGrad ? "linear-gradient(...)" : (current ? "" : "透明");
    }
  };

  const emit = () => {
    paint();
    onChange?.(current);
  };

  /* 统一出口：纯色模式输出 hex(/alpha)，渐变模式输出 linear-gradient 串 */
  const commitColor = () => {
    current = mode === "gradient"
      ? buildGradient(grad.angle, grad.from, grad.to)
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

  /* 直接敲色值：输入过程中合法就跟手，回车/失焦时把显示规整回合法色值 */
  hexInput.addEventListener("input", () => {
    if (mode === "gradient") {
      const g = parseGradient(hexInput.value);
      if (g) {
        grad = g;
        commitColor();
      }
      return;
    }
    const next = parseColor(hexInput.value);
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
      const g = parseGradient(hexInput.value);
      if (g) { grad = g; commitColor(); }
      else hexInput.value = current;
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
        grad = { angle: 90, from: baseHex || startHex, to: "#ffffff" };
        activeStop = "from";
        mode = "gradient";
      } else {
        baseHex = grad[activeStop] || baseHex || startHex;
        mode = "solid";
        const c = parseColor(baseHex);
        if (c) { alpha = c.alpha; }
      }
      commitColor();
    });
  }
  /* 渐变两端：原生 color input，改哪端就把 SV/色相条的编辑焦点切到哪端 */
  gradFrom.addEventListener("input", () => {
    grad.from = gradFrom.value.toLowerCase();
    activeStop = "from";
    hsv.h = rgbToHsv(hexToRgb(grad.from)).h;
    commitColor();
  });
  gradTo.addEventListener("input", () => {
    grad.to = gradTo.value.toLowerCase();
    activeStop = "to";
    hsv.h = rgbToHsv(hexToRgb(grad.to)).h;
    commitColor();
  });
  gradFrom.addEventListener("click", () => { activeStop = "from"; paint(); });
  gradTo.addEventListener("click", () => { activeStop = "to"; paint(); });
  gradAngle.addEventListener("input", () => {
    grad.angle = Number(gradAngle.value) || 0;
    commitColor();
  });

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
  panel.el.style.top = `${clamp(y, 8, window.innerHeight - rect.height - 8)}px`;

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
