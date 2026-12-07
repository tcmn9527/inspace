/* 阅读态的划线/批注。
 *
 * 锚点不用坐标，也不用 DOM 路径：
 *   - 坐标锚点换个字号、换个窗口宽度就全错位；
 *   - DOM 路径锚点碰上 Markdown 重渲染、电子书换章重建文档就整个碎掉。
 * 所以存「选中原文 + 前后各 30 字上下文 + 一个偏移提示」，
 * 定位时先按偏移在附近找，找不到再按上下文在全文里挑，实在找不到就标「失联」——
 * 宁可显式地告诉用户原文变了，也不要把批注乱贴到别处。
 */

export const NOTE_COLORS = ["yellow", "green", "blue", "pink"];
export const NOTE_COLOR_NAME = { yellow: "黄色", green: "绿色", blue: "蓝色", pink: "粉色" };

/* 上下文各存 30 字：同一句话在一本书里出现多次时，靠它挑对那一处 */
const CTX = 30;
/* 引文最长留 200 字：批注通常划一句到一段，再长就用上下文兜 */
const QUOTE_MAX = 200;

let seq = 0;
export function noteId() {
  seq += 1;
  return `n${Date.now().toString(36)}${seq.toString(36)}`;
}

/* 块上的批注数组：字段不认识就跳过，别因为一条坏数据整本书打不开 */
export function notesOf(item) {
  const list = Array.isArray(item?.notes) ? item.notes : [];
  return list.filter(
    (n) => n && typeof n === "object" && typeof n.quote === "string" && n.quote.length > 0,
  );
}

/* ---------- 文本索引：把一段 DOM 的文字摊平，节点位置 <-> 全局偏移 ---------- */

export function textIndex(root) {
  const nodes = [];
  let text = "";
  if (!root) return { text, nodes };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
    const value = cur.nodeValue || "";
    if (!value) continue;
    /* <style>/<script> 里的字不是正文，混进来会让字偏移和用户看到的对不上 */
    const tag = cur.parentElement?.tagName;
    if (tag === "STYLE" || tag === "SCRIPT" || tag === "NOSCRIPT" || tag === "TITLE") continue;
    nodes.push({ node: cur, start: text.length, end: text.length + value.length });
    text += value;
  }
  return { text, nodes };
}

export function offsetOf(index, node, offset) {
  if (!index || !node) return -1;
  /* 元素节点（比如先点容器再扩选）折算成「第一个文本子节点的开头」 */
  if (node.nodeType !== 3) {
    const first = node.childNodes?.[offset] || node.firstChild;
    if (first && first.nodeType === 3) node = first;
    else return -1;
    offset = 0;
  }
  for (const item of index.nodes) {
    if (item.node === node) return item.start + Math.min(offset, item.end - item.start);
  }
  return -1;
}

export function rangeAt(index, start, end) {
  if (!index || start < 0 || end <= start) return null;
  let from = null;
  let to = null;
  for (const item of index.nodes) {
    if (!from && start >= item.start && start < item.end) from = { node: item.node, off: start - item.start };
    if (end > item.start && end <= item.end) to = { node: item.node, off: end - item.start };
    if (from && to) break;
  }
  if (!from || !to) return null;
  const range = document.createRange();
  try {
    range.setStart(from.node, from.off);
    range.setEnd(to.node, to.off);
  } catch {
    return null;
  }
  return range;
}

/* ---------- 选区 -> 锚点 ---------- */

export function captureSelection(index, sel) {
  if (!index || !sel || !sel.rangeCount) return null;
  const raw = String(sel.toString() || "");
  if (!raw.trim()) return null;
  const range = sel.getRangeAt(0);
  const start0 = offsetOf(index, range.startContainer, range.startOffset);
  const end0 = offsetOf(index, range.endContainer, range.endOffset);
  let start = start0;
  let end = end0;
  /* 选区两头的空白不算内容，否则引文永远对不上 */
  if (start >= 0 && end > start) {
    const slice = index.text.slice(start, end);
    const lead = slice.length - slice.trimStart().length;
    start += lead;
    end -= slice.length - slice.trimEnd().length;
  }
  if (start < 0 || end <= start) return null;
  let quote = index.text.slice(start, end);
  if (quote.length > QUOTE_MAX) {
    quote = quote.slice(0, QUOTE_MAX);
    end = start + QUOTE_MAX;
  }
  return {
    quote,
    prefix: index.text.slice(Math.max(0, start - CTX), start),
    suffix: index.text.slice(end, end + CTX),
    pos: start,
    rect: range.getBoundingClientRect(),
  };
}

/* ---------- 锚点 -> 位置 ---------- */

function scoreAt(text, at, anchor) {
  let score = 0;
  const before = text.slice(Math.max(0, at - CTX), at);
  const after = text.slice(at + anchor.quote.length, at + anchor.quote.length + CTX);
  if (anchor.prefix) score += commonTail(before, anchor.prefix) * 2;
  if (anchor.suffix) score += commonHead(after, anchor.suffix) * 2;
  score -= Math.min(2000, Math.abs((anchor.pos || 0) - at)) / 200;
  return score;
}

function commonTail(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
}

function commonHead(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

/* 返回 { start, end } 或 null。先整段引文，再退化到引文首尾片段。 */
export function locate(index, anchor) {
  if (!index || !anchor?.quote) return null;
  const text = index.text;
  const attempts = [{ quote: anchor.quote, mode: "full" }];
  if (anchor.quote.length > 60) {
    attempts.push({ quote: anchor.quote.slice(0, 60), mode: "head" });
    attempts.push({ quote: anchor.quote.slice(-60), mode: "tail" });
  }
  for (const attempt of attempts) {
    const hits = [];
    let at = text.indexOf(attempt.quote);
    while (at >= 0 && hits.length < 200) {
      hits.push(at);
      at = text.indexOf(attempt.quote, at + 1);
    }
    if (!hits.length) continue;
    let best = hits[0];
    if (hits.length > 1) {
      let bestScore = -Infinity;
      for (const hit of hits) {
        const s = scoreAt(text, hit, { ...anchor, quote: attempt.quote });
        if (s > bestScore) { bestScore = s; best = hit; }
      }
    }
    if (attempt.mode === "full") return { start: best, end: best + attempt.quote.length };
    /* 退化匹配：找到片段后按原引文长度向另一侧补足 */
    if (attempt.mode === "head") {
      const end = Math.min(text.length, best + anchor.quote.length);
      return { start: best, end };
    }
    const start = Math.max(0, best + 60 - anchor.quote.length);
    return { start, end: best + 60 };
  }
  return null;
}

/* ---------- 绘制：CSS Custom Highlight API，不往正文里塞节点 ---------- */

function supported() {
  return typeof window.Highlight === "function" && Boolean(window.CSS?.highlights);
}

export function clearPaint() {
  if (!supported()) return;
  for (const color of NOTE_COLORS) CSS.highlights.delete(`note-${color}`);
}

/* 按颜色分桶注册：一批同色批注共用一条 Highlight，样式只需 ::highlight(note-yellow) 四条。
   返回 Map<id, {range, start, end}> 供点击命中与跳转使用，以及定位失败的 id。 */
export function paint(root, notes) {
  const painted = new Map();
  const missing = [];
  if (!root || !notes?.length) {
    clearPaint();
    return { painted, missing };
  }
  const index = textIndex(root);
  if (!supported()) return { painted, missing: notes.map((n) => n.id) };
  const buckets = new Map();
  for (const note of notes) {
    // quote 存在 note 顶层，anchor 里只有 prefix/suffix/pos，两处都要看
    const hit = locate(
      index,
      Object.assign({}, note.anchor || {}, { quote: note.anchor?.quote || note.quote || "" }),
    );
    const range = hit ? rangeAt(index, hit.start, hit.end) : null;
    if (!range) {
      missing.push(note.id);
      continue;
    }
    painted.set(note.id, { range, start: hit.start, end: hit.end });
    const color = NOTE_COLORS.includes(note.color) ? note.color : "yellow";
    let bucket = buckets.get(color);
    if (!bucket) {
      bucket = new Highlight();
      buckets.set(color, bucket);
    }
    bucket.add(range);
  }
  clearPaint();
  for (const [color, bucket] of buckets) CSS.highlights.set(`note-${color}`, bucket);
  return { painted, missing };
}

/* 点在哪儿：折叠选区时用字符偏移找落在哪条批注里 */
export function hitAt(painted, index, node, offset) {
  const at = offsetOf(index, node, offset);
  if (at < 0) return null;
  for (const [id, item] of painted) {
    if (at >= item.start && at < item.end) return id;
  }
  return null;
}

/* ---------- 选区气泡 ---------- */

export function makeBubble() {
  const el = document.createElement("div");
  el.className = "reader-note-pop";
  el.hidden = true;
  el.innerHTML = `
    <div class="reader-note-bar">
      <div class="reader-note-swatches">
        ${NOTE_COLORS.map((c) => `<button type="button" class="reader-note-dot" data-color="${c}" title="标${NOTE_COLOR_NAME[c]}" aria-label="标${NOTE_COLOR_NAME[c]}"></button>`).join("")}
      </div>
      <button type="button" class="reader-note-close" data-act="close" title="关闭" aria-label="关闭">
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.4 2.4 L9.6 9.6 M9.6 2.4 L2.4 9.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </button>
    </div>
    <div class="reader-note-actions">
      <button type="button" class="reader-note-act is-quiet" data-act="copy">复制</button>
      <button type="button" class="reader-note-act is-primary" data-act="annotate">添加批注</button>
    </div>
    <form class="reader-note-form" hidden>
      <textarea class="reader-note-input" rows="3" placeholder="写点什么…" title="Ctrl+Enter 保存 · Esc 取消"></textarea>
      <div class="reader-note-form-foot">
        <button type="button" class="reader-note-del" hidden>删除</button>
        <span class="reader-note-hint">Ctrl+Enter 保存</span>
        <button type="submit" class="reader-note-save">保存</button>
      </div>
    </form>`;
  return el;
}

/* 气泡摆在选区上方，贴边时往下让，别跑出阅读区。
   坐标换算到父容器（阅读层根）里算：它是 absolute 定位，不跟着画布缩放跑。 */
export function placeBubble(el, rect, host) {
  el.hidden = false;
  el.style.left = "0px";
  el.style.top = "0px";
  const box = el.getBoundingClientRect();
  /* 坐标一律相对 offsetParent 算，别拿 parentElement 顶替：两者不是同一个元素时
     位置会整体偏移，贴边的气泡还会被推出可视区（表现为整块看不见） */
  const par = el.offsetParent || el.parentElement;
  const base = par?.getBoundingClientRect() || { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const hostBox = host?.getBoundingClientRect() || base;
  const minLeft = Math.max(base.left, hostBox.left) + 8;
  const maxLeft = Math.min(base.right, hostBox.right) - box.width - 8;
  const minTop = Math.max(base.top, hostBox.top) + 8;
  const maxTop = Math.min(base.bottom, hostBox.bottom) - box.height - 8;
  /* 没给位置就别摆在左上角：落到可视区中间偏上 */
  const r =
    rect && Number.isFinite(rect.left) && Number.isFinite(rect.top)
      ? rect
      : {
          left: hostBox.left + hostBox.width / 2,
          top: hostBox.top + Math.min(160, hostBox.height / 3),
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
        };
  let left = r.left + (r.width || 0) / 2 - box.width / 2;
  left = Math.max(minLeft, Math.min(left, Math.max(minLeft, maxLeft)));
  let top = r.top - box.height - 8;
  if (top < minTop) top = Math.min(Math.max(minTop, maxTop), (r.bottom || r.top) + 8);
  el.style.left = `${Math.round(left - base.left)}px`;
  el.style.top = `${Math.round(top - base.top)}px`;
}

/* ---------- 左栏批注列表 ---------- */

export function renderNoteList(listEl, emptyEl, notes, painted) {
  if (!listEl) return;
  listEl.textContent = "";
  if (emptyEl) emptyEl.hidden = notes.length > 0;
  for (const note of notes) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "reader-note-row";
    row.dataset.id = note.id;
    row.dataset.color = NOTE_COLORS.includes(note.color) ? note.color : "yellow";
    if (painted && !painted.has(note.id)) row.classList.add("is-lost");
    const quote = document.createElement("span");
    quote.className = "reader-note-quote";
    quote.textContent = note.quote;
    row.append(quote);
    if (note.text) {
      const body = document.createElement("span");
      body.className = "reader-note-text";
      body.textContent = note.text;
      row.append(body);
    }
    if (painted && !painted.has(note.id)) {
      const lost = document.createElement("span");
      lost.className = "reader-note-lost";
      lost.textContent = "原文已变";
      row.append(lost);
    }
    listEl.append(row);
  }
}