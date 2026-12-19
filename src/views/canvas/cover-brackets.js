/* 封面预制装饰「穿边护角」的矢量层（方案 A）。
 *
 * 为什么不在封面位图里画：位图是固定 400×560 的死图，而面板圆角由 CSS
 * 按 item.radius（px）实时裁切、还会被拖拽改尺寸。护角要一直贴着面板轮廓，
 * 只能跟着面板的实时几何走 —— 所以把护角挪到卡片上的一层 SVG：
 *
 *   - 直角面板（radius 0）：外线贴边、内线退一段的尖角 L（miter 直角）
 *   - 圆角面板（radius R）：外线沿面板圆角同心内缩成圆弧、再顺直臂继续
 *     （圆心 (R,R) 与面板圆角重合，弧半径 = R - 线中心内缩量）；更淡的内线同理
 *
 * 何时显示：coverFrameBracket(item) 有值才画（当前是带 frame 装饰的预设封面）。
 * 由 dom-sync 在同步圆角 / 尺寸时调用（syncCoverBrackets），换预设时卡片会重建再挂。
 */
import { coverFrameBracket } from "./cover.js";

const NS = "http://www.w3.org/2000/svg";

/* 左上角护角片段：内缩 s、圆弧半径 r、臂长 a。
   r = 0 时就是尖角 L；r > 0 时从直臂经 90° 圆弧到竖臂（与面板圆角同心）。
   其余三个角用镜像变换复用同一条路径。 */
function cornerFragment(W, H, s, r, a) {
  const f = (n) => Number(n.toFixed(2));
  const rx = Math.min(W / 2, s + r + a);
  const ry = Math.min(H / 2, s + r + a);
  if (r < 0.01) {
    return `M ${f(rx)} ${f(s)} L ${f(s)} ${f(s)} L ${f(s)} ${f(ry)}`;
  }
  return `M ${f(rx)} ${f(s)} L ${f(s + r)} ${f(s)} A ${f(r)} ${f(r)} 0 0 0 ${f(s)} ${f(s + r)} L ${f(s)} ${f(ry)}`;
}

function draw(svg, W, H, R) {
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.textContent = "";
  const base = Math.min(W, H);
  const lw = Math.max(1.4, base * 0.012);
  const arm = base * 0.105;
  const gap = base * 0.022;
  /* 圆角按 CSS 的夹法收住（超过短边一半就按半宽/半高算），保证和 border-radius 一致 */
  const Rc = Math.min(Math.max(0, R), W / 2, H / 2);
  const passes = [
    { s: lw / 2, r: Math.max(0, Rc - lw / 2), a: arm, w: lw, op: 0.92 },
    { s: lw / 2 + gap, r: Math.max(0, Rc - (lw / 2 + gap)), a: arm * 0.62, w: lw * 0.55, op: 0.34 },
  ];

  for (const pass of passes) {
    const d = cornerFragment(W, H, pass.s, pass.r, pass.a);
    const g = document.createElementNS(NS, "g");
    g.setAttribute("fill", "none");
    g.setAttribute("stroke", "var(--cover-acc, #fff)");
    g.setAttribute("stroke-opacity", String(pass.op));
    g.setAttribute("stroke-width", String(pass.w));
    g.setAttribute("stroke-linejoin", "miter");
    g.setAttribute("stroke-linecap", "butt");
    const mirrors = [
      "",
      `translate(${W} 0) scale(-1 1)`,
      `translate(0 ${H}) scale(1 -1)`,
      `translate(${W} ${H}) scale(-1 -1)`,
    ];
    for (const tr of mirrors) {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      if (tr) p.setAttribute("transform", tr);
      g.append(p);
    }
    svg.append(g);
  }
}

function layerOf(card) {
  return card.querySelector(":scope > .cover-brackets");
}

function paintNow(card, item) {
  const W = card.clientWidth;
  const H = card.clientHeight;
  /* 还没挂进文档 / 尺寸为 0：先不建层，挂载后 syncItemElement 会带着真实尺寸再来一次 */
  if (W < 8 || H < 8) return;
  let svg = layerOf(card);
  if (!svg) {
    svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "cover-brackets");
    svg.setAttribute("aria-hidden", "true");
    const meta = card.querySelector(".canvas-cover-meta, .canvas-media-cover-meta");
    card.insertBefore(svg, meta || null);
  }
  const R = Math.max(0, Number(item.radius) || 0);
  const sig = `${W}|${H}|${R}`;
  if (svg.__sig === sig) return;
  svg.__sig = sig;
  draw(svg, W, H, R);
}

/* 卡片同步圆角 / 尺寸 / 预设后调用：按 item 当前状态挂上、重画或摘掉护角层。
   去重键不含像素尺寸读取（拖动移动时这串不变，不强制一次 layout）；
   尺寸变化由 item.w / item.h 变化驱动重画。 */
export function syncCoverBrackets(card, item) {
  if (!card || !item) return;
  const info = coverFrameBracket(item);
  const R = Math.max(0, Number(item.radius) || 0);
  const want = info
    ? `${item.id}|${item.coverPreset || ""}|${R}|${Number(item.w) || 0}|${Number(item.h) || 0}`
    : "";
  if (card.__bracketWant === want) {
    /* 已经算过这一轮：没护角的直接走（拖动移动时不碰 DOM）；有护角且层在就不用重画，
       层不在说明首次调用时卡片还没挂进文档，下面会按真实尺寸补画 */
    if (!info || layerOf(card)) return;
  }
  if (!info) {
    card.__bracketWant = "";
    layerOf(card)?.remove();
    card.style.removeProperty("--cover-acc");
    return;
  }
  /* 先记 want 再画：首次调用若还没挂进文档（clientWidth=0），层不会建，
     挂载后 syncItemElement 再调时因为没有层会重试 */
  card.__bracketWant = want;
  card.style.setProperty("--cover-acc", info.acc);
  paintNow(card, item);
}
