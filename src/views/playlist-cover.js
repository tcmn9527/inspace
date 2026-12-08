/* 歌单封面：按歌单名程序化生成几何艺术图，像一张张小专辑封面。
 *
 * 纯色块 + 一个首字太单调。这里用名字做种子，确定性地挑一种构图
 * （同心圆 / 斜带 / 波浪 / 圆点 / 山峦 / 花瓣），再配一组柔和的同色系渐变，
 * 每份歌单都有自己的图案，且重开不变。首字缩小当点缀，不抢画面。
 *
 * 只输出 SVG 字符串，不碰 DOM、不 import 任何东西——叶子模块，谁都能用。
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* 32 位字符串哈希（FNV-1a 风格），跨会话稳定 */
function seedOf(text) {
  let h = 2166136261;
  for (const ch of String(text || "")) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* 从一个种子里取第 i 个 0~1 的伪随机数（整数运算，避免浮点漂移） */
function rand(seed, i) {
  let x = seed ^ Math.imul(i + 1, 0x9e3779b9);
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

/* 柔和配色：以 tone 的色相为锚，取一组低饱和、中明度的渐变色。
   每张封面底色偏浅、图案稍深，白字/深字都压得住。 */
function palette(tone, seed) {
  const hues = [210, 150, 24, 280, 186, 40];
  const base = hues[tone % hues.length];
  const shift = Math.round(rand(seed, 1) * 20 - 10); // ±10° 微调，让同色调也有区别
  const h = base + shift;
  const h2 = h + 28 + Math.round(rand(seed, 2) * 24); // 邻近色，做渐变第二色
  const light = 60 + Math.round(rand(seed, 3) * 10); // 底色明度 60~70
  return {
    bg1: `hsl(${h} 46% ${light}%)`,
    bg2: `hsl(${h2} 52% ${light - 12}%)`,
    shape: `hsl(${h2} 58% ${light - 22}%)`,
    shapeSoft: `hsl(${h} 60% ${light + 8}%)`,
    /* 字用半透明白 + 深色描边：任何底色上都看得清，又不会像实心字那样抢画面 */
    ink: "rgba(255,255,255,0.82)",
  };
}

function defs(id, p) {
  return `<defs>
    <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${p.bg1}"/>
      <stop offset="1" stop-color="${p.bg2}"/>
    </linearGradient>
    <clipPath id="${id}-clip"><rect width="100" height="100"/></clipPath>
  </defs>`;
}

/* 六种构图。全部灌进 clipPath，边角干净。 */
function art(kind, seed, p) {
  const r = (i) => rand(seed, 10 + i);
  switch (kind) {
    case 0: { // 同心圆：几圈偏心圆环，像唱片
      const cx = 30 + r(0) * 40;
      const cy = 30 + r(1) * 40;
      let s = "";
      for (let i = 5; i >= 1; i--) {
        const rad = 12 + i * 13;
        s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rad}" fill="none" stroke="${
          i % 2 ? p.shape : p.shapeSoft
        }" stroke-width="${(2 + r(i) * 5).toFixed(1)}" opacity="${(0.35 + r(i + 5) * 0.4).toFixed(2)}"/>`;
      }
      return s;
    }
    case 1: { // 斜带：宽窄相间的斜条纹
      let s = "";
      const step = 16 + r(0) * 10;
      for (let x = -60; x < 180; x += step) {
        const w = step * (0.3 + r(Math.round(x)) * 0.4);
        s += `<rect x="${x.toFixed(1)}" y="-30" width="${w.toFixed(1)}" height="180" fill="${
          r(Math.round(x) + 1) > 0.5 ? p.shape : p.shapeSoft
        }" opacity="0.3" transform="rotate(${(20 + r(1) * 30).toFixed(0)} 50 50)"/>`;
      }
      return s;
    }
    case 2: { // 波浪：三层起伏的填充波
      let s = "";
      for (let layer = 0; layer < 3; layer++) {
        const y = 42 + layer * 18;
        const a = 8 + r(layer) * 10;
        const d = `M -10 ${y} Q 25 ${y - a} 50 ${y} T 110 ${y} L 110 110 L -10 110 Z`;
        s += `<path d="${d}" fill="${layer % 2 ? p.shape : p.shapeSoft}" opacity="${(
          0.28 + layer * 0.16
        ).toFixed(2)}"/>`;
      }
      return s;
    }
    case 3: { // 圆点阵：错落的点，越往下越大
      let s = "";
      const cols = 5;
      const rows = 5;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const rad = 2 + (x + y) * 0.9 + r(x * rows + y) * 3;
          const ox = ((y % 2) * 8) + 8 + x * 19;
          const oy = 12 + y * 19;
          s += `<circle cx="${ox.toFixed(1)}" cy="${oy.toFixed(1)}" r="${rad.toFixed(
            1,
          )}" fill="${r(x + y + 20) > 0.5 ? p.shape : p.shapeSoft}" opacity="0.45"/>`;
        }
      }
      return s;
    }
    case 4: { // 山峦：叠层三角形
      let s = "";
      for (let layer = 0; layer < 3; layer++) {
        const peak = 34 + layer * 16 + r(layer) * 10;
        const d = `M -10 110 L ${(-4 + layer * 14).toFixed(1)} ${peak.toFixed(
          1,
        )} L ${(38 + layer * 20).toFixed(1)} ${(peak + 22).toFixed(1)} L 110 110 Z`;
        s += `<path d="${d}" fill="${layer % 2 ? p.shape : p.shapeSoft}" opacity="${(
          0.3 + layer * 0.18
        ).toFixed(2)}"/>`;
      }
      return s;
    }
    default: { // 花瓣：绕中心旋转的椭圆
      const cx = 50;
      const cy = 50;
      const n = 6 + Math.round(r(0) * 3);
      let s = "";
      for (let i = 0; i < n; i++) {
        const angle = (360 / n) * i;
        s += `<ellipse cx="${cx}" cy="${cy - 22}" rx="13" ry="26" fill="${
          i % 2 ? p.shape : p.shapeSoft
        }" opacity="0.42" transform="rotate(${angle.toFixed(1)} ${cx} ${cy})"/>`;
      }
      s += `<circle cx="${cx}" cy="${cy}" r="9" fill="${p.shape}" opacity="0.55"/>`;
      return s;
    }
  }
}

/**
 * 生成一张歌单封面 SVG（字符串）。
 * @param {string} name 歌单名——决定图案与配色
 * @param {number} tone 0~5 的色调档（和 playlistTone 一致）
 * @param {string} letter 封面上的点缀字（一般是歌单名首字）
 */
export function playlistCoverSvg(name, tone, letter, variant = "", showLetter = true) {
  const seed = seedOf(name);
  const p = palette(tone ?? seed % 6, seed);
  /* 图案取哈希的高位，和决定色调的低位错开：
     让「色调」和「构图」两个维度独立组合，相邻歌单不容易同时撞色又撞图案。 */
  const kind = (seed >>> 8) % 6;
  /* 同一份 SVG 可能同时出现在封面卡和顶部背景，gradient/clip id 要带 variant 区分，
     否则同页两个相同 id，背景会错引用到封面卡的渐变 */
  const gid = `pc${(seed % 100000).toString(36)}${variant}`;
  const ch = esc(letter || "歌");
  return `<svg class="audio-playlist-art" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    ${defs(gid, p)}
    <g clip-path="url(#${gid}-clip)">
      <rect width="100" height="100" fill="url(#${gid})"/>
      ${art(kind, seed, p)}
      ${showLetter ? `<text x="50" y="50" text-anchor="middle" dominant-baseline="central"
        font-size="34" font-weight="700" fill="${p.ink}"
        stroke="rgba(0,0,0,0.14)" stroke-width="0.8" paint-order="stroke"
        style="filter:drop-shadow(0 1px 2px rgba(0,0,0,0.2))"
        font-family="system-ui, -apple-system, sans-serif">${ch}</text>` : ""}
    </g>
  </svg>`;
}
