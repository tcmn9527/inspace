/* 从 canvas.js 拆出：text-edit */

import { commitEdgeLabelEdit, deleteItems, edgeLabelEditor, editingId, findItem, itemEls, refreshGenBoundToText, scheduleItemsSave, select, setEditingId, updateSelection } from "../canvas.js";
import { parseColor, parseGradient } from "../color-picker.js";
import { holdCanvasTextSelection, releaseCanvasTextSelection } from "./editor-toolbar.js";

/* 颜色的不透明度（0-255）：空值 / transparent 视为全透明，渐变取两端里更不透明的一端。 */
function colorAlpha(value) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.toLowerCase() === "transparent" || raw.toLowerCase() === "none") return 0;
  if (/^linear-gradient\(/i.test(raw)) {
    const grad = parseGradient(raw);
    if (!grad) return 255;
    return Math.max(colorAlpha(grad.from), colorAlpha(grad.to));
  }
  if (raw.startsWith("#")) return parseColor(raw)?.alpha ?? 255;
  const rgbMatch = /^rgba?\(([^)]+)\)$/i.exec(raw);
  if (rgbMatch) {
    const parts = rgbMatch[1].split(/[,/]/).map((part) => part.trim());
    if (parts.length >= 4) {
      const last = parts[3];
      const alpha = last.endsWith("%") ? parseFloat(last) / 100 : parseFloat(last);
      if (Number.isFinite(alpha)) return Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
    return 255;
  }
  return 255;
}

/* 背景全透明：没填色，或色值不透明度为 0（渐变两端都透明）。 */
function isFullyTransparentFill(item) {
  const raw = String(item.fillColor ?? "").trim();
  if (!raw || raw.toLowerCase() === "transparent" || raw.toLowerCase() === "none") return true;
  if (/^linear-gradient\(/i.test(raw)) {
    const grad = parseGradient(raw);
    if (!grad) return false;
    return colorAlpha(grad.from) === 0 && colorAlpha(grad.to) === 0;
  }
  return colorAlpha(raw) === 0;
}

/* 边框也透明：没开边框、线宽为 0，或边框色不透明度为 0（渐变两端都透明）。 */
function isBorderTransparent(item) {
  if (!item.bordered) return true;
  if ((Number(item.borderWidth) || 0) <= 0) return true;
  return colorAlpha(item.borderColor) === 0;
}

/* 只有「背景全透明 + 边框也透明 + 没有文字 + 没有焦点」同时成立才自动清理空文字块。
   调用点只在 commitEditing（失焦/结束编辑）里，正在编辑有焦点时不会走到这里。 */
function shouldReclaimEmptyText(item) {
  if (!item || item.type !== "text") return false;
  if (item.text.trim()) return false;
  if (!isFullyTransparentFill(item)) return false;
  return isBorderTransparent(item);
}

/* ---------- 文字编辑 ---------- */

export function startTextEdit(id) {
  if (editingId === id) return;
  if (editingId || edgeLabelEditor) commitEditing();
  const item = findItem(id);
  const el = itemEls.get(id);
  if (!item || !el || item.type !== "text") return;
  setEditingId(id);
  select(id);
  el.classList.add("is-editing");
  const body = el.querySelector(".canvas-text-body");
  body.contentEditable = "plaintext-only";
  body.spellcheck = false;
  /* 拖选文字到面板外时，body 的 user-select:none 会把选区折叠掉，编辑期放开 */
  holdCanvasTextSelection();
  el.querySelector(".canvas-text-body").focus({ preventScroll: true });

  const range = document.createRange();
  range.selectNodeContents(body);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);

  body.addEventListener("input", onTextInput);
  body.addEventListener("keydown", onTextKeyDown);
  body.addEventListener("blur", onTextBlur);
  body.addEventListener("paste", onTextPaste);
  updateSelection();
}

export function onTextInput() {
  if (!editingId) return;
  const item = findItem(editingId);
  const el = itemEls.get(editingId);
  if (!item || !el) return;
  const body = el.querySelector(".canvas-text-body");
  item.text = body.innerText.replace(/\n$/, "");
  item.h = el.offsetHeight;
  refreshGenBoundToText(item.id);
  updateSelection();
  scheduleItemsSave();
}

export function onTextKeyDown(e) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    commitEditing();
  }
}

export function onTextPaste(e) {
  e.preventDefault();
  const text = e.clipboardData?.getData("text/plain") || "";
  if (text) document.execCommand("insertText", false, text);
}

export function onTextBlur() {
  if (editingId || edgeLabelEditor) commitEditing();
}

export function commitEditing() {
  if (edgeLabelEditor) commitEdgeLabelEdit();
  if (!editingId) return;
  const editing = findItem(editingId);
  if (!editing) return;
  const id = editingId;
  setEditingId(null);
  releaseCanvasTextSelection();
  const item = findItem(id);
  const el = itemEls.get(id);
  if (!item || !el) return;
  const body = el.querySelector(".canvas-text-body");
  item.text = body.innerText.replace(/\n$/, "");
  item.h = el.offsetHeight;
  body.contentEditable = "false";
  body.removeEventListener("input", onTextInput);
  body.removeEventListener("keydown", onTextKeyDown);
  body.removeEventListener("blur", onTextBlur);
  body.removeEventListener("paste", onTextPaste);
  el.classList.remove("is-editing");
  refreshGenBoundToText(id);

  /* 只回收「背景全透明 + 边框也透明 + 没文字 + 没焦点」的空文字块；
     其余情况（有底色、有可见边框、有文字等）一律保留，不管是不是文字工具创建的。 */
  if (shouldReclaimEmptyText(item)) {
    /* 清空后自动回收的空文字块，不打扰用户 */
    deleteItems([id], { skipConfirm: true });
    return;
  }
  updateSelection();
  scheduleItemsSave();
}
