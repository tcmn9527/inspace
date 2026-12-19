/* 封面直角装饰 4 套方案 demo：同一个页面骨架，按 body[data-scheme] 切换装饰画法。
 * 卡片是严格直角 / 可调圆角的文件面板比例（160×224，5:7）。
 *
 * 方案 A 的护角是「活的」：位图里不画护角，改由卡片上的 SVG 覆盖层按面板
 * 当前的真实圆角半径现算路径 —— 直角面板是尖角 L，圆角面板则沿圆角同心
 * 内缩、平滑转成圆弧（圆角半径 = R - 内缩量，圆心和面板圆角重合）。
 * 这正是落地方式：装饰跟卡片圆角走，不会被圆角裁掉或悬空。
 * 方案 B/C/D 仍是位图里的装饰（本页仅做对照用）。
 */
import { drawPresetArt, findPreset } from "./presets.js";

const NS = "http://www.w3.org/2000/svg";

const SCHEMES = {
  a: {
    file: "方案A-穿边护角.html",
    label: "穿边护角",
    note: "外线贴面板边、内线退一段 · 带圆角时护角沿圆角同心内缩自动转弧",
    desc: "四角各压一组双线 L 形护角：外线从面板边缘起笔、沿两条边贴齐，内线再退一小段、更细更淡。直角面板上拐角是 90° miter 直角，与面板严丝合缝；面板设了圆角时，两条线会跟着圆角同心内缩、平滑转成圆弧，始终贴着面板轮廓走。",
  },
  b: {
    file: "方案B-印刷裁切线.html",
    label: "印刷裁切线",
    note: "线从面板边缘向内伸出、在角内交叉成十字 · 印刷打样感",
    desc: "四角从面板边缘直接向内伸出两条短线（横线贴上/下边、竖线贴左/右边），在角内交叉成印刷裁切标记，交叉点压一颗小方钉。线头搭在面板边上，像刚下印刷机的样张。",
  },
  c: {
    file: "方案C-贴边直角相框.html",
    label: "贴边直角相框",
    note: "外框外沿贴住面板四边、内框缩 4.2% · 双线全直角",
    desc: "外框紧贴面板四边、角是标准 90° 直角，内框再缩一小段、更细更淡。整组像照片相框的内衬双线，框线和面板边缘齐平，不再有内缩圆角框的悬浮感。",
  },
  d: {
    file: "方案D-书脊封条.html",
    label: "书脊封条",
    note: "左侧书脊竖条 + 顶部横条在左上角拼成直角 · 整块色面贴边",
    desc: "左侧一条贴边书脊竖条、顶部一条贴边横条，两块色面在左上角拼成一个严丝合缝的直角，交界压一丝墨色装订痕，书脊上两枚压纹节点——像精装书的装订边。",
  },
};

const CARDS = [
  { kind: "text", motif: "doc", label: "文本文件", preset: "ink", name: "1797430545440", sub: "0 B · TXT", pname: "墨蓝稿纸", kindName: "文本" },
  { kind: "pdf", motif: "pdf", label: "PDF 文档", preset: "navy", name: "2026 年度报告.pdf", sub: "1.8 MB · PDF", pname: "学院蓝", kindName: "PDF" },
  { kind: "document", motif: "document", label: "Word 文档", preset: "plain", name: "会议纪要.docx", sub: "86 KB · DOCX", pname: "简洁白", kindName: "文档" },
  { kind: "presentation", motif: "presentation", label: "PPT 演示", preset: "orange", name: "路演稿.pptx", sub: "4.2 MB · PPTX", pname: "演示橙", kindName: "演示" },
  { kind: "ebook", motif: "book", label: "电子书", preset: "parchment", name: "羊皮卷.epub", sub: "3.2 MB · EPUB", pname: "羊皮纸", kindName: "电子书" },
  { kind: "media", motif: "video", label: "视频媒体", preset: "tape", name: "深夜电台.mp4", sub: "48 MB · MP4", pname: "磁带蓝", kindName: "视频" },
  { kind: "database", motif: "database", label: "数据库", preset: "ivory", name: "订单数据.db", sub: "640 KB · DB", pname: "象牙", kindName: "数据库" },
  { kind: "design", motif: "design", label: "设计文件", preset: "berry", name: "海报主视觉.fig", sub: "18 MB · FIG", pname: "莓果", kindName: "设计" },
];

/* 方案 A 的面板圆角档位（CSS px，设给卡片 border-radius；都取常用值，避免圆角大到切掉标签） */
const ROUND_OPTS = [
  ["0", "直角"],
  ["8", "8"],
  ["16", "16"],
  ["24", "24"],
  ["32", "32"],
];

const scheme = document.body.dataset.scheme || "a";
const info = SCHEMES[scheme] || SCHEMES.a;
const root = document.getElementById("shell");
const isA = scheme === "a";
let radiusPx = 0;

/* 位图里的装饰：A 页的护角挪到 SVG 层按圆角现算，位图只画底 + 图标 + 标签 */
function bitmapDecor(card) {
  const raw = findPreset(card.kind, card.preset);
  if (raw.decor !== "frame") return raw.decor;
  return isA ? "none" : "frame" + scheme.toUpperCase();
}

function artCanvas(card, w = 400, h = 560) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  drawPresetArt(g, w, h, { kind: card.kind, motif: card.motif, label: card.label }, card.preset, {
    tag: true,
    lift: 0.055,
    decor: bitmapDecor(card),
  });
  return canvas;
}

/* ---------- 方案 A：护角矢量层 ---------- */

/* 四角护角一族：以「内缩 s、圆角半径 r、臂长 a」画一个左上角片段；
   圆心 (s+r, s+r) 与面板圆角同心。r=0 时退化成直角 L（miter）。
   其余三角用镜像变换复用同一条路径。 */
function cornerFragment(W, H, s, r, a) {
  const f = (n) => Number(n.toFixed(2));
  const rx = Math.min(W / 2, s + r + a);
  const ry = Math.min(H / 2, s + r + a);
  if (r < 0.01) {
    return `M ${f(rx)} ${f(s)} L ${f(s)} ${f(s)} L ${f(s)} ${f(ry)}`;
  }
  return `M ${f(rx)} ${f(s)} L ${f(s + r)} ${f(s)} A ${f(r)} ${f(r)} 0 0 0 ${f(s)} ${f(s + r)} L ${f(s)} ${f(ry)}`;
}

function paintBrackets(svg, W, H, R) {
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.textContent = "";
  const base = Math.min(W, H);
  const lw = Math.max(1.4, base * 0.012);
  const arm = base * 0.105;
  const gap = base * 0.022;
  /* 面板圆角被 CSS 自己按短边一半收住，这里同样夹一次，保证 SVG 和 border-radius 一致 */
  const Rc = Math.min(R, W / 2, H / 2);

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

function decorSvg() {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "bracket-layer");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

/* ---------- 页面骨架 ---------- */

const roundCtl = isA
  ? `<div class="round-ctl">
      <span class="round-label">面板圆角</span>
      <div class="seg" id="roundSeg" role="group" aria-label="面板圆角">
        ${ROUND_OPTS.map(
          ([v, t], i) => `<button type="button" data-radius="${v}" class="${i === 0 ? "is-on" : ""}">${t}</button>`,
        ).join("")}
      </div>
    </div>`
  : "";

root.innerHTML = `
  <header class="gf-head">
    <div>
      <span class="gf-eyebrow">封面直角装饰 · demo</span>
      <h1 class="gf-title">方案 ${scheme.toUpperCase()} · ${info.label}</h1>
      <p class="gf-desc">${info.desc}</p>
    </div>
    <div class="gf-side">
      <nav class="scheme-nav" aria-label="切换方案">
        ${Object.entries(SCHEMES)
          .map(([k, s]) => `<a class="${k === scheme ? "is-cur" : ""}" href="${s.file}"><b>${k.toUpperCase()}</b>${s.label}</a>`)
          .join("")}
      </nav>
      <div class="seg" id="sizeSeg" role="group" aria-label="卡片尺寸">
        <button type="button" data-size="sm">小图</button>
        <button type="button" data-size="md" class="is-on">标准</button>
        <button type="button" data-size="lg">大图</button>
      </div>
    </div>
  </header>
  <div class="gf-bar">
    <span class="gf-hint">${info.note} <b>·</b> 卡片是 5:7 直角面板比例，只换封面装饰</span>
    ${roundCtl}
  </div>
  <div class="board" id="board" data-size="md"></div>
  <section class="zoom-block">
    <div class="zoom-head">
      <span class="zoom-title">角部放大</span>
      <span class="zoom-sub">${
        isA
          ? "取自「墨蓝稿纸」四角放大；切换上面的面板圆角，看护角怎样跟着圆弧走"
          : "取自「墨蓝稿纸」封面四角，放大看装饰怎样贴住面板直角"
      }</span>
    </div>
    <div class="zoom-row" id="zoom"></div>
  </section>
`;

/* ---------- 卡片网格 ---------- */

const board = root.querySelector("#board");
const svgJobs = [];

for (const card of CARDS) {
  const raw = findPreset(card.kind, card.preset);
  const canvas = artCanvas(card);

  const cell = document.createElement("div");
  cell.className = "cell";

  const fc = document.createElement("div");
  fc.className = "file-card";
  fc.style.setProperty("--ink", raw.colors[2]);
  fc.style.setProperty("--shade", raw.colors[1]);
  fc.style.setProperty("--cover-acc", raw.colors[3]);

  const img = document.createElement("img");
  img.alt = "";
  img.src = canvas.toDataURL("image/webp", 0.92);
  fc.append(img);

  if (isA) {
    const svg = decorSvg();
    fc.append(svg);
    svgJobs.push({ svg, el: fc });
  }

  const meta = document.createElement("div");
  meta.className = "card-meta";
  const nameEl = document.createElement("span");
  nameEl.className = "card-name";
  nameEl.textContent = card.name;
  const subEl = document.createElement("span");
  subEl.className = "card-sub";
  subEl.textContent = card.sub;
  meta.append(nameEl, subEl);
  fc.append(meta);

  const cap = document.createElement("div");
  cap.className = "cell-cap";
  const cname = document.createElement("span");
  cname.className = "cell-name";
  cname.textContent = card.pname;
  const ckind = document.createElement("span");
  ckind.className = "cell-kind";
  ckind.textContent = card.kindName;
  cap.append(cname, ckind);

  cell.append(fc, cap);
  board.append(cell);
}

function repaintBrackets() {
  for (const job of svgJobs) {
    const W = job.el.clientWidth;
    const H = job.el.clientHeight;
    if (W > 0 && H > 0) paintBrackets(job.svg, W, H, radiusPx);
  }
}

/* ---------- 圆角切换（方案 A） ---------- */

const roundSeg = root.querySelector("#roundSeg");
if (roundSeg) {
  roundSeg.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      roundSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", b === btn));
      radiusPx = Number(btn.dataset.radius) || 0;
      root.style.setProperty("--radius", `${radiusPx}px`);
      repaintBrackets();
    });
  });
}

/* ---------- 尺寸切换 ---------- */

const sizeSeg = root.querySelector("#sizeSeg");
sizeSeg.querySelectorAll("button").forEach((btn) => {
  btn.addEventListener("click", () => {
    sizeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", b === btn));
    board.dataset.size = btn.dataset.size;
    requestAnimationFrame(repaintBrackets);
  });
});

/* ---------- 角部放大：放一张标准 160×224 的迷你卡片进窗口，按角落平移 ---------- */

function renderZoom() {
  const zoomRow = root.querySelector("#zoom");
  const card = CARDS[0];
  const raw = findPreset(card.kind, card.preset);
  const artUrl = artCanvas(card).toDataURL("image/webp", 0.92);
  const CW = 160;
  const CH = 224;
  const SHOW = 44; /* 窗口里显示卡片上的 44×44 px 区域 */
  const PX = 110; /* 窗口内容区 110×110 */
  const k = PX / SHOW;
  const corners = [
    ["左上角", 0, 0],
    ["右上角", CW - SHOW, 0],
    ["左下角", 0, CH - SHOW],
    ["右下角", CW - SHOW, CH - SHOW],
  ];

  zoomRow.textContent = "";
  for (const [label, sx, sy] of corners) {
    const item = document.createElement("div");
    item.className = "zoom-item";

    const win = document.createElement("div");
    win.className = "zoom-win";

    const mini = document.createElement("div");
    mini.className = "file-card zoom-card";
    mini.style.width = `${CW}px`;
    mini.style.height = `${CH}px`;
    mini.style.transform = `translate(${-sx * k}px, ${-sy * k}px) scale(${k})`;
    mini.style.setProperty("--ink", raw.colors[2]);
    mini.style.setProperty("--shade", raw.colors[1]);
    mini.style.setProperty("--cover-acc", raw.colors[3]);

    const img = document.createElement("img");
    img.alt = "";
    img.src = artUrl;
    mini.append(img);

    let svg = null;
    if (isA) {
      svg = decorSvg();
      mini.append(svg);
    }

    win.append(mini);
    const sp = document.createElement("span");
    sp.textContent = label;
    item.append(win, sp);
    zoomRow.append(item);

    if (svg) svgJobs.push({ svg, el: mini });
  }
}

renderZoom();
repaintBrackets();
