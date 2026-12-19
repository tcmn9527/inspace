/* 文件封面预制套装：数据 + Canvas 绘制（不 import canvas.js，纯工具模块）。
 *
 * 每个文件类别（kind）一套：默认封面 + 4 套预制封面，各自有配色 / 装饰 / 图标。
 * 画法对齐 demo/cover-menu：渐变底 + 装饰（斜带 / 内框 / 圆点 / 圆环 / 网格 / 横线）+
 * 画在中间的大图标 + 左上角类型标签。书名/副标题不画进图里 —— 由卡片 DOM 叠在下方，
 * 这样字永远是清晰的界面字体，浅色封面上也能按 --cover-ink 配深色字。
 *
 * 被两处使用：
 *   - canvas/cover.js 生成默认封面图 / 预制封面图（默认标签开，图里带类型标签）
 *   - cover-picker.js 画廊缩略图走 presetArtDataUrl()（标签关，和 demo 缩略格一致）
 */

const DEFAULT_PRESET = { id: "", name: "默认封面", colors: ["#596370", "#202731", "#eef2f7", "#d8e0ea"], decor: "band" };

/* colors = [底起色, 底终色, 文字墨色(ink), 强调色(acc)] */
export const PRESET_KINDS = {
  text: {
    presets: [
      { id: "", name: "默认封面", colors: ["#2b6f85", "#0c2935", "#eaf7fb", "#a7e7f5"], decor: "band" },
      { id: "ink", name: "墨蓝稿纸", colors: ["#163b52", "#08161f", "#e6f2f7", "#7fd4ea"], decor: "frame" },
      { id: "paper", name: "米白信笺", colors: ["#f7f0e1", "#e3d5b8", "#3f3222", "#b08a4f"], decor: "lines" },
      { id: "blossom", name: "樱粉随笔", colors: ["#f8dfe7", "#e7b9c9", "#5a2a3d", "#c25a83"], decor: "dots" },
      { id: "forest", name: "森林手记", colors: ["#245848", "#0c2a22", "#e5f5ee", "#8fdcb9"], decor: "rings" },
    ],
  },
  pdf: {
    presets: [
      { id: "", name: "默认封面", colors: ["#9a3532", "#3a1215", "#fff1ea", "#ffd6c5"], decor: "band" },
      { id: "cinnabar", name: "朱砂公文", colors: ["#7c1f1e", "#2b0a0c", "#ffece6", "#ffb199"], decor: "rings" },
      { id: "navy", name: "学院蓝", colors: ["#1f3560", "#0c1730", "#e8eefc", "#a9c4ff"], decor: "frame" },
      { id: "mono", name: "黑白论文", colors: ["#f4f4f1", "#dcdcd6", "#1f2328", "#4a5462"], decor: "lines" },
      { id: "dusk", name: "暮色画册", colors: ["#4b3a72", "#1d1433", "#f1eaff", "#d0b8ff"], decor: "dots" },
    ],
  },
  document: {
    presets: [
      { id: "", name: "默认封面", colors: ["#3e62c4", "#182b60", "#f0f4ff", "#ffe08a"], decor: "band" },
      { id: "indigo", name: "商务靛蓝", colors: ["#1d2f6b", "#0a1330", "#eef2ff", "#ffd166"], decor: "frame" },
      { id: "amber", name: "琥珀备忘", colors: ["#f3e3c3", "#d9bd8d", "#4a3418", "#b07a2c"], decor: "lines" },
      { id: "plain", name: "简洁白", colors: ["#fbfbf9", "#e6e8ec", "#222a36", "#3e62c4"], decor: "frame" },
      { id: "green", name: "墨绿合约", colors: ["#1d4a3d", "#092019", "#e9f6f0", "#93dfc0"], decor: "rings" },
    ],
  },
  spreadsheet: {
    presets: [
      { id: "", name: "默认封面", colors: ["#117a5d", "#09362b", "#eafbf3", "#a8f0ca"], decor: "grid" },
      { id: "ledger", name: "账本棕", colors: ["#5d4326", "#241609", "#f6ead8", "#e8b877"], decor: "lines" },
      { id: "plain", name: "表格白", colors: ["#f6f9f7", "#e0ebe5", "#1f3a2f", "#1c8a68"], decor: "grid" },
      { id: "sky", name: "天蓝清单", colors: ["#dceefc", "#b7d8f3", "#17365a", "#2f7fc4"], decor: "dots" },
      { id: "charcoal", name: "炭黑数据", colors: ["#22262b", "#0c0f12", "#e8eef2", "#6fe0b4"], decor: "rings" },
    ],
  },
  presentation: {
    presets: [
      { id: "", name: "默认封面", colors: ["#b0532a", "#481912", "#fff2e6", "#ffd28a"], decor: "band" },
      { id: "orange", name: "演示橙", colors: ["#c2410c", "#4a1503", "#fff5eb", "#ffd08a"], decor: "frame" },
      { id: "midnight", name: "午夜蓝", colors: ["#141b3c", "#060a1c", "#eaeeff", "#8aa4ff"], decor: "dots" },
      { id: "cream", name: "奶油黄", colors: ["#fcf0cf", "#f0d795", "#4a3a12", "#c28a1c"], decor: "lines" },
      { id: "rose", name: "玫红舞台", colors: ["#a32163", "#3d0a24", "#ffeaf4", "#ff9ec7"], decor: "rings" },
    ],
  },
  code: {
    presets: [
      { id: "", name: "默认封面", colors: ["#24404f", "#091821", "#e7f8f0", "#7ff0c1"], decor: "band" },
      { id: "terminal", name: "终端绿", colors: ["#0b1b12", "#030a06", "#dcffe9", "#5ef08e"], decor: "none" },
      { id: "neon", name: "霓虹紫", colors: ["#241240", "#0d0520", "#f1e6ff", "#c79bff"], decor: "dots" },
      { id: "plain", name: "极简灰", colors: ["#f3f4f6", "#dcdfe4", "#1f2933", "#3b82f6"], decor: "lines" },
      { id: "deepsea", name: "深海青", colors: ["#0b3540", "#041b21", "#e3f8fb", "#5fd8e8"], decor: "rings" },
    ],
  },
  ebook: {
    presets: [
      { id: "", name: "默认封面", colors: ["#147d74", "#0a3739", "#eafbf7", "#aaf2e4"], decor: "band" },
      { id: "green", name: "墨绿书封", colors: ["#153f33", "#071d16", "#f0f7ea", "#d9c27a"], decor: "frame" },
      { id: "parchment", name: "羊皮纸", colors: ["#f5ead2", "#e0cba4", "#463418", "#9a743a"], decor: "frame" },
      { id: "night", name: "夜读蓝", colors: ["#1b2a55", "#0a1230", "#e8eeff", "#ffd88a"], decor: "dots" },
      { id: "rose", name: "玫瑰书札", colors: ["#f3d7dc", "#deb0bd", "#4c2030", "#b34e6b"], decor: "lines" },
    ],
  },
  media: {
    presets: [
      { id: "", name: "默认封面", colors: ["#3d70b4", "#12284d", "#ebf4ff", "#bcd9ff"], decor: "band" },
      { id: "tape", name: "磁带蓝", colors: ["#1e3a66", "#0a1730", "#eaf1ff", "#ffb86b"], decor: "frame" },
      { id: "vinyl", name: "黑胶黑", colors: ["#1c1c1f", "#070708", "#f2f2f2", "#ffcf6e"], decor: "rings" },
      { id: "soda", name: "汽水粉", colors: ["#f9dbe2", "#f0b6c6", "#562033", "#d95b8a"], decor: "dots" },
      { id: "nightblue", name: "夜行深蓝", colors: ["#111f3b", "#050b1a", "#e6efff", "#64e0d2"], decor: "band" },
    ],
  },
  archive: {
    presets: [
      { id: "", name: "默认封面", colors: ["#a37a26", "#3b2a08", "#fff6dd", "#ffd66b"], decor: "band" },
      { id: "kraft", name: "牛皮纸档案", colors: ["#6b4c1f", "#2a1b07", "#f7ead2", "#e6b96a"], decor: "frame" },
      { id: "steel", name: "冷银压缩", colors: ["#3c4a57", "#141c24", "#e8f0f7", "#bcd1e6"], decor: "rings" },
      { id: "manila", name: "米白文件袋", colors: ["#f1ead8", "#d9cfb4", "#3a3123", "#8a6a2f"], decor: "lines" },
      { id: "vault", name: "墨黑保险箱", colors: ["#1b1d21", "#07080a", "#f2f2f2", "#ffc857"], decor: "dots" },
    ],
  },
  application: {
    presets: [
      { id: "", name: "默认封面", colors: ["#505663", "#151a21", "#eef2f7", "#bdc8da"], decor: "band" },
      { id: "dark", name: "终端灰", colors: ["#20242b", "#080a0d", "#e6edf5", "#8ecbff"], decor: "frame" },
      { id: "night", name: "夜蓝", colors: ["#1a2a4a", "#081026", "#e8f0ff", "#8fb4ff"], decor: "dots" },
      { id: "light", name: "浅灰", colors: ["#f3f5f8", "#d4dae2", "#1f2733", "#5b6b80"], decor: "lines" },
      { id: "green", name: "墨绿", colors: ["#254439", "#0c211a", "#e8f6ef", "#8fe0bb"], decor: "rings" },
    ],
  },
  font: {
    presets: [
      { id: "", name: "默认封面", colors: ["#6949a8", "#281a4d", "#f3eaff", "#ddc7ff"], decor: "band" },
      { id: "classic", name: "典雅黑", colors: ["#23252b", "#0a0b0e", "#f5f5f5", "#e8d9a8"], decor: "frame" },
      { id: "parchment", name: "羊皮纸", colors: ["#f5ead2", "#e0cba4", "#463418", "#9a743a"], decor: "lines" },
      { id: "ocean", name: "海蓝", colors: ["#1d3f66", "#0a1a30", "#e9f4ff", "#9fd4ff"], decor: "dots" },
      { id: "rose", name: "玫瑰", colors: ["#6b2a44", "#2c0f1d", "#ffeaf3", "#ffb3cf"], decor: "rings" },
    ],
  },
  database: {
    presets: [
      { id: "", name: "默认封面", colors: ["#70502f", "#2b1c0d", "#f4e7d2", "#edc590"], decor: "band" },
      { id: "ledger", name: "账本棕", colors: ["#3d3320", "#171208", "#f3ead6", "#d9b56b"], decor: "frame" },
      { id: "rack", name: "深灰机柜", colors: ["#2c3239", "#101418", "#e9eef3", "#9fc2dd"], decor: "dots" },
      { id: "ice", name: "冰蓝", colors: ["#e8f2f8", "#c7dce9", "#1c3040", "#3f7ea6"], decor: "lines" },
      { id: "ivory", name: "象牙", colors: ["#f6f2e8", "#e2dac6", "#3a3325", "#a08348"], decor: "frame" },
    ],
  },
  design: {
    presets: [
      { id: "", name: "默认封面", colors: ["#a53678", "#41142f", "#ffeaf5", "#ffc1db"], decor: "band" },
      { id: "berry", name: "莓果", colors: ["#6d2050", "#260a1d", "#ffeaf6", "#ffa8d2"], decor: "frame" },
      { id: "graphite", name: "石墨", colors: ["#2c2f36", "#0c0e12", "#edf0f4", "#c6d0dc"], decor: "dots" },
      { id: "cream", name: "奶油", colors: ["#f6ead7", "#e3cfae", "#43331f", "#c08a44"], decor: "lines" },
      { id: "cyan", name: "青色", colors: ["#0e5a6b", "#052a33", "#e9fbff", "#7de6f2"], decor: "rings" },
    ],
  },
  generic: {
    presets: [
      { id: "", name: "默认封面", colors: ["#596370", "#202731", "#eef2f7", "#d8e0ea"], decor: "band" },
      { id: "slate", name: "石板", colors: ["#39434f", "#121820", "#e8edf4", "#a9bccd"], decor: "frame" },
      { id: "paper", name: "米白", colors: ["#f4f1ea", "#ddd8cb", "#2e2c27", "#8d846f"], decor: "lines" },
      { id: "night", name: "夜深", colors: ["#1b2233", "#080c15", "#e9eefb", "#9fb2ff"], decor: "dots" },
      { id: "mint", name: "薄荷", colors: ["#dff3ea", "#b8ddcc", "#1f4034", "#4c9d7c"], decor: "rings" },
    ],
  },
};

/* 视频按播放键，音频按音符；其余按文件类别各自图标 */
const VIDEO_EXT_SET = new Set(["mp4", "mkv", "avi", "mov", "wmv", "flv", "webm", "m4v", "mpg", "mpeg", "ts", "3gp"]);

export function motifFor(kind, ext) {
  if (kind === "media") return VIDEO_EXT_SET.has(String(ext || "").toLowerCase()) ? "video" : "note";
  if (kind === "generic") return "doc";
  return kind;
}

export function presetsForKind(kind) {
  return (PRESET_KINDS[kind] || PRESET_KINDS.generic).presets;
}

export function findPreset(kind, id) {
  const list = presetsForKind(kind);
  return list.find((p) => p.id === (id || "")) || list[0];
}

export function isPresetId(kind, id) {
  if (!id) return true;
  return presetsForKind(kind).some((p) => p.id === id);
}

/* ---------- 颜色小工具 ---------- */

function hexRgb(hex) {
  let v = String(hex || "").trim().replace(/^#/, "");
  if (v.length === 3) v = v.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}$/i.test(v)) return [128, 128, 128];
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function rgba(hex, alpha) {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function roundRectPath(g, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

/* ---------- 装饰层 ---------- */

function drawDecor(g, w, h, decor, ink, acc) {
  if (!decor || decor === "none") return;
  g.save();
  const base = Math.min(w, h);
  if (decor === "band") {
    /* 和 CSS linear-gradient(118deg, transparent 58%, accent 26% 58–78%, transparent 78%) 等价 */
    const rad = (118 * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);
    const len = Math.abs(w * dx) + Math.abs(h * dy);
    const cx = w / 2;
    const cy = h / 2;
    const grad = g.createLinearGradient(
      cx - (dx * len) / 2,
      cy - (dy * len) / 2,
      cx + (dx * len) / 2,
      cy + (dy * len) / 2,
    );
    grad.addColorStop(0, rgba(acc, 0));
    grad.addColorStop(0.579, rgba(acc, 0));
    grad.addColorStop(0.58, rgba(acc, 0.26));
    grad.addColorStop(0.78, rgba(acc, 0.26));
    grad.addColorStop(0.781, rgba(acc, 0));
    grad.addColorStop(1, rgba(acc, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  } else if (decor === "frameA") {
    /* A 穿边护角：四角一组双线 L 护角。
       外层拐角紧贴面板角（线内沿贴边），内层退一小段、更细更淡；
       拐角全是 miter 直角，和直角面板咬合。 */
    const lw = Math.max(1.4, base * 0.012);
    const arm = base * 0.105;
    const inset = lw / 2;
    const gap = base * 0.022;
    const corners = [
      [inset, inset, 1, 1],
      [w - inset, inset, -1, 1],
      [inset, h - inset, 1, -1],
      [w - inset, h - inset, -1, -1],
    ];
    g.lineJoin = "miter";
    g.lineCap = "butt";
    g.miterLimit = 4;
    const passes = [
      [acc, 0.92, arm, lw, 0],
      [acc, 0.34, arm * 0.62, lw * 0.55, gap],
    ];
    for (const [color, alpha, length, width, off] of passes) {
      g.strokeStyle = rgba(color, alpha);
      g.lineWidth = width;
      for (const [x, y, dx, dy] of corners) {
        const px = x + dx * off;
        const py = y + dy * off;
        g.beginPath();
        g.moveTo(px + dx * length, py);
        g.lineTo(px, py);
        g.lineTo(px, py + dy * length);
        g.stroke();
      }
    }
  } else if (decor === "frameB") {
    /* B 印刷裁切线：每角两条从面板边起笔的短线（横线贴着上/下边、竖线贴着左/右边），
       两线在角内交叉成十字裁切标记，线头正好搭在面板边缘上。 */
    const lw = Math.max(1.3, base * 0.009);
    const gap = base * 0.056;
    const arm = base * 0.115;
    const corners = [
      [0, 0, 1, 1],
      [w, 0, -1, 1],
      [0, h, 1, -1],
      [w, h, -1, -1],
    ];
    g.lineCap = "butt";
    g.strokeStyle = rgba(acc, 0.9);
    g.lineWidth = lw;
    for (const [x, y, dx, dy] of corners) {
      g.beginPath();
      g.moveTo(x + dx * arm, y + dy * gap);
      g.lineTo(x, y + dy * gap);
      g.moveTo(x + dx * gap, y + dy * arm);
      g.lineTo(x + dx * gap, y);
      g.stroke();
    }
    /* 交叉点压一颗小方钉，像裁切定位点 */
    const pin = lw * 1.15;
    g.fillStyle = rgba(acc, 0.92);
    for (const [x, y, dx, dy] of corners) {
      g.fillRect(x + dx * gap - pin / 2, y + dy * gap - pin / 2, pin, pin);
    }
  } else if (decor === "frameC") {
    /* C 贴边直角相框：外框紧贴面板四边（线外沿齐边，直角拐角），
       内框再缩一小段、更细更淡；双线框像照片相框的内衬，角全是 90°。 */
    const lwOuter = Math.max(1.4, base * 0.008);
    const lwInner = Math.max(1, base * 0.0045);
    const insetO = lwOuter / 2;
    const insetI = base * 0.042;
    g.lineJoin = "miter";
    g.strokeStyle = rgba(acc, 0.85);
    g.lineWidth = lwOuter;
    g.strokeRect(insetO, insetO, w - insetO * 2, h - insetO * 2);
    g.strokeStyle = rgba(ink, 0.3);
    g.lineWidth = lwInner;
    g.strokeRect(insetI, insetI, w - insetI * 2, h - insetI * 2);
  } else if (decor === "frameD") {
    /* D 书脊封条：左侧一条贴边竖条（书脊）+ 顶部贴边横条，两块色面在左上角
       拼成一个严丝合缝的直角；横条下方再压一线细高光。 */
    const bar = Math.max(4, base * 0.032);
    const top = Math.max(2.5, base * 0.016);
    g.fillStyle = rgba(acc, 0.9);
    g.fillRect(0, 0, bar, h);
    g.fillRect(0, 0, w, top);
    /* 贴边暗线：条与底色的交界压一丝墨色，像装订压痕 */
    g.fillStyle = rgba(ink, 0.22);
    g.fillRect(bar, 0, Math.max(1, base * 0.004), h);
    g.fillRect(0, top, w, Math.max(1, base * 0.004));
    /* 书脊上两枚小节点（像精装书脊的压纹） */
    const node = Math.max(2, base * 0.012);
    g.fillStyle = rgba(ink, 0.34);
    for (const fy of [0.2, 0.8]) {
      g.fillRect(bar / 2 - node / 2, h * fy - node / 2, node, node);
    }
  } else if (decor === "dots") {
    const step = Math.max(6, Math.round(w * 0.07));
    const radius = Math.max(0.8, w * 0.011);
    g.fillStyle = rgba(acc, 0.55);
    for (let y = step / 2; y < h; y += step) {
      for (let x = step / 2; x < w; x += step) {
        g.beginPath();
        g.arc(x, y, radius, 0, Math.PI * 2);
        g.fill();
      }
    }
  } else if (decor === "rings") {
    const cx = w * 0.82;
    const cy = h * 0.86;
    g.lineWidth = Math.max(1.6, w * 0.05);
    g.strokeStyle = rgba(acc, 0.3);
    g.beginPath();
    g.arc(cx, cy, w * 0.46, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = rgba(acc, 0.2);
    g.beginPath();
    g.arc(cx, cy, w * 0.3, 0, Math.PI * 2);
    g.stroke();
  } else if (decor === "grid") {
    const step = Math.max(9, w * 0.115);
    g.strokeStyle = rgba(ink, 0.16);
    g.lineWidth = Math.max(1, w * 0.006);
    g.beginPath();
    for (let x = step; x < w; x += step) {
      g.moveTo(x, 0);
      g.lineTo(x, h);
    }
    for (let y = step; y < h; y += step) {
      g.moveTo(0, y);
      g.lineTo(w, y);
    }
    g.stroke();
  } else if (decor === "lines") {
    g.strokeStyle = rgba(ink, 0.2);
    g.lineWidth = Math.max(1, h * 0.004);
    const left = w * 0.08;
    const right = w * 0.92;
    const step = Math.max(5, h * 0.055);
    g.beginPath();
    for (let y = h * 0.6; y < h * 0.93; y += step) {
      g.moveTo(left, y);
      g.lineTo(right, y);
    }
    g.stroke();
  }
  g.restore();
}

/* ---------- 图标（统一在 48×48 的坐标系里画，再缩放到封面大小） ---------- */

function strokeLine(g, color, width, pts) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  for (let i = 0; i < pts.length; i += 2) {
    if (i === 0) g.moveTo(pts[i], pts[i + 1]);
    else g.lineTo(pts[i], pts[i + 1]);
  }
  g.stroke();
}

function drawMotif(g, size, motif, ink, acc) {
  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";
  if (motif === "doc") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(13, 5.5);
    g.lineTo(27.5, 5.5);
    g.lineTo(36, 14);
    g.lineTo(36, 42.5);
    g.lineTo(13, 42.5);
    g.closePath();
    g.stroke();
    strokeLine(g, ink, 1.8, [27.5, 5.5, 27.5, 14, 36, 14]);
    strokeLine(g, acc, 1.9, [18.5, 23, 30.5, 23]);
    strokeLine(g, acc, 1.9, [18.5, 28.5, 30.5, 28.5]);
    strokeLine(g, acc, 1.9, [18.5, 34, 26, 34]);
  } else if (motif === "pdf") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(12, 5.5);
    g.lineTo(27.5, 5.5);
    g.lineTo(36, 14);
    g.lineTo(36, 42.5);
    g.lineTo(12, 42.5);
    g.closePath();
    g.stroke();
    strokeLine(g, ink, 1.8, [27.5, 5.5, 27.5, 14, 36, 14]);
    g.fillStyle = acc;
    g.beginPath();
    g.moveTo(31, 4);
    g.lineTo(38, 4);
    g.lineTo(38, 17);
    g.lineTo(34.5, 14.4);
    g.lineTo(31, 17);
    g.closePath();
    g.fill();
    strokeLine(g, acc, 1.9, [17.5, 24, 28.5, 24]);
    strokeLine(g, acc, 1.9, [17.5, 29.5, 32.5, 29.5]);
    strokeLine(g, acc, 1.9, [17.5, 35, 25.5, 35]);
  } else if (motif === "document") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    roundRectPath(g, 10.5, 5.5, 27, 37, 3);
    g.stroke();
    strokeLine(g, acc, 2.4, [16.5, 14, 26.5, 14]);
    g.strokeStyle = rgba(ink, 0.75);
    g.lineWidth = 1.6;
    g.beginPath();
    [[16.5, 21, 31.5, 21], [16.5, 26, 31.5, 26], [16.5, 31, 24, 31], [27, 31, 31.5, 31], [16.5, 36, 25.5, 36]].forEach(
      ([a, b, c, d]) => {
        g.moveTo(a, b);
        g.lineTo(c, d);
      },
    );
    g.stroke();
  } else if (motif === "spreadsheet") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    roundRectPath(g, 8.5, 10, 31, 28, 3);
    g.stroke();
    strokeLine(g, ink, 1.6, [8.5, 18.5, 39.5, 18.5]);
    g.strokeStyle = rgba(ink, 0.7);
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(18.5, 18.5);
    g.lineTo(18.5, 38);
    g.moveTo(28.5, 18.5);
    g.lineTo(28.5, 38);
    g.moveTo(8.5, 28.5);
    g.lineTo(39.5, 28.5);
    g.stroke();
    g.fillStyle = rgba(acc, 0.85);
    roundRectPath(g, 10.2, 11.8, 27.6, 5.2, 1.5);
    g.fill();
  } else if (motif === "presentation") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    roundRectPath(g, 7.5, 10, 33, 23, 3.2);
    g.stroke();
    strokeLine(g, ink, 1.8, [19, 38, 29, 38]);
    strokeLine(g, ink, 1.8, [24, 33, 24, 38]);
    strokeLine(g, acc, 2.6, [15.5, 25.5, 15.5, 21.5]);
    strokeLine(g, acc, 2.6, [21.5, 25.5, 21.5, 17]);
    strokeLine(g, acc, 2.6, [27.5, 25.5, 27.5, 19]);
  } else if (motif === "code") {
    g.strokeStyle = ink;
    g.lineWidth = 1.9;
    strokeLine(g, ink, 1.9, [17, 15.5, 7.5, 24, 17, 32.5]);
    strokeLine(g, ink, 1.9, [31, 15.5, 40.5, 24, 31, 32.5]);
    strokeLine(g, acc, 1.9, [27, 14, 21, 34]);
  } else if (motif === "book") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(6, 13);
    g.bezierCurveTo(11, 11.2, 16, 11.6, 19.5, 14);
    g.bezierCurveTo(23, 11.6, 28, 11.2, 33, 13);
    g.lineTo(33, 35.5);
    g.bezierCurveTo(28, 33.8, 23, 34.2, 19.5, 36.5);
    g.bezierCurveTo(16, 34.2, 11, 33.8, 6, 35.5);
    g.closePath();
    g.stroke();
    strokeLine(g, ink, 1.8, [19.5, 14, 19.5, 36.5]);
    strokeLine(g, acc, 1.7, [10.5, 20, 15.5, 20]);
    strokeLine(g, acc, 1.7, [10.5, 25, 15.5, 25]);
    strokeLine(g, acc, 1.7, [24, 20, 29, 20]);
    strokeLine(g, acc, 1.7, [24, 25, 29, 25]);
  } else if (motif === "note") {
    strokeLine(g, ink, 1.9, [19, 30.5, 19, 16, 34, 12.8, 34, 27.3]);
    g.strokeStyle = acc;
    g.lineWidth = 1.9;
    g.beginPath();
    g.arc(15.6, 31, 3.6, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(30.6, 27.8, 3.6, 0, Math.PI * 2);
    g.stroke();
  } else if (motif === "video") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    roundRectPath(g, 7.5, 10, 33, 24, 3.4);
    g.stroke();
    g.fillStyle = acc;
    g.beginPath();
    g.moveTo(20.5, 16.5);
    g.lineTo(30, 22);
    g.lineTo(20.5, 27.5);
    g.closePath();
    g.fill();
    strokeLine(g, acc, 2, [15, 38, 33, 38]);
    strokeLine(g, ink, 1.6, [24, 34, 24, 38]);
  } else if (motif === "archive") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    roundRectPath(g, 10, 12, 28, 27, 3);
    g.stroke();
    strokeLine(g, ink, 1.5, [10, 20, 38, 20]);
    strokeLine(g, acc, 2, [19, 24, 19, 35]);
    g.fillStyle = acc;
    [[17.4, 20.6], [17.4, 26], [17.4, 31.4], [17.4, 36]].forEach(([x, y]) => {
      roundRectPath(g, x, y, 3.2, 3.4, 1);
      g.fill();
    });
  } else if (motif === "application") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    roundRectPath(g, 8.5, 10, 31, 28, 3);
    g.stroke();
    strokeLine(g, ink, 1.5, [8.5, 17, 39.5, 17]);
    strokeLine(g, acc, 2.1, [14.5, 23, 19, 26.5, 14.5, 30]);
    strokeLine(g, acc, 2.1, [22, 30, 30, 30]);
  } else if (motif === "font") {
    g.fillStyle = ink;
    g.font = '600 31px Georgia, "Times New Roman", serif';
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("Aa", 24, 22);
    strokeLine(g, acc, 2.2, [12, 39, 36, 39]);
    strokeLine(g, acc, 2.2, [12, 34, 22, 34]);
  } else if (motif === "database") {
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    g.beginPath();
    g.ellipse(24, 15, 14, 5, 0, 0, Math.PI * 2);
    g.stroke();
    strokeLine(g, ink, 1.8, [10, 15, 10, 35]);
    strokeLine(g, ink, 1.8, [38, 15, 38, 35]);
    g.beginPath();
    g.ellipse(24, 35, 14, 5, 0, 0, Math.PI);
    g.stroke();
    g.beginPath();
    g.ellipse(24, 25, 14, 5, 0, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = acc;
    g.beginPath();
    g.arc(24, 15, 2, 0, Math.PI * 2);
    g.fill();
  } else if (motif === "design") {
    g.fillStyle = acc;
    g.beginPath();
    g.moveTo(17, 32);
    g.lineTo(28, 13);
    g.lineTo(36, 32);
    g.closePath();
    g.fill();
    g.fillStyle = rgba(ink, 0.45);
    g.beginPath();
    g.arc(34, 21, 3, 0, Math.PI * 2);
    g.fill();
    strokeLine(g, ink, 2.2, [12, 36.5, 36, 36.5]);
  } else {
    /* 兜底：普通文件页 */
    g.strokeStyle = ink;
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(13, 5.5);
    g.lineTo(27.5, 5.5);
    g.lineTo(36, 14);
    g.lineTo(36, 42.5);
    g.lineTo(13, 42.5);
    g.closePath();
    g.stroke();
    strokeLine(g, acc, 1.9, [18.5, 24, 30.5, 24]);
    strokeLine(g, acc, 1.9, [18.5, 30, 30.5, 30]);
  }
  g.restore();
}

function drawTagPill(g, w, h, label, ink) {
  if (!label) return;
  const fs = Math.max(9, Math.round(h * 0.04));
  g.save();
  g.font = `600 ${fs}px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif`;
  const tw = g.measureText(label).width;
  const padX = fs * 0.62;
  const ph = Math.round(fs * 1.5);
  const x = Math.round(w * 0.07);
  const y = Math.round(h * 0.065);
  roundRectPath(g, x, y, tw + padX * 2, ph, ph / 2);
  g.fillStyle = rgba(ink, 0.16);
  g.fill();
  g.fillStyle = ink;
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillText(label, x + padX, y + ph / 2 + fs * 0.04);
  g.restore();
}

/* 画一张预设封面（书封比例 5:7 最合适，别的比例也按比例铺）。
   opts.decor 可覆盖预设自带的装饰名（demo 里用来把 frame 换成 frameA～frameD）。 */
export function drawPresetArt(g, w, h, spec, presetId, opts = {}) {
  const preset = findPreset(spec.kind, presetId);
  const [c1, c2, ink, acc] = preset.colors;
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  drawDecor(g, w, h, opts.decor || preset.decor, ink, acc);

  const size = Math.min(w * 0.52, h * 0.36);
  const lift = Number(opts.lift) || 0;
  const cx = w / 2 - size / 2;
  const cy = h * 0.5 - lift * h - size / 2;
  g.save();
  g.translate(cx, cy);
  g.scale(size / 48, size / 48);
  drawMotif(g, 48, spec.motif || "doc", ink, acc);
  g.restore();

  if (opts.tag !== false) drawTagPill(g, w, h, spec.label || "文件", ink);
}

/* 画廊缩略图（给右键菜单的封面格用）：标签关，和 demo 缩略格一致 */
const thumbCache = new Map();
export function presetArtDataUrl(spec, presetId, opts = {}) {
  const width = Math.round(opts.width || 156);
  const height = Math.round(opts.height || 218);
  const tag = opts.tag === true;
  const key = `${spec.kind}|${spec.motif || ""}|${spec.label || ""}|${presetId || ""}|${width}x${height}|${tag ? 1 : 0}`;
  const hit = thumbCache.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  drawPresetArt(g, width, height, spec, presetId, { tag, lift: 0.02 });
  const url = canvas.toDataURL("image/webp", 0.9);
  if (thumbCache.size > 160) thumbCache.clear();
  thumbCache.set(key, url);
  return url;
}

export { DEFAULT_PRESET };
