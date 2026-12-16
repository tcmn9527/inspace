/* 从 canvas.js 拆出：layout */

import { current, findItem, isContainer, itemBounds, itemEls, moveMembers, scheduleItemsSave, selectedIds, syncItemElement, updateSelection } from "../canvas.js";
import { clampXToPage } from "./page-width.js";

/* ---------- 排版撤销栈 ----------
   只记「对齐/等距/整理」这类批量挪位的前后坐标。删除不进这个栈（删块会连带删
   独立文件，不可逆），复制/锁定也不进——它们不改位置，撤销语义会让人困惑。
   一步记录 = 本次实际移动的那几块在动前/动后的 {id,x,y,x2,y2}，撤销只还原这些块，
   不会把期间别的操作（比如键盘微调）一起回滚。 */
const HISTORY_LIMIT = 60;
/* 每个画布各存一份，切来切去不会互相污染，也不会因为在对的画布按一次撤销
   就把别的画布的历史清掉。key 是画布 meta.id。 */
const histories = new Map();

function stacks() {
  const key = current?.meta?.id;
  if (!key) return null;
  let entry = histories.get(key);
  if (!entry) {
    entry = { undo: [], redo: [] };
    histories.set(key, entry);
  }
  return entry;
}

function positionOf(item) {
  return { id: item.id, x: item.x, y: item.y, x2: item.x2, y2: item.y2 };
}

function pushHistory(before, after) {
  const h = stacks();
  if (!h) return;
  h.undo.push({ before, after });
  if (h.undo.length > HISTORY_LIMIT) h.undo.shift();
  h.redo.length = 0;
}

/* 把一份位置快照写回块和它的 DOM。线/箭头要连终点一起还原，和 shiftItem 对称。 */
function applyPositions(snapshot) {
  for (const pos of snapshot) {
    const item = findItem(pos.id);
    if (!item) continue;
    item.x = pos.x;
    item.y = pos.y;
    if (item.type === "line" || item.type === "arrow") {
      item.x2 = pos.x2;
      item.y2 = pos.y2;
    }
    const el = itemEls.get(pos.id);
    if (el) syncItemElement(el, item);
  }
  updateSelection();
  scheduleItemsSave();
}

export function canUndoLayout() {
  return Boolean(stacks()?.undo.length);
}

export function canRedoLayout() {
  return Boolean(stacks()?.redo.length);
}

export function undoLayout() {
  const h = stacks();
  const step = h?.undo.pop();
  if (!step) return false;
  applyPositions(step.before);
  h.redo.push(step);
  return true;
}

export function redoLayout() {
  const h = stacks();
  const step = h?.redo.pop();
  if (!step) return false;
  applyPositions(step.after);
  h.undo.push(step);
  return true;
}

/* ---------- 批量排版 ---------- */

/* 能参与排版的那几块：选中、有 DOM、没锁。
   锁住的块如果跟着动，那就等于绕过锁定了，所以一律跳过 */
export function editableSelection() {
  const out = [];
  for (const id of selectedIds) {
    const item = findItem(id);
    const el = itemEls.get(id);
    if (!item || !el || item.locked) continue;
    out.push({ item, el });
  }
  return out;
}

/* 平移一块。直线和箭头要连终点一起挪，不然框走了线还钉在原地 */
export function shiftItem(item, dx, dy) {
  /* 对齐/分布/整理也会改 x，统一夹回页内 */
  item.x += dx;
  clampXToPage(item);
  item.y += dy;
  if (item.type === "line" || item.type === "arrow") {
    item.x2 += dx;
    item.y2 += dy;
  }
}

export const TIDY_GAP = 32;

export function applyLayout(entries, target) {
  /* 只在实际有块挪动时记一步：对齐本来就齐的操作不该往撤销栈里塞空步骤 */
  const before = entries.map((e) => positionOf(e.item));
  let moved = false;
  entries.forEach((entry, index) => {
    const to = target(entry, index);
    const dx = to.x - entry.b.x;
    const dy = to.y - entry.b.y;
    if (!dx && !dy) return;
    shiftItem(entry.item, dx, dy);
    syncItemElement(entry.el, entry.item);
    moved = true;
  });
  if (!moved) return;
  pushHistory(before, entries.map((e) => positionOf(e.item)));
  updateSelection();
  scheduleItemsSave();
}

/* 六种对齐：以选区的外接框为基准。bounds 是先算好的一轮，
   边挪边算会让后面的块对角到已经动过的位置上 */
export function alignSelected(mode) {
  const list = editableSelection();
  if (list.length < 2) return;
  const entries = list.map(({ item, el }) => ({ item, el, b: itemBounds(item, el) }));
  const left = Math.min(...entries.map((e) => e.b.x));
  const top = Math.min(...entries.map((e) => e.b.y));
  const right = Math.max(...entries.map((e) => e.b.x + e.b.w));
  const bottom = Math.max(...entries.map((e) => e.b.y + e.b.h));
  applyLayout(entries, (entry) => {
    const b = entry.b;
    if (mode === "left") return { x: left, y: b.y };
    if (mode === "right") return { x: right - b.w, y: b.y };
    if (mode === "center-h") return { x: (left + right) / 2 - b.w / 2, y: b.y };
    if (mode === "top") return { x: b.x, y: top };
    if (mode === "bottom") return { x: b.x, y: bottom - b.h };
    return { x: b.x, y: (top + bottom) / 2 - b.h / 2 };
  });
}

/* 等距分布：首尾两块钉住，中间的按中心点均匀散开。
   用中心而不是左边，是因为大小不一时左边对齐看着更歪 */
export function distributeSelected(axis) {
  const list = editableSelection();
  if (list.length < 3) return;
  const entries = list
    .map(({ item, el }) => ({ item, el, b: itemBounds(item, el) }))
    .sort((a, z) => (axis === "x" ? a.b.x - z.b.x : a.b.y - z.b.y));
  const centerOf = (b) => (axis === "x" ? b.x + b.w / 2 : b.y + b.h / 2);
  const first = centerOf(entries[0].b);
  const last = centerOf(entries[entries.length - 1].b);
  const step = (last - first) / (entries.length - 1);
  applyLayout(entries, (entry, index) => {
    const delta = first + step * index - centerOf(entry.b);
    return axis === "x"
      ? { x: entry.b.x + delta, y: entry.b.y }
      : { x: entry.b.x, y: entry.b.y + delta };
  });
}

/* 整理成网格：按现在的阅读顺序（先上下后左右）重排成接近正方形的阵列。
   AI 批量铺完东西之后最需要这一下——它摆的坐标经常疏密不均 */
export function tidySelected() {
  const list = editableSelection();
  if (list.length < 2) return;
  const entries = list
    .map(({ item, el }) => ({ item, el, b: itemBounds(item, el) }))
    .sort((a, z) => a.b.y - z.b.y || a.b.x - z.b.x);
  const originX = Math.min(...entries.map((e) => e.b.x));
  const originY = Math.min(...entries.map((e) => e.b.y));
  const colW = Math.max(...entries.map((e) => e.b.w)) + TIDY_GAP;
  const rowH = Math.max(...entries.map((e) => e.b.h)) + TIDY_GAP;
  const cols = Math.max(1, Math.round(Math.sqrt(entries.length)));
  applyLayout(entries, (entry, index) => ({
    x: originX + (index % cols) * colW,
    y: originY + Math.floor(index / cols) * rowH,
  }));
}

/* 这一拖要带上的块：单选就它自己，多选把集合里每个都带上，各记各的起点。
   直线/箭头另记 x2/y2，不然框动了线不动。
   拖的是容器（编成分组的矩形）时，框里那些块跟着一起走。 */
export function moveGroup() {
  const group = [];
  const seen = new Set();
  const push = (id, asMember = false) => {
    if (seen.has(id)) return;
    const item = findItem(id);
    const el = itemEls.get(id);
    /* 锁只拦「直接拖它」；容器搬家时框里的锁定块照样跟着走 */
    if (!item || !el || (item.locked && !asMember)) return;
    seen.add(id);
    group.push({ item, el, origin: { x: item.x, y: item.y, x2: item.x2, y2: item.y2 } });
  };
  for (const id of selectedIds) push(id);
  for (const id of selectedIds) {
    const container = findItem(id);
    if (!container || !isContainer(container)) continue;
    for (const child of moveMembers(container, seen)) push(child.id, true);
  }
  return group;
}
