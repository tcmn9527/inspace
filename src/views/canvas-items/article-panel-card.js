/* 公众号 / 头条文章面板：沿用文件面板的「果冻便签」外壳（.canvas-file-panel），
 * 只把内容换成文章信息：平台图标、标题、摘要、字数/段数。
 * 配色仍然走果冻便签的 4 套变量，公众号默认薄荷奶糖、头条默认蜜桃布丁。 */

import {
  applyFilePanelStyleVars,
  articlePanelStyleOf,
} from "./file-panel-styles.js";

const ARTICLE_ARROW_SVG =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>';

const ARTICLE_GLYPHS = {
  wx: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M9 15h30a3 3 0 0 1 3 3v13a3 3 0 0 1-3 3H21l-8 6v-6h-4a3 3 0 0 1-3-3V18a3 3 0 0 1 3-3Z" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round"/><path d="M15 22h18M15 28h12" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>',
  tt: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="8" y="10" width="32" height="28" rx="4" fill="none" stroke="currentColor" stroke-width="3.2"/><path d="M14 18h12M14 24h20M14 30h16" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/><rect x="28" y="15" width="8" height="6" rx="1.4" fill="currentColor" opacity="0.85"/></svg>',
};

const ARTICLE_LABELS = { wx: "公众号文章", tt: "头条文章" };
const ARTICLE_TITLES = { wx: "公众号", tt: "头条文章" };
/* 136×211 是画布上文章面板的常规尺寸：以它为缩放基准，默认尺寸字号刚好是一倍 */
const ARTICLE_BASE_W = 136;
const ARTICLE_BASE_H = 211;

function articleKind(item) {
  return item?.type === "ttarticle" ? "tt" : "wx";
}

function articleTitleOf(item, kind) {
  return String(item?.title || "").trim() || String(item?.name || "").trim() || ARTICLE_TITLES[kind];
}

function articleExcerptOf(item) {
  return String(item?.excerpt || "").trim() || "空白文章 · 双击进入编辑";
}

export function articleMetaText(item) {
  return `${Math.max(0, Number(item?.wordCount) || 0)} 字 · ${Math.max(0, Number(item?.paraCount) || 0)} 段`;
}

export function createArticlePanelCard(item) {
  const kind = articleKind(item);
  const panel = document.createElement("div");
  panel.className = `canvas-file-panel canvas-article-panel is-${kind}`;
  panel.dataset.cat = kind;
  panel.dataset.kind = kind;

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
  glyph.innerHTML = ARTICLE_GLYPHS[kind];
  const type = document.createElement("span");
  type.className = "fp-type";
  type.textContent = ARTICLE_LABELS[kind];
  art.append(blob1, blob2, bubbles, glyph, type);

  const info = document.createElement("div");
  info.className = "fp-info";
  const name = document.createElement("span");
  name.className = "fp-name";
  const excerpt = document.createElement("span");
  excerpt.className = "fp-excerpt";
  const metaRow = document.createElement("span");
  metaRow.className = "fp-meta-row";
  const meta = document.createElement("span");
  meta.className = "fp-meta";
  const go = document.createElement("span");
  go.className = "fp-go";
  go.innerHTML = ARTICLE_ARROW_SVG;
  metaRow.append(meta, go);
  info.append(name, excerpt, metaRow);

  panel.append(art, info);
  syncArticlePanel(panel, item);
  return panel;
}

/* 改尺寸、改圆角、文章保存后刷新卡片内容，不重建节点 */
export function syncArticlePanel(panel, item) {
  if (!panel) return;
  const kind = articleKind(item);
  const style = articlePanelStyleOf({ ...item, type: item?.type });
  applyFilePanelStyleVars(panel, style);
  panel.dataset.cat = kind;
  panel.dataset.kind = kind;
  panel.classList.toggle("is-wx", kind === "wx");
  panel.classList.toggle("is-tt", kind === "tt");

  const w = Math.max(1, Number(item?.w) || ARTICLE_BASE_W);
  const h = Math.max(1, Number(item?.h) || ARTICLE_BASE_H);
  const scale = Math.max(0.72, Math.min(2.4, Math.sqrt((w * h) / (ARTICLE_BASE_W * ARTICLE_BASE_H))));
  panel.style.setProperty("--fp-scale", scale.toFixed(3));
  const radius = Number.isFinite(item?.radius) ? item.radius : style.radius;
  panel.style.borderRadius = `${Math.max(0, Math.round(radius))}px`;
  panel.classList.toggle("is-tiny", w < 84 || h < 72);
  panel.classList.toggle("is-compact", scale < 0.86);

  const label = ARTICLE_LABELS[kind] || "文章";
  const type = panel.querySelector(".fp-type");
  if (type) type.textContent = label;
  const name = panel.querySelector(".fp-name");
  const titleText = articleTitleOf(item, kind);
  if (name) name.textContent = titleText;
  const excerpt = panel.querySelector(".fp-excerpt");
  if (excerpt) excerpt.textContent = articleExcerptOf(item);
  const meta = panel.querySelector(".fp-meta");
  if (meta) meta.textContent = articleMetaText(item);
  panel.title = `${titleText} · ${label}`;
}