/* 电子书封面卡：果冻书签面板。
 * 一张果冻胶囊卡：顶部「电子书 + 体积」、中间 0.74 书封、底部两行书名作者；
 * 选中后由根元素 .canvas-item.is-selected 触发书签丝带滑下、「已选 ✓」替换体积。
 * 封面地址来自 asset:// 跨源，无法用 canvas 取色，这里把同一张封面放大模糊垫在底层，
 * 再叠一层白色果冻膜，底色就会跟着书封走。 */

import { coverLabels, ensureCover } from "../canvas/cover.js";
import { current } from "../canvas.js";
import { EBOOK_PANEL_RADIUS, EBOOK_PANEL_STYLE_ID } from "./constants.js";

const TONES = ["orange", "red", "green", "blue", "sky"];

const GO_SVG =
  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 10h10M10 5.5l4.5 4.5-4.5 4.5"/></svg>';

const BOOK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6.5C10.4 5.2 8.2 4.6 5 4.6v12.2c3.2 0 5.4.6 7 1.9 1.6-1.3 3.8-1.9 7-1.9V4.6c-3.2 0-5.4.6-7 1.9z"/><path d="M12 6.5v12.2"/></svg>';

function toneOf(item) {
  const seed = `${item?.id || ""}|${item?.title || ""}|${item?.name || ""}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return TONES[hash % TONES.length];
}

function formatSize(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, Number(bytes) || 0);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function formatLabel(item) {
  const pick = (text) => {
    const hit = String(text || "").match(/\.([^./\\]{1,6})$/);
    return hit ? hit[1].toUpperCase() : "";
  };
  return pick(item?.ext) || pick(item?.name) || pick(item?.src) || "BOOK";
}

function paintLabels(panel, item) {
  const { title, author } = coverLabels(item);
  const sizeEl = panel.querySelector(".ep-size");
  const savedEl = panel.querySelector(".ep-saved");
  const titleEl = panel.querySelector(".ep-title");
  const authorEl = panel.querySelector(".ep-author");
  const fmtEl = panel.querySelector(".ep-fmt");
  if (titleEl) titleEl.textContent = title;
  if (authorEl) authorEl.textContent = author;
  if (fmtEl) fmtEl.textContent = formatLabel(item);
  const bytes = Math.max(0, Number(item?.size) || 0);
  if (sizeEl) sizeEl.textContent = bytes > 0 ? formatSize(bytes) : "";
  if (savedEl) savedEl.textContent = "已选 ✓";
  panel.dataset.tone = toneOf(item);
  panel.title = author ? `${title} · ${author}` : title;
}

/* 同一套懒加载：进视野才让后端解包/取封面 */
let panelCoverObserver = null;
const panelCoverHooks = new WeakMap();

function watchPanelCover(panel, item) {
  if (!panelCoverObserver) {
    panelCoverObserver = new IntersectionObserver(
      (entries, io) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          io.unobserve(entry.target);
          panelCoverHooks.get(entry.target)?.();
        }
      },
      { rootMargin: "600px 600px" },
    );
  }
  panelCoverHooks.set(panel, () => void loadPanelCover(panel, item));
  panelCoverObserver.observe(panel);
}

async function loadPanelCover(panel, item) {
  const canvasId = current?.meta?.id;
  if (!canvasId) return;
  let url = null;
  try {
    url = await ensureCover(canvasId, item);
  } catch {
    url = null;
  }
  if (!panel.isConnected) return;
  /* 取封面时可能才从 EPUB 元数据里解析出书名作者，这里补一次字 */
  paintLabels(panel, item);
  if (!url) return;
  const img = panel.querySelector(".ep-cover-img");
  const wash = panel.querySelector(".ep-wash");
  if (img) {
    img.src = url;
    img.classList.add("is-ready");
  }
  if (wash) wash.src = url;
  panel.classList.add("has-cover");
}

export function syncEbookPanel(panel, item) {
  if (!panel) return;
  paintLabels(panel, item);
  const w = Math.max(1, Number(item?.w) || 168);
  const h = Math.max(1, Number(item?.h) || 300);
  const scale = Math.max(0.72, Math.min(2.4, Math.sqrt((w * h) / (168 * 300))));
  panel.style.setProperty("--ep-scale", scale.toFixed(3));
  const radius = Number.isFinite(item?.radius) ? item.radius : EBOOK_PANEL_RADIUS;
  panel.style.borderRadius = `${Math.max(0, Math.round(radius))}px`;
  panel.dataset.style = EBOOK_PANEL_STYLE_ID;
  panel.classList.toggle("is-tiny", w < 84 || h < 80);
  panel.classList.toggle("is-compact", scale < 0.86);
}

export function createEbookPanelCard(item) {
  const panel = document.createElement("div");
  panel.className = "canvas-ebook-panel";
  panel.dataset.style = EBOOK_PANEL_STYLE_ID;

  const bg = document.createElement("div");
  bg.className = "ep-bg";
  bg.setAttribute("aria-hidden", "true");
  const wash = document.createElement("img");
  wash.className = "ep-wash";
  wash.alt = "";
  wash.decoding = "async";
  wash.draggable = false;
  bg.append(wash);

  const ribbon = document.createElement("span");
  ribbon.className = "ep-ribbon";
  ribbon.setAttribute("aria-hidden", "true");

  const topline = document.createElement("div");
  topline.className = "ep-topline";
  const kind = document.createElement("span");
  kind.className = "ep-kind";
  kind.textContent = "电子书";
  const size = document.createElement("span");
  size.className = "ep-size";
  const saved = document.createElement("span");
  saved.className = "ep-saved";
  topline.append(kind, size, saved);

  const cover = document.createElement("div");
  cover.className = "ep-cover";
  const img = document.createElement("img");
  img.className = "ep-cover-img";
  img.alt = "";
  img.decoding = "async";
  img.draggable = false;
  const mark = document.createElement("span");
  mark.className = "ep-cover-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.innerHTML = BOOK_SVG;
  const go = document.createElement("span");
  go.className = "ep-go";
  go.setAttribute("aria-hidden", "true");
  go.innerHTML = GO_SVG;
  cover.append(mark, img, go);

  const info = document.createElement("div");
  info.className = "ep-info";
  const title = document.createElement("div");
  title.className = "ep-title";
  const byline = document.createElement("div");
  byline.className = "ep-byline";
  const author = document.createElement("span");
  author.className = "ep-author";
  const fmt = document.createElement("span");
  fmt.className = "ep-fmt";
  byline.append(author, fmt);
  info.append(title, byline);

  panel.append(bg, ribbon, topline, cover, info);
  syncEbookPanel(panel, item);
  watchPanelCover(panel, item);
  return panel;
}