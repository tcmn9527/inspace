/* 阅读态的划线/批注。
 *
 * 锚点不用坐标，也不用 DOM 路径：
 *   - 坐标锚点换个字号、换个窗口宽度就全错位；
 *   - DOM 路径锚点碰上 Markdown 重渲染、电子书换章重建文档就整个碎掉。
 * 所以存「选中原文 + 前后各 30 字上下文 + 一个偏移提示」，
 * 定位时先按偏移在附近找，找不到再按上下文在全文里挑，实在找不到就标「失联」——
 * 宁可显式地告诉用户原文变了，也不要把批注乱贴到别处。
 *
 * 颜色键按 red/yellow/blue/green（红黄蓝绿）排；改版前的 pink 批注读出来归一到 red。
 */

import { createMenuArrow } from "./menu.js";

/* 十种标记色：菜单色板、批注编辑框的圆钮、列表左边的色条都按这个顺序。
   早先存过的 pink 批注仍能读——画高亮和列列表时统一归一成 red。 */
export const NOTE_COLORS = [
  "red", "orange", "yellow", "green", "cyan",
  "blue", "purple", "magenta", "brown", "gray",
];
export const NOTE_COLOR_NAME = {
  red: "红色", orange: "橙色", yellow: "黄色", green: "绿色", cyan: "青色",
  blue: "蓝色", purple: "紫色", magenta: "品红", brown: "棕色", gray: "灰色",
};
/* 标记色的色点：批注列表左边的色条、色板里的圆钮都从这里取，别在两处各写一套色值 */
export const NOTE_DOT = {
  red: "#ff5f57", orange: "#ff9f43", yellow: "#ffd666", green: "#7ed957", cyan: "#4dd8e8",
  blue: "#7aa2ff", purple: "#b18cff", magenta: "#ff79c6", brown: "#c99a6e", gray: "#a0a6b0",
};

/* 存量数据里有 pink（改版前的「粉色」），读的时候并进 red，免得老批注变成透明色条 */
export function noteColor(color) {
  if (color === "pink") return "red";
  return NOTE_COLORS.includes(color) ? color : "yellow";
}

/* 上下文各存 30 字：同一句话在一本书里出现多次时，靠它挑对那一处 */
const CTX = 30;
/* 引文最长留 200 字：批注通常划一句到一段，再长就用上下文兜 */
const QUOTE_MAX = 200;

let seq = 0;
export function noteId() {
  seq += 1;
  return `n${Date.now().toString(36)}${seq.toString(36)}`;
}

/* 批注的最后修改时间：列表行和浏览框都显示这一个值。
   更新过的取 updated，没更新过就退回 created；没有有效时间戳就空字符串。 */
export function noteTimeLabel(note) {
  const ms = Number(note?.updated) || Number(note?.created) || 0;
  if (ms <= 0) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const now = new Date();
  if (d.getFullYear() === now.getFullYear()) {
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}`;
  }
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}`;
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

/* at/end 都是原文（含空白）下标；匹配串去掉了空白，不能用引文长度去猜 end，
   否则同一句话出现多次时，后面的上下文会从引文中间截起，挑错那一处。 */
function scoreAt(text, at, end, anchor) {
  let score = 0;
  const before = text.slice(Math.max(0, at - CTX), at);
  const after = text.slice(end, end + CTX);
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

/* 匹配用的键：连空白也去掉。折行处在正文里有时留空格、有时不留（HTML 折叠规则），
   引文与正文就只差这一点，去掉空白两边才对齐。map 仍指向原正文下标。 */
function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

function foldKey(text) {
  let out = "";
  const map = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v" || ch === "\u00a0" || ch === "\u3000") continue;
    map.push(i);
    out += ch;
  }
  return { text: out, map };
}

/* 按全文字符位置直接定位：批量生成的目录批注都带精确 pos，正文也是同一刻度摊平的，
   在 pos 处取一小段比对引文即可，O(引文长度)。这是上千条批注不卡死的关键——
   走全文 indexOf 的话每条都要扫一遍十几 MB 的正文。
   正文还没读到 pos、或文件被改动导致 pos 失效时返回 null，交给 locate 的全文搜索兜底。 */
function locateAtPos(text, anchor) {
  const pos = anchor.pos;
  const quote = anchor.quote;
  if (!Number.isFinite(pos) || pos < 0 || pos >= text.length || !quote) return null;
  const span = Math.min(quote.length + 8, text.length - pos);
  const raw = foldKey(text.slice(pos, pos + span));
  const needle = foldKey(quote).text;
  if (!needle || needle.length > raw.text.length) return null;
  if (!raw.text.startsWith(needle)) return null;
  const start = pos + (raw.map[0] ?? 0);
  const last = raw.map[needle.length - 1] ?? (needle.length - 1);
  const end = pos + last + 1;
  return end > start ? { start, end } : null;
}

/* 带 pos 的批注只在「当前已加载段」的估算位置附近找，绝不全篇扫。
   hint 由父层按字节比例换算：{ startPos, endPos } 是这一段在全书 pos 轴上的范围。 */
function locateNearPos(index, anchor, folded, hint) {
  const pos = Number(anchor.pos);
  if (!Number.isFinite(pos)) return null;
  const span = Math.max(1, hint.endPos - hint.startPos);
  const guessFolded = clamp(((pos - hint.startPos) / span) * folded.text.length, 0, folded.text.length);
  const needle = foldKey(anchor.quote).text;
  if (!needle) return null;
  const radius = Math.max(4000, needle.length * 4);
  const from = Math.max(0, Math.floor(guessFolded - radius));
  const to = Math.min(folded.text.length, Math.ceil(guessFolded + radius + needle.length));
  const at = folded.text.slice(from, to).indexOf(needle);
  if (at < 0) return null;
  const best = from + at;
  const start = folded.map[best] ?? -1;
  const endFolded = best + needle.length;
  const end = endFolded < folded.map.length ? folded.map[endFolded] : index.text.length;
  return start >= 0 && end > start ? { start, end } : null;
}

/* 返回 { start, end } 或 null。先整段引文，再退化到引文首尾片段。 */
export function locate(index, anchor, preFolded, hint) {
  if (!index || !anchor?.quote) return null;
  const text = index.text;
  const atPos = locateAtPos(text, anchor);
  if (atPos) return atPos;
  /* 纯文本分块：pos 是全书字符量级，index.text 只是当前加载段。
     父层给了段范围时，先按范围把 pos 折到段内，只做局部搜索。
     这一步挡住「上千条批注 × 全文 indexOf」的卡死路径。 */
  if (hint && Number.isFinite(anchor.pos) && Number(anchor.chapter) < 0) {
    if (anchor.pos < hint.startPos - 64 || anchor.pos > hint.endPos + 64) return null;
    const folded = preFolded || foldKey(text);
    return locateNearPos(index, anchor, folded, hint);
  }
  /* 纯文本文件是从头往后逐块读的，正文永远是全文的一个前缀。带精确 pos 的批注
     若 pos 还落在已加载范围之外，那段正文根本没进来，全文搜索也找不到——
     直接判未命中，省掉上千条目录批注每条扫一遍已加载正文的开销（滚动读到后会重新画）。
     ebook 的 pos 是章节内偏移、正文会整章替换，不能套这条规则，故只看 chapter < 0 的纯文本。 */
  if (Number.isFinite(anchor.pos) && anchor.pos >= text.length && Number(anchor.chapter) < 0) {
    return null;
  }
  const attempts = [{ quote: anchor.quote, mode: "full" }];
  if (anchor.quote.length > 60) {
    attempts.push({ quote: anchor.quote.slice(0, 60), mode: "head" });
    attempts.push({ quote: anchor.quote.slice(-60), mode: "tail" });
  }
  /* 匹配在「去掉空白」的正文上做：电子书每换一章都会重新拼一遍正文，
     块与块之间、折行处的空格留不留只是排版差异，字还是那些字，不能因此判成原文已变。
     preFolded 让 paint 一次折好正文后给上千条批注复用，不必每条重折一遍全文。 */
  const folded = preFolded || foldKey(text);
  for (const attempt of attempts) {
    const needle = foldKey(attempt.quote).text;
    if (!needle) continue;
    const hits = [];
    let at = folded.text.indexOf(needle);
    while (at >= 0 && hits.length < 200) {
      hits.push(at);
      at = folded.text.indexOf(needle, at + 1);
    }
    if (!hits.length) continue;
    let best = hits[0];
    if (hits.length > 1) {
      let bestScore = -Infinity;
      for (const hit of hits) {
        /* 评分按原正文（含空白）的上下文算，偏移提示才对得上 */
        const at = folded.map[hit] ?? hit;
        const after = hit + needle.length;
        const end = after < folded.map.length ? folded.map[after] : text.length;
        const s = scoreAt(text, at, end, anchor);
        if (s > bestScore) { bestScore = s; best = hit; }
      }
    }
    /* 折叠后的下标换回原正文下标，rangeAt 才切得准 */
    const start = folded.map[best] ?? -1;
    const endFolded = best + needle.length;
    /* 末尾是最后几个字时，end 要覆盖到原正文的结尾 */
    const end = endFolded < folded.map.length ? folded.map[endFolded] : text.length;
    if (start < 0 || end <= start) continue;
    /* 退化匹配：片段只用来定位，高亮范围按原引文长度向另一侧补足 */
    if (attempt.mode === "full") return { start, end };
    if (attempt.mode === "head") return { start, end: Math.min(text.length, start + anchor.quote.length) };
    return { start: Math.max(0, end - anchor.quote.length), end };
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
  /* 旧版只注册了 pink 的批注没重画就直接清掉，不然会在正文上留一块摘不掉的高亮 */
  CSS.highlights.delete("note-pink");
}

/* 按颜色分桶注册：一批同色批注共用一条 Highlight，样式只需给每种颜色写一条 ::highlight。
   返回 Map<id, {range, start, end}> 供点击命中与跳转使用，以及定位失败的 id。 */
export function paint(root, notes, hint) {
  const painted = new Map();
  const missing = [];
  if (!root || !notes?.length) {
    clearPaint();
    return { painted, missing };
  }
  const index = textIndex(root);
  if (!supported()) return { painted, missing: notes.map((n) => n.id) };
  /* 正文只折一次：一部长篇上千条批注，每条都 foldKey(全文) 会卡死主线程。
     这里折好一次传给每条 locate 复用，复杂度从 O(条数 × 全文) 降到 O(全文 + 条数 × 引文)。 */
  const folded = foldKey(index.text);
  const buckets = new Map();
  for (const note of notes) {
    // quote 存在 note 顶层，anchor 里只有 prefix/suffix/pos，两处都要看
    const hit = locate(
      index,
      Object.assign({}, note.anchor || {}, { quote: note.anchor?.quote || note.quote || "" }),
      folded,
      hint,
    );
    const range = hit ? rangeAt(index, hit.start, hit.end) : null;
    if (!range) {
      missing.push(note.id);
      continue;
    }
    painted.set(note.id, { range, start: hit.start, end: hit.end });
    const color = noteColor(note.color);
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

/* 一颗粒子：SVG 圆，填色由 --note-dot 给。
   用 SVG 而不是 div，是让它和菜单里其他图标一样按 currentColor/viewBox 缩放。
   asRow=true 时给「标记」二级菜单用：仍是菜单项按钮，但只放圆点、不放文字，
   颜色名退到 title/aria-label，十颗色点排成 5×2 的紧凑网格。 */
export function colorDot(color, asRow = false) {
  const dot = document.createElement("button");
  dot.type = "button";
  dot.className = asRow ? "reader-note-menu-item reader-note-color-row" : "reader-note-swatch";
  dot.dataset.color = color;
  dot.style.setProperty("--note-dot", NOTE_DOT[color]);
  dot.title = NOTE_COLOR_NAME[color];
  dot.setAttribute("aria-label", NOTE_COLOR_NAME[color]);
  dot.innerHTML =
    '<svg class="reader-note-color-dot" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">' +
    '<circle cx="7" cy="7" r="6" fill="currentColor" stroke="rgba(0,0,0,.22)" stroke-width="1"/></svg>';
  return dot;
}

/* 批注编辑框里的小圆钮：十颗色点，当前色带环 */
export function fillSwatches(host, current) {
  if (!host) return;
  host.textContent = "";
  const now = noteColor(current);
  for (const color of NOTE_COLORS) host.append(colorDot(color));
  markSwatch(host, now);
}

/* 「标记」的二级菜单：十颗纯色圆点，5×2 网格，颜色名只留在悬浮提示里 */
export function fillColorRows(host, current) {
  if (!host) return;
  host.textContent = "";
  const now = noteColor(current);
  for (const color of NOTE_COLORS) host.append(colorDot(color, true));
  markSwatch(host, now);
}

/* 只挪「哪个色是选中」的标记，不重建节点：打开编辑框、切颜色时反复调用。
    圆钮和二级菜单的行是同一种语义，按 data-color 找即可。 */
export function markSwatch(host, current) {
  if (!host) return;
  const now = noteColor(current);
  for (const dot of host.querySelectorAll("[data-color]")) {
    const on = dot.dataset.color === now;
    dot.classList.toggle("is-on", on);
    dot.setAttribute("aria-pressed", on ? "true" : "false");
  }
}

/* 选区菜单：标记 / 复制 / 批注。
   「标记」是二级入口——点它把十颗色点铺到旁边的 .reader-note-mark-menu 里，
   和画布右键菜单的二级一样向右弹，而不是把整个菜单换成色板。 */
export function makeBubble() {
  const el = document.createElement("div");
  el.className = "reader-note-pop";
  el.hidden = true;
  el.innerHTML = `
    <div class="reader-note-items" role="menu">
      <button type="button" class="reader-note-menu-item has-trailing" data-act="mark" aria-haspopup="menu" aria-expanded="false">
        <span>标记</span>
      </button>
      <button type="button" class="reader-note-menu-item" data-act="copy"><span>复制</span></button>
      <button type="button" class="reader-note-menu-item" data-act="annotate"><span>批注</span></button>
    </div>
    <!-- 浏览态：点正文里已批注的文字时只显示这条批注的内容，没有任何按钮；
         在它上面双击才切成下面的编辑表单。 -->
    <div class="reader-note-view" hidden title="双击编辑">
      <div class="reader-note-view-text"></div>
      <div class="reader-note-view-time" hidden></div>
    </div>
    <form class="reader-note-form" hidden>
      <div class="reader-note-form-head">
        <span class="reader-note-form-title">批注</span>
        <button class="reader-note-close" type="button" aria-label="关闭">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
          </svg>
        </button>
      </div>
      <textarea class="reader-note-input" rows="3" placeholder="写点什么…" title="Ctrl+Enter 保存 · Esc 取消"></textarea>
      <div class="reader-note-form-foot">
        <div class="reader-note-swatches" role="radiogroup" aria-label="批注颜色"></div>
        <div class="reader-note-form-actions">
          <button type="submit" class="reader-note-save">保存</button>
        </div>
      </div>
    </form>`;
  /* 底栏一行装完：色点贴左，保存贴右。
     删除只在左侧批注列表的右键菜单里提供，编辑框内不放删除入口。 */
  /* 「标记」行尾的展开箭头直接借右键菜单那一枚，免得两处 chevron 粗细不一致 */
  el.querySelector(".reader-note-menu-item.has-trailing").append(createMenuArrow());
  /* 编辑态的缩放把手贴在弹框边框上，不占内容区；默认隐藏，只有表单展开时显示。
     八个方向都给，用户拖边框任意一处都能改大小。 */
  for (const dir of ["n", "s", "w", "e", "nw", "ne", "sw", "se"]) {
    const handle = document.createElement("div");
    handle.className = "reader-note-resize";
    handle.dataset.dir = dir;
    handle.setAttribute("aria-hidden", "true");
    el.append(handle);
  }
  return el;
}

/* 菜单摆在选区下方（右键菜单的惯常位置）：选区底边往下 6px，左对齐。
   贴边时往里让，保证整块落在可视区里。
   坐标一律相对 offsetParent 算：气泡是阅读层里的 absolute 定位，不跟画布缩放跑。 */
export function placeBubble(el, rect, host) {
  el.hidden = false;
  el.style.left = "0px";
  el.style.top = "0px";
  const box = el.getBoundingClientRect();
  /* 别拿 parentElement 顶替 offsetParent：两者不是同一个元素时位置会整体偏移，
     贴边的菜单还会被推出可视区（表现为整块看不见） */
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
  let left = r.left;
  left = Math.max(minLeft, Math.min(left, Math.max(minLeft, maxLeft)));
  /* 菜单在最下面一行展开时，上方放不下就翻到选区上面；都放不下才压到可视区内 */
  let top = (r.bottom ?? r.top) + 6;
  if (top + box.height > Math.min(base.bottom, hostBox.bottom) - 8) {
    const above = r.top - box.height - 6;
    top = above >= minTop ? above : Math.max(minTop, maxTop);
  }
  el.style.left = `${Math.round(left - base.left)}px`;
  el.style.top = `${Math.round(top - base.top)}px`;
}

/* 「标记」的二级菜单：和一级菜单同一个形状（竖排菜单行），贴在「标记」这一行的右边。
   挂在阅读层根上，不放进气泡里——气泡要跟着选区收起来，二级菜单得留着等用户选色。
   回调在选择闭合之后再跑（菜单已经收掉），调用方不必再自己关一遍。 */
export function openMarkMenu(anchorEl, current, onPick) {
  const row = anchorEl?.getBoundingClientRect();
  if (!row?.width) return null;
  closeMarkMenu();
  const menu = document.createElement("div");
  menu.className = "ctx-menu reader-note-mark-menu";
  menu.setAttribute("role", "menu");
  const box = document.createElement("div");
  box.className = "reader-note-items";
  box.setAttribute("role", "radiogroup");
  box.setAttribute("aria-label", "标记颜色");
  fillColorRows(box, current);
  menu.append(box);
  /* 先落位再量尺寸：display:none 的节点 offsetWidth 是 0，
     按 0 宽算出来的 left 会把菜单整个推到可视区外（只剩一条边露出来）。
     这里用不可见但已布局的状态量一次，再摆位置。
     挂到阅读层根（.reader-root）上，而不是气泡内部：气泡自己 overflow:hidden，
     二级菜单会被裁掉；而且气泡是个 absolute 盒子，混用两套坐标系会把菜单拖回左边。 */
  menu.style.position = "fixed";
  menu.style.left = "0px";
  menu.style.top = "0px";
  menu.style.visibility = "hidden";
  const host = anchorEl?.closest(".reader-root") || document.body;
  host.append(menu);
  markMenuEl = menu;
  /* 视口坐标系：fixed 定位直接对 viewport 摆，row 也是视口坐标，不再加减 offsetParent。
     横向基准取一级菜单的**外框**（气泡本身），而不是行：行右边还隔着一圈内边距，
     按 row.right 算会让二级贴着气泡边、缝被吃掉。跟画布右键菜单 placePanel 同一套几何。 */
  const anchorBox = (anchorEl?.closest(".reader-note-pop") || anchorEl)?.getBoundingClientRect() || row;
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  /* 默认离一级菜单外框 6px；右边放不下就翻到左边；两边都放不下才压回可视区内 */
  let left = anchorBox.right + 4;
  if (left + w > vw - 8) left = anchorBox.left - w - 4;  if (left < 8) left = Math.max(8, vw - w - 8);
  /* 顶边跟一级菜单的边框外侧对齐（行顶各减去 4px 内边距 + 1px 描边），
     和画布右键菜单的二级是同一个观感：两列上沿齐平，不是压在行上 */
  let top = row.top - 5;
  top = Math.max(8, Math.min(top, vh - h - 8));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  menu.style.visibility = "";
  menu.addEventListener("pointerdown", (e) => e.stopPropagation());
  menu.addEventListener("click", (e) => {
    const dot = e.target.closest("[data-color]");
    if (!dot) return;
    e.stopPropagation();
    const color = dot.dataset.color;
    closeMarkMenu();
    onPick?.(color);
  });
  return menu;
}

let markMenuEl = null;

export function markMenu() {
  return markMenuEl;
}

export function closeMarkMenu() {
  if (!markMenuEl) return;
  markMenuEl.remove();
  markMenuEl = null;
}

/* ---------- 左栏批注列表 ---------- */

/* painted 的三种取值各有含义，别混：
   Map      —— 已经量过了，Map 里没有的那条才算「原文已变」；
   null / undefined —— 还没有结果（EPUB 刚进阅读态、帧还没回报），一律不标；
   传进来就用，不做真假判断——空 Map 本身就是「一条都没画上」。 */
export function renderNoteList(listEl, emptyEl, notes, painted, activeId, lostLabel = "原文已变") {
  if (!listEl) return;
  if (emptyEl) emptyEl.hidden = notes.length > 0;
  /* 增量更新：跨章跳转会让帧重画并回执一次，这里若整表 textContent="" 重建，
     用户就会看到列表闪一下。按 id 复用行，只在内容/状态真变了时才改节点。 */
  const existing = new Map();
  for (const child of listEl.children) {
    if (child.dataset?.id) existing.set(child.dataset.id, child);
  }
  let at = 0;
  for (const note of notes) {
    const lost = painted instanceof Map && !painted.has(note.id);
    let row = existing.get(note.id);
    if (row) existing.delete(note.id);
    else {
      row = document.createElement("button");
      row.type = "button";
      row.className = "reader-note-row";
      row.dataset.id = note.id;
    }
    row.dataset.color = noteColor(note.color);
    row.classList.toggle("is-lost", lost);
    row.classList.toggle("has-text", Boolean(note.text));
    row.classList.toggle("is-active", Boolean(activeId) && note.id === activeId);
    /* 列表主角是批注：有文字时批注在上、更深更大；原文退成下面的浅色小字。
       只有标记没有文字时，原文仍是唯一内容，保持原来的主视觉。 */
    let body = row.querySelector(".reader-note-text");
    if (note.text) {
      if (!body) {
        body = document.createElement("span");
        body.className = "reader-note-text";
        row.prepend(body);
      }
      if (body.textContent !== note.text) body.textContent = note.text;
    } else if (body) body.remove();
    let quote = row.querySelector(".reader-note-quote");
    if (!quote) {
      quote = document.createElement("span");
      quote.className = "reader-note-quote";
      row.append(quote);
    }
    if (quote.textContent !== note.quote) quote.textContent = note.quote;
    const timeLabel = noteTimeLabel(note);
    let time = row.querySelector(".reader-note-time");
    if (timeLabel) {
      if (!time) {
        time = document.createElement("span");
        time.className = "reader-note-time";
        row.append(time);
      }
      if (time.textContent !== timeLabel) time.textContent = timeLabel;
    } else if (time) time.remove();
    let tag = row.querySelector(".reader-note-lost");
    if (lost) {
      if (!tag) {
        tag = document.createElement("span");
        tag.className = "reader-note-lost";
        tag.textContent = lostLabel;
        row.append(tag);
      }
    } else if (tag) tag.remove();
    if (listEl.children[at] !== row) listEl.insertBefore(row, listEl.children[at] || null);
    at += 1;
  }
  for (const stale of existing.values()) stale.remove();
}
