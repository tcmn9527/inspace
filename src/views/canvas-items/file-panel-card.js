/* 文件面板的新卡片：果冻便签 / 编辑杂志共用一套 DOM，
 * 具体长哪样由 data-family、data-variant 和 --fp-* 变量交给 CSS 切。 */

import {
  applyFilePanelStyleVars,
  filePanelCategory,
  filePanelExtLabel,
  filePanelMetaText,
  filePanelStyleOf,
  filePanelTypeLabel,
} from "./file-panel-styles.js";

const FP_ARROW_SVG =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>';

const FP_GLYPHS = {
  txt: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5v4h4M9 12h6M9 15.5h4"/>',
  log: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5v4h4M9 12h6M9 15.5h6"/>',
  md: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5v4h4M9 11.5l2.2 2.4 3.8-4"/>',
  json: '<path d="M8 5.5 4.5 12 8 18.5M16 5.5 19.5 12 16 18.5M13.4 4.8l-2.8 14.4"/>',
  code: '<path d="M8 5.5 4.5 12 8 18.5M16 5.5 19.5 12 16 18.5M13.4 4.8l-2.8 14.4"/>',
  csv: '<rect x="4" y="4.5" width="16" height="15" rx="2.5"/><path d="M4 9.5h16M9.5 9.5v10M15 9.5v10"/>',
  table: '<rect x="4" y="4.5" width="16" height="15" rx="2.5"/><path d="M4 9.5h16M9.5 9.5v10M15 9.5v10"/>',
  doc: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5v4h4M9 12h6M9 15.5h6"/>',
  pdf: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5v4h4M9 12c2.2 1.5 4.2 2.2 6 2.2M9 12c1.2 2.6 1 4.6-.8 5.2-1.5.5-1.8-1.2-.2-2.4 1.8-1.4 4.4-1.2 5.2-.2"/>',
  ppt: '<rect x="4" y="4.5" width="16" height="11.5" rx="2.2"/><path d="M8 19.5h8M12 16v3.5M9 11.5l3-3 3 3"/>',
  archive: '<path d="M4.5 7.5h15v12h-15z"/><path d="M3.5 4.5h17v3h-17zM10 11h4"/>',
  db: '<ellipse cx="12" cy="6" rx="6.5" ry="2.8"/><path d="M5.5 6v12c0 1.5 2.9 2.8 6.5 2.8s6.5-1.3 6.5-2.8V6M5.5 12c0 1.5 2.9 2.8 6.5 2.8s6.5-1.3 6.5-2.8"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2.4"/><circle cx="8.5" cy="9.5" r="1.4"/><path d="m5.5 16.5 4-3.8 2.8 2.6 2.2-2 3.8 3.5"/>',
  audio: '<path d="M9 17.5V6l9-2v11.5"/><circle cx="7" cy="17.5" r="2.2"/><circle cx="16" cy="15.5" r="2.2"/>',
  video: '<rect x="3.5" y="6" width="13" height="12" rx="2.2"/><path d="m16.5 10 4-2.5v9l-4-2.5"/>',
  file: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5v4h4"/>',
};

function filePanelDomTitle(item, title) {
  const custom = String(title ?? item?.title ?? "").trim();
  if (custom) return custom;
  const base = String(item?.name || "").replace(/\.[^./\\]+$/, "").trim();
  return base || "未命名文件";
}

export function createFilePanelCard(item, title) {
  const panel = document.createElement("div");
  panel.className = "canvas-file-panel";
  panel.dataset.cat = filePanelCategory(item);

  const art = document.createElement("div");
  art.className = "fp-art";
  art.setAttribute("aria-hidden", "true");

  const blob1 = document.createElement("span");
  blob1.className = "fp-blob b1";
  const blob2 = document.createElement("span");
  blob2.className = "fp-blob b2";
  const bubbles = document.createElement("span");
  bubbles.className = "fp-bubbles";

  const glyph = document.createElement("span");
  glyph.className = "fp-glyph";
  glyph.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${FP_GLYPHS[filePanelCategory(item)] || FP_GLYPHS.file}</svg>`;

  const ext = filePanelExtLabel(item);
  const type = document.createElement("span");
  type.className = "fp-type";
  type.textContent = ext;

  const index = document.createElement("span");
  index.className = "fp-index";
  index.textContent = String(Math.max(1, Math.trunc(Number(item.seq) || 1))).padStart(2, "0");

  const kicker = document.createElement("span");
  kicker.className = "fp-kicker";
  const kickerMain = document.createElement("span");
  kickerMain.textContent = `FILE · ${ext}`;
  const kickerPill = document.createElement("span");
  kickerPill.textContent = ext;
  kicker.append(kickerMain, kickerPill);

  const extBig = document.createElement("span");
  extBig.className = "fp-ext";
  extBig.textContent = ext;

  const ring = document.createElement("span");
  ring.className = "fp-ring";

  art.append(blob1, blob2, bubbles, glyph, type, index, kicker, extBig, ring);

  const info = document.createElement("div");
  info.className = "fp-info";
  const name = document.createElement("span");
  name.className = "fp-name";
  name.textContent = filePanelDomTitle(item, title);
  const metaRow = document.createElement("span");
  metaRow.className = "fp-meta-row";
  const meta = document.createElement("span");
  meta.className = "fp-meta";
  meta.textContent = filePanelMetaText(item);
  const go = document.createElement("span");
  go.className = "fp-go";
  go.innerHTML = FP_ARROW_SVG;
  metaRow.append(meta, go);
  info.append(name, metaRow);

  panel.append(art, info);
  panel.title = `${name.textContent} · ${filePanelTypeLabel(item)}`;
  syncFilePanel(panel, item);
  return panel;
}

/* 拖拽改尺寸 / 换风格 / 改圆角时原地刷新，不重建节点 */
export function syncFilePanel(panel, item) {
  if (!panel) return;
  applyFilePanelStyleVars(panel, filePanelStyleOf(item));
  panel.dataset.cat = filePanelCategory(item);
  const w = Math.max(1, Number(item?.w) || 168);
  const h = Math.max(1, Number(item?.h) || 212);
  const scale = Math.max(0.72, Math.min(2.4, Math.sqrt((w * h) / (168 * 212))));
  panel.style.setProperty("--fp-scale", scale.toFixed(3));
  const fallbackRadius = filePanelStyleOf(item).radius;
  const radius = Number.isFinite(item?.radius) ? item.radius : fallbackRadius;
  panel.style.borderRadius = `${Math.max(0, Math.round(radius))}px`;
  panel.classList.toggle("is-tiny", w < 84 || h < 72);
  panel.classList.toggle("is-compact", scale < 0.86);
  const meta = panel.querySelector(".fp-meta");
  if (meta) meta.textContent = filePanelMetaText(item);
}