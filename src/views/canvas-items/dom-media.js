/* canvas-items/dom-media.js —— 从 canvas-items.js 拆出（导出名不变，入口统一 re-export）。 */

import { missingLabel } from "./dom-connectors.js";
import { TABLE_MAX_COLS, TABLE_MAX_ROWS } from "./dom-elements.js";
import { coverArtPalette, customCoverUrl, ensureVideoCover } from "../canvas/cover.js";
import { scheduleItemsSave, store } from "../canvas.js";

export function parseDelimited(text, delim) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') {
        field += ch;
      } else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = false;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") field += ch;
  }
  if (quoted) return null;
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

export function createDelimitedTable(text, delim) {
  const rows = parseDelimited(text, delim);
  if (!rows || rows.length < 2) return null;
  const widest = Math.max(...rows.slice(0, 20).map((row) => row.length));
  if (widest < 2) return null;
  const cols = Math.min(widest, TABLE_MAX_COLS);

  const table = document.createElement("table");
  table.className = "canvas-file-table";
  const head = document.createElement("thead");
  head.append(tableRow(rows[0], cols, "th"));
  const body = document.createElement("tbody");
  for (const row of rows.slice(1, TABLE_MAX_ROWS + 1)) body.append(tableRow(row, cols, "td"));
  table.append(head, body);
  return table;
}

export function tableRow(cells, cols, tag) {
  const tr = document.createElement("tr");
  for (let i = 0; i < cols; i += 1) {
    const cell = document.createElement(tag);
    cell.textContent = cells[i] ?? "";
    tr.append(cell);
  }
  return tr;
}

export const AUDIO_NOTE_SVG = `
  <svg class="canvas-audio-note" viewBox="0 0 20 20" aria-hidden="true">
    <path d="M7.6 14.2V5.7l7-1.5v8.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="5.9" cy="14.6" r="2.1" fill="currentColor"/>
    <circle cx="12.9" cy="13.1" r="2.1" fill="currentColor"/>
  </svg>
  <span class="canvas-audio-bars" aria-hidden="true"><i></i><i></i><i></i></span>`;

export const AUDIO_PLAY_SVG = `
  <svg class="canvas-audio-play" viewBox="0 0 20 20" aria-hidden="true">
    <path d="M7.2 4.9v10.2L15 10z" fill="currentColor"/>
  </svg>`;

export const MUSIC_QUEUED_SVG = `
  <svg class="canvas-music-queued" viewBox="0 0 20 20" aria-hidden="true">
    <path d="M4 5.2h8M4 10h6M4 14.8h5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
    <path d="m12.3 14.2 1.8 1.8 3.4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

/* 加入歌单：一个音符加一个加号，和播放键并排 */
const MUSIC_PLAYLIST_SVG = `
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <path d="M6.4 14.6V5.2l7-1.5v8.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="4.7" cy="14.7" r="1.8" fill="currentColor"/>
    <circle cx="11.7" cy="12.7" r="1.8" fill="currentColor"/>
    <path d="M15.6 14.4v4M13.6 16.4h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`;

export function musicPanelKey(item, canvasId) {
  return `${canvasId || ""}|${item?.id || ""}`;
}

export function formatSize(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, Number(bytes) || 0);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/* 块上显示的名字：用户填的片名/歌名优先，否则用文件名（去掉扩展名） */
export function mediaLabel(item) {
  const name = String(item?.name || "");
  const base = name.replace(/\.[^./\\]+$/, "").trim();
  const custom = String(item?.title || "").trim();
  return custom || base || (item?.type === "audio" ? "未命名音频" : "未命名视频");
}

export function mediaExt(item) {
  const name = String(item?.name || "");
  const hit = name.match(/\.([^./\\]+)$/);
  return hit ? hit[1].toUpperCase() : "";
}

export const VIDEO_CURTAIN_SVG = `
  <svg viewBox="0 0 44 44" aria-hidden="true">
    <circle cx="22" cy="22" r="20.5" fill="rgba(0,0,0,0.42)" stroke="rgba(255,255,255,0.86)" stroke-width="1.5"/>
    <path d="M17.6 14.3v15.4L30.4 22z" fill="#fff"/>
  </svg>`;

export function createMediaCoverCard(item) {
  const isAudio = item.type === "audio";
  const card = document.createElement("div");
  card.className = `canvas-media-cover${isAudio ? " is-audio" : " is-video"}`;
  /* 选了预制封面时，底部遮罩和字色跟着封面墨色走（浅色封面用深字） */
  const palette = coverArtPalette(item);
  card.classList.toggle("is-preset-cover", Boolean(palette));
  if (palette) {
    card.style.setProperty("--cover-ink", palette.ink);
    card.style.setProperty("--cover-shade", palette.shade);
    card.style.setProperty("--cover-acc", palette.acc);
  }

  const art = document.createElement("div");
  art.className = "canvas-media-cover-art";
  art.innerHTML = isAudio ? AUDIO_NOTE_SVG : VIDEO_CURTAIN_SVG;

  /* 用户设过封面时这张图才亮起来（hydrateMediaCover 负责填 src），
     没设过就是透明的，底下那层渐变 + 图标照样好看 */
  const img = document.createElement("img");
  img.className = "canvas-media-cover-img";
  img.alt = "";
  img.decoding = "async";
  img.draggable = false;

  /* 中央的播放角标：圆底 + 三角，鼠标不在也一直亮着 */
  const badge = document.createElement("span");
  badge.className = "canvas-media-cover-badge";
  badge.innerHTML = isAudio
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16.5V7.2l9 4.65z" /></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>';

  const meta = document.createElement("div");
  meta.className = "canvas-media-cover-meta";

  const title = document.createElement("div");
  title.className = "canvas-media-cover-title";
  const label = mediaLabel(item);
  title.textContent = label;
  title.title = label;

  const sub = document.createElement("div");
  sub.className = "canvas-media-cover-sub";
  const kind = isAudio ? "音频" : "视频";
  const ext = mediaExt(item);
  const size = Number(item.size) > 0 ? formatSize(item.size) : "";
  /* 副标题：视频 · MP4 · 12.3 MB（没扩展名就只写"视频"） */
  sub.textContent = [ext ? `${kind} · ${ext}` : kind, size].filter(Boolean).join(" · ");

  meta.append(title, sub);
  art.append(img, badge);
  card.append(art, meta);
  return card;
}

/* 音乐面板：这里只负责曲目信息和“投递到播放器”，真正的播放控制全在独立窗口。 */
export function createMusicPanel(item, options = {}) {
  const card = document.createElement("div");
  card.className = "canvas-music-card";

  const icon = document.createElement("div");
  icon.className = "canvas-music-icon";
  icon.innerHTML = AUDIO_NOTE_SVG;

  const info = document.createElement("div");
  info.className = "canvas-music-info";
  const title = document.createElement("div");
  title.className = "canvas-music-title";
  title.textContent = String(item.title || "").trim() || mediaLabel(item);
  title.title = title.textContent;
  const meta = document.createElement("div");
  meta.className = "canvas-music-meta";
  const artist = String(item.artist || "").trim() || "未知歌手";
  const category = String(item.category || "").trim() || "未分类";
  meta.textContent = `${artist} · ${category}`;
  meta.title = meta.textContent;
  info.append(title, meta);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "canvas-music-play";
  button.dataset.musicKey = musicPanelKey(item, options.canvasId || "");
  button.dataset.musicState = "idle";
  button.title = "加入播放列表并播放";
  button.setAttribute("aria-label", button.title);
  button.innerHTML = `${AUDIO_PLAY_SVG.replace("canvas-audio-play", "canvas-music-play-icon")}${MUSIC_QUEUED_SVG}`;
  button.addEventListener("pointerdown", (event) => event.stopPropagation());
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    options.onMusicPlay?.(item);
  });

  /* 播放键右边：加入歌单。点一下在卡片右侧弹歌单列表（勾选即加入/移出） */
  const addButton = document.createElement("button");
  addButton.type = "button";
  addButton.className = "canvas-music-add";
  addButton.title = "加入歌单";
  addButton.setAttribute("aria-label", addButton.title);
  addButton.innerHTML = MUSIC_PLAYLIST_SVG;
  addButton.addEventListener("pointerdown", (event) => event.stopPropagation());
  addButton.addEventListener("click", (event) => {
    event.stopPropagation();
    options.onMusicPlaylist?.(item, addButton);
  });

  card.append(icon, info, button, addButton);
  return card;
}

/* 把用户设的封面换上。没设过就什么也不做，卡片保持渐变底。 */
export async function hydrateMediaCover(card, item, canvasId) {
  if (!card || !canvasId) return;
  const url = await customCoverUrl(canvasId, item);
  if (!url || !card.isConnected) return;
  paintCover(card, url);
}

/* 封面地址两处都记：src 现在挂上，data-src 留着底。
   离开视野两屏后裁剪会撤掉 src 把解码位图还回去，回视野时 syncLazyImages
   再从 data-src 挂回来 —— 和图片块走的是同一条懒加载通道。 */
function paintCover(card, url) {
  const img = card.querySelector(".canvas-media-cover-img");
  if (!img || !url) return;
  img.dataset.src = url;
  img.src = url;
  const host = card.closest(".canvas-item");
  if (host) host.__imgReady = true;
  /* 挂上了就到底：裁剪再问也不重新抽帧；src 被撤了会从 data-src 自己挂回来 */
  card.__posterDone = true;
  card.classList.add("has-cover");
}

/* 视频缩略图的封面：用户设过就用那张；没设过就让后端抽一帧。
 * 抽帧要起 ffmpeg 进程，所以只在卡片真的进了视野才做——
 * 一屏几十个视频块不该在进画布的头一秒就全排上队。
 *
 * 这里不再自己挂 IntersectionObserver：裁剪本来每帧就知道哪块在视野里，
 * 由它调 el.__mountCover() 更省事，也省掉几百个观察者。
 * 同一个块重复调用是安全的——ensureVideoCover 里有 inflight 去重。 */
/* 老块没存体积时补一次：拿绝对路径查文件大小，写回 item 刷新副标题并存盘。
   拿不到就静默跳过，不打扰用户。 */
async function fillVideoSize(card, item, canvasId) {
  if (card.__sizeTried) return;
  card.__sizeTried = true;
  try {
    /* canvas_video_url 的第一个参数是画布 id，不是块 id */
    const path = await store.videoPath(canvasId, item.src, Boolean(item.linked));
    if (!path) return;
    const info = await store.videoInfo(path);
    const size = Math.max(0, Number(info?.size) || 0);
    if (!size) return;
    item.size = size;
    const sub = card.querySelector(".canvas-media-cover-sub");
    if (sub) {
      const kind = item.type === "audio" ? "音频" : "视频";
      const ext = mediaExt(item);
      sub.textContent = [ext ? `${kind} · ${ext}` : kind, formatSize(size)].join(" · ");
    }
    scheduleItemsSave?.();
  } catch {
    /* 片子搬走或没权限：不显示大小即可，别的照常 */
  }
}

export function hydrateVideoPoster(card, item, canvasId) {
  if (!card || !canvasId || !item?.src) return;
  /* 老视频块没记体积：建卡时按文件补一次（canvasId 这里就有，不用等视野） */
  if (item.type === "video" && !(Number(item.size) > 0)) void fillVideoSize(card, item, canvasId);
  card.__paintPoster = () => {
    /* 裁剪每帧都会来问一句，这里必须有闸：成了就不再问，败了也只试一次
       —— 片子坏了的话，每帧重排一次 ffmpeg 比没封面糟得多 */
    if (card.__posterDone || card.__posterPending || card.__posterTried) return;
    card.__posterTried = true;
    card.__posterPending = true;
    void paintPoster(card, item, canvasId).finally(() => {
      card.__posterPending = false;
    });
  };
}

async function paintPoster(card, item, canvasId) {
  /* 用户设过封面就一直用那张；点过「移除封面」的保持渐变底，都不再起 ffmpeg */
  if (item.coverCustom && item.coverKey) {
    await hydrateMediaCover(card, item, canvasId);
    return;
  }
  if (item.coverOff) return;
  const url = await ensureVideoCover(canvasId, item);
  if (!url || !card.isConnected) return;
  paintCover(card, url);
}
