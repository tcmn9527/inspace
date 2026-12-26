/* 全软件统一的果冻便签风悬停提示：接管元素原生的 title 提示，
   悬停或键盘聚焦时在元素上方（放不下就翻到下方）弹出一枚软糖小气泡，离开后恢复 title。
   只做展示，不拦截点击；原生 title 会先临时取下，避免和自绘提示同时出现。 */

const SHOW_DELAY = 110;
const GAP = 9;
const VIEW_PAD = 8;
const SKIP_SELECTOR = "[data-jelly-tip-skip]";

let tipEl = null;
let activeEl = null;
let activeText = "";
let activeMode = "";
let showTimer = 0;
let titleHost = null;
let titleBackup = "";
let visibilityTimer = 0;
let inited = false;

function ensureTip() {
  if (tipEl && tipEl.isConnected) return tipEl;
  tipEl = document.createElement("div");
  tipEl.className = "jelly-tip";
  tipEl.id = "jelly-tip";
  tipEl.setAttribute("role", "tooltip");
  tipEl.setAttribute("aria-hidden", "true");
  document.body.append(tipEl);
  return tipEl;
}

function restoreTitle() {
  if (!titleHost) return;
  const el = titleHost;
  const text = titleBackup;
  titleHost = null;
  titleBackup = "";
  /* 悬停期间如果业务代码已经把 title 改成了新文案，就别拿旧文案盖回去 */
  if (el.isConnected && el.getAttribute("title") === null) el.setAttribute("title", text);
}

function clearTimer() {
  if (showTimer) {
    clearTimeout(showTimer);
    showTimer = 0;
  }
}

function placeTip(el) {
  const tip = ensureTip();
  const rect = el.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let below = rect.top - tipRect.height - GAP < VIEW_PAD;
  let top = below ? rect.bottom + GAP : rect.top - tipRect.height - GAP;
  let left = rect.left + rect.width / 2 - tipRect.width / 2;

  if (top + tipRect.height > vh - VIEW_PAD) top = vh - tipRect.height - VIEW_PAD;
  if (top < VIEW_PAD) top = VIEW_PAD;
  left = Math.max(VIEW_PAD, Math.min(vw - tipRect.width - VIEW_PAD, left));

  tip.classList.toggle("is-below", below);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function showNow() {
  if (!activeEl || !activeEl.isConnected) return;
  const tip = ensureTip();
  if (tip.textContent !== activeText) tip.textContent = activeText;
  tip.style.visibility = "hidden";
  tip.classList.remove("is-visible");
  /* 先量尺寸再定位，避免第一次出现时从旧位置滑过来 */
  void tip.offsetWidth;
  placeTip(activeEl);
  tip.style.visibility = "";
  tip.setAttribute("aria-hidden", "false");
  tip.classList.add("is-visible");

  if (visibilityTimer) clearInterval(visibilityTimer);
  visibilityTimer = setInterval(() => {
    if (!activeEl || !activeEl.isConnected || activeEl.getClientRects().length === 0) dismiss();
  }, 450);
}

function dismiss() {
  clearTimer();
  activeEl = null;
  activeText = "";
  activeMode = "";
  if (visibilityTimer) {
    clearInterval(visibilityTimer);
    visibilityTimer = 0;
  }
  if (tipEl) {
    tipEl.classList.remove("is-visible");
    tipEl.setAttribute("aria-hidden", "true");
  }
  restoreTitle();
}

function titleTextOf(el) {
  if (!el || !(el instanceof Element)) return "";
  if (el === document.documentElement || el === document.body) return "";
  if (el.matches(SKIP_SELECTOR) || el.closest(SKIP_SELECTOR)) return "";
  const tag = el.tagName;
  if (tag === "TITLE" || tag === "SCRIPT" || tag === "STYLE" || tag === "HEAD" || tag === "META") return "";
  if (typeof el.title !== "string") return "";
  return el.title.trim();
}

function activate(el, mode) {
  const text = titleTextOf(el);
  if (!text) return;
  if (activeEl === el && activeText === text) return;
  dismiss(true);
  activeEl = el;
  activeText = text;
  activeMode = mode;
  /* 悬停时先把原生 title 收起来，避免系统提示和果冻提示叠在一起；离开再恢复 */
  if (mode === "pointer") {
    titleHost = el;
    titleBackup = el.getAttribute("title") || text;
    el.removeAttribute("title");
  }
  clearTimer();
  showTimer = setTimeout(() => {
    showTimer = 0;
    if (activeEl === el) showNow();
  }, mode === "focus" ? 40 : SHOW_DELAY);
}

function onPointerMove(event) {
  if (event.pointerType === "touch") return;
  if (activeEl && event.target instanceof Node && activeEl.contains(event.target)) return;
  const el = event.target instanceof Element ? event.target.closest("[title]") : null;
  if (!el) {
    if (activeEl && activeMode === "pointer") dismiss();
    return;
  }
  if (activeEl === el) return;
  activate(el, "pointer");
}

function onPointerOut(event) {
  if (activeMode !== "pointer" || !activeEl) return;
  if (event.relatedTarget && activeEl.contains(event.relatedTarget)) return;
  if (event.target instanceof Node && activeEl.contains(event.target)) dismiss(true);
}

function onPointerDown() {
  dismiss(true);
}

function onFocusIn(event) {
  const el = event.target instanceof Element ? event.target.closest("[title]") : null;
  if (!el) return;
  if (activeEl && activeMode === "pointer") return;
  let keyboard = false;
  try {
    keyboard = el.matches(":focus-visible");
  } catch {
    keyboard = false;
  }
  if (!keyboard) return;
  activate(el, "focus");
}

function onFocusOut(event) {
  if (activeMode !== "focus" || !activeEl) return;
  if (event.relatedTarget && activeEl.contains(event.relatedTarget)) return;
  dismiss(true);
}

function onViewportChange() {
  if (activeEl) dismiss(true);
}

function onKeyDown(event) {
  if (event.key === "Escape") dismiss(true);
}

export function initJellyTooltip() {
  if (inited) return;
  if (!document.body) {
    document.addEventListener("DOMContentLoaded", initJellyTooltip, { once: true });
    return;
  }
  inited = true;
  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("pointerout", onPointerOut, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("contextmenu", onPointerDown, true);
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("focusout", onFocusOut, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onViewportChange, true);
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("blur", () => dismiss(true));
}