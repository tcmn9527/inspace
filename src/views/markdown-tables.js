/* Markdown 预览表格列宽调整。
 *
 * 渲染完 Markdown 后调用 hydrateMarkdownTables(container, item, opts)：
 *   1. 给每个表格包一层 .md-table-wrap（横向滚动交给外层，表格本身不再变成 block）；
 *   2. 按「表头文本签名 + 同名表序号」从 item.mdTableWidths 读取列宽并套用；
 *   3. editable 时在表头右侧挂拖拽手柄，拖动 / 方向键改列宽，双击 / Enter 恢复自动；
 *      改完把像素宽度写回 item.mdTableWidths，并通知调用方 scheduleItemsSave。
 *
 * 设计取舍：
 *   - 列宽只存画布块元数据，不动 .md 正文，Markdown 仍是标准文本；
 *   - 第一次真正拖动才把自动布局冻结成固定列宽，只点一下手柄不会改变表格；
 *   - 列数变了（增删列）旧宽度数组长度对不上，自动回到默认布局，重新拖动会覆盖保存。
 */

const MIN_COL_WIDTH = 48;
const MAX_COL_WIDTH = 1200;
const KEY_STEP = 8;
const KEY_STEP_LARGE = 32;
const DOUBLE_CLICK_MS = 320;

const BOUND = "__mdTablesBound";

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function headerRow(table) {
  return table.tHead?.rows?.[0] || table.rows?.[0] || null;
}

function normalizeHeader(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/* FNV-1a 32 位，够把表头压成短 key，避免把整段中文表头当 JSON 键 */
function hashKey(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function normalizeWidths(raw, cols) {
  if (!Array.isArray(raw) || raw.length !== cols) return null;
  const values = raw.map((value) => Number(value));
  if (!values.every((value) => Number.isFinite(value) && value > 0)) return null;
  return values.map((value) => clamp(Math.round(value), MIN_COL_WIDTH, MAX_COL_WIDTH));
}

function savedWidthsFor(item, key, cols) {
  const map = item?.mdTableWidths;
  if (!map || typeof map !== "object" || Array.isArray(map)) return null;
  return normalizeWidths(map[key], cols);
}

function ensureWrap(table) {
  const parent = table.parentElement;
  if (parent?.classList?.contains("md-table-wrap")) return parent;
  const wrap = document.createElement("div");
  wrap.className = "md-table-wrap";
  table.before(wrap);
  wrap.append(table);
  return wrap;
}

function currentFixedWidths(table, cols) {
  if (!table.classList.contains("is-col-fixed")) return null;
  const widths = table.__mdColWidths;
  if (!Array.isArray(widths) || widths.length !== cols) return null;
  return widths.map((value) => clamp(Math.round(Number(value) || MIN_COL_WIDTH), MIN_COL_WIDTH, MAX_COL_WIDTH));
}

function measureWidths(table, cols) {
  const head = headerRow(table);
  const cells = head ? [...head.cells] : [];
  const widths = [];
  for (let i = 0; i < cols; i += 1) {
    const rect = cells[i]?.getBoundingClientRect?.();
    widths.push(clamp(Math.round(rect?.width || MIN_COL_WIDTH), MIN_COL_WIDTH, MAX_COL_WIDTH));
  }
  return widths;
}

function paintHandleAria(table, widths) {
  const head = headerRow(table);
  if (!head) return;
  [...head.cells].forEach((cell, index) => {
    const handle = cell.querySelector(".md-col-resizer");
    if (!handle) return;
    if (widths && Number.isFinite(widths[index])) {
      handle.setAttribute("aria-valuenow", String(Math.round(widths[index])));
      handle.setAttribute("aria-valuetext", `${Math.round(widths[index])} 像素`);
    } else {
      handle.removeAttribute("aria-valuenow");
      handle.removeAttribute("aria-valuetext");
    }
  });
}

function applyWidths(table, widths) {
  const clean = widths.map((value) => clamp(Math.round(Number(value) || MIN_COL_WIDTH), MIN_COL_WIDTH, MAX_COL_WIDTH));
  let colgroup = table.querySelector(":scope > colgroup");
  if (!colgroup) {
    colgroup = document.createElement("colgroup");
    table.prepend(colgroup);
  }
  colgroup.textContent = "";
  for (const width of clean) {
    const col = document.createElement("col");
    col.style.width = `${width}px`;
    colgroup.append(col);
  }
  table.__mdColWidths = clean;
  table.classList.add("is-col-fixed");
  table.style.tableLayout = "fixed";
  table.style.width = `${clean.reduce((sum, value) => sum + value, 0)}px`;
  paintHandleAria(table, clean);
}

function persistWidths(container, table, widths) {
  const item = container.__mdTableItem;
  const key = table.dataset.mdTableKey;
  if (!item || !key) return;
  const clean = widths.map((value) => clamp(Math.round(Number(value) || MIN_COL_WIDTH), MIN_COL_WIDTH, MAX_COL_WIDTH));
  if (!item.mdTableWidths || typeof item.mdTableWidths !== "object" || Array.isArray(item.mdTableWidths)) {
    item.mdTableWidths = {};
  }
  item.mdTableWidths[key] = clean;
  container.__mdTableOnChange?.();
}

function resetTableToAuto(container, table) {
  table.classList.remove("is-col-fixed", "is-col-resizing");
  table.style.removeProperty("table-layout");
  table.style.removeProperty("width");
  table.querySelector(":scope > colgroup")?.remove();
  delete table.__mdColWidths;
  paintHandleAria(table, null);
  const item = container.__mdTableItem;
  const key = table.dataset.mdTableKey;
  if (item?.mdTableWidths && key && Object.prototype.hasOwnProperty.call(item.mdTableWidths, key)) {
    delete item.mdTableWidths[key];
    if (Object.keys(item.mdTableWidths).length === 0) delete item.mdTableWidths;
    container.__mdTableOnChange?.();
  }
}

/* 拖动 / 键盘调整时的小胶囊，实时显示当前列宽。
   挂在表格所在的阅读器根节点（或 body）下，保证夜间阅读主题颜色也能跟上。 */
let tipEl = null;

function showTip(themeRoot, x, y, width) {
  const root = themeRoot || document.body;
  if (!tipEl || tipEl.parentElement !== root) {
    tipEl?.remove();
    tipEl = document.createElement("div");
    tipEl.className = "md-col-resize-tip";
    root.append(tipEl);
  }
  tipEl.textContent = `${width} px`;
  const pad = 8;
  const rect = tipEl.getBoundingClientRect();
  let left = x + 14;
  let top = y - 34;
  if (left + rect.width + pad > window.innerWidth) left = x - rect.width - 14;
  if (top < pad) top = y + 18;
  tipEl.style.left = `${Math.round(Math.max(pad, left))}px`;
  tipEl.style.top = `${Math.round(top)}px`;
}

function hideTip() {
  if (tipEl) {
    tipEl.remove();
    tipEl = null;
  }
}

function handleOf(container, target) {
  if (!container.__mdTableEditable) return null;
  const handle = target?.closest?.(".md-col-resizer");
  if (!handle || !container.contains(handle)) return null;
  return handle;
}

function startResize(container, handle, event) {
  const table = handle.closest("table");
  if (!table) return;
  const cols = headerRow(table)?.cells?.length || 0;
  const col = Number(handle.dataset.col);
  if (!cols || !Number.isInteger(col) || col < 0 || col >= cols) return;

  event.preventDefault();
  event.stopPropagation();

  /* 双击手柄复位；不让浏览器原生双击 / 拖拽选词介入 */
  const now = performance.now();
  const last = handle.__mdLastDown;
  if (last && now - last.time < DOUBLE_CLICK_MS && Math.abs(event.clientX - last.x) < 6 && Math.abs(event.clientY - last.y) < 6) {
    handle.__mdLastDown = null;
    resetTableToAuto(container, table);
    return;
  }
  handle.__mdLastDown = { time: now, x: event.clientX, y: event.clientY };

  try {
    handle.setPointerCapture?.(event.pointerId);
  } catch {}

  const startX = event.clientX;
  const themeRoot = table.closest(".reader-root") || document.body;
  let widths = null;
  let startWidth = 0;
  let changed = false;
  let finished = false;

  const onMove = (ev) => {
    if (finished) return;
    const dx = ev.clientX - startX;
    if (!widths) {
      if (Math.abs(dx) < 3) return;
      widths = currentFixedWidths(table, cols) || measureWidths(table, cols);
      startWidth = widths[col];
      table.classList.add("is-col-resizing");
      table.closest(".md-table-wrap")?.classList.add("is-col-resizing");
      handle.classList.add("is-dragging");
      document.body.classList.add("is-md-col-resizing");
    }
    const next = clamp(Math.round(startWidth + dx), MIN_COL_WIDTH, MAX_COL_WIDTH);
    if (next !== widths[col]) {
      widths[col] = next;
      applyWidths(table, widths);
      changed = true;
    }
    showTip(themeRoot, ev.clientX, ev.clientY, next);
  };

  const onUp = () => {
    if (finished) return;
    finished = true;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    try {
      if (handle.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    } catch {}
    table.classList.remove("is-col-resizing");
    table.closest(".md-table-wrap")?.classList.remove("is-col-resizing");
    handle.classList.remove("is-dragging");
    document.body.classList.remove("is-md-col-resizing");
    hideTip();
    if (changed && widths) {
      paintHandleAria(table, widths);
      persistWidths(container, table, widths);
    }
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
  /* 已在固定布局的表格，按住不动也能立刻看到当前列宽 */
  const existing = currentFixedWidths(table, cols);
  if (existing) showTip(themeRoot, event.clientX, event.clientY, existing[col]);
}

function onPointerDown(event) {
  try {
    const container = event.currentTarget;
    const handle = handleOf(container, event.target);
    if (!handle) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    startResize(container, handle, event);
  } catch (err) {
    hideTip();
    document.body.classList.remove("is-md-col-resizing");
  }
}

function onKeyDown(event) {
  const container = event.currentTarget;
  const handle = handleOf(container, event.target);
  if (!handle) return;
  const table = handle.closest("table");
  if (!table) return;
  const cols = headerRow(table)?.cells?.length || 0;
  const col = Number(handle.dataset.col);
  if (!cols || !Number.isInteger(col) || col < 0 || col >= cols) return;

  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    event.stopPropagation();
    resetTableToAuto(container, table);
    return;
  }
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  event.stopPropagation();
  const widths = currentFixedWidths(table, cols) || measureWidths(table, cols);
  const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
  const next = clamp(Math.round(widths[col]) + (event.key === "ArrowRight" ? step : -step), MIN_COL_WIDTH, MAX_COL_WIDTH);
  if (next === widths[col] && table.classList.contains("is-col-fixed")) return;
  widths[col] = next;
  applyWidths(table, widths);
  persistWidths(container, table, widths);
}

function bindEvents(container) {
  if (container[BOUND]) return;
  container[BOUND] = true;
  container.addEventListener("pointerdown", onPointerDown);
  container.addEventListener("keydown", onKeyDown);
}

export function hydrateMarkdownTables(container, item, options = {}) {
  if (!container) return;
  container.__mdTableItem = item || null;
  container.__mdTableEditable = Boolean(options.editable);
  container.__mdTableOnChange = typeof options.onChange === "function" ? options.onChange : null;
  bindEvents(container);

  const tables = [...container.querySelectorAll("table")];
  const seenHeaders = new Map();
  for (const table of tables) {
    ensureWrap(table);
    const head = headerRow(table);
    const cells = head ? [...head.cells] : [];
    const cols = cells.length;
    if (!cols) continue;
    const signature = cells.map((cell) => normalizeHeader(cell.textContent)).join("\u001f");
    const occurrence = seenHeaders.get(signature) || 0;
    seenHeaders.set(signature, occurrence + 1);
    const key = `${hashKey(signature)}-${occurrence}`;
    table.dataset.mdTableKey = key;
    table.classList.add("md-table");

    const widths = savedWidthsFor(item, key, cols);
    if (widths) applyWidths(table, widths);
    else if (table.classList.contains("is-col-fixed")) resetTableToAuto({ __mdTableItem: null }, table);

    if (container.__mdTableEditable) {
      for (let i = 0; i < cols; i += 1) {
        const cell = cells[i];
        let handle = cell.querySelector(".md-col-resizer");
        if (!handle) {
          handle = document.createElement("span");
          handle.className = "md-col-resizer";
          handle.dataset.col = String(i);
          handle.setAttribute("role", "separator");
          handle.setAttribute("aria-orientation", "vertical");
          handle.setAttribute("aria-label", `调整第 ${i + 1} 列宽度`);
          handle.title = "拖动调整列宽，双击恢复自动宽度";
          handle.tabIndex = 0;
          cell.append(handle);
        }
        handle.setAttribute("aria-valuemin", String(MIN_COL_WIDTH));
        handle.setAttribute("aria-valuemax", String(MAX_COL_WIDTH));
      }
      paintHandleAria(table, widths);
    }
  }
}