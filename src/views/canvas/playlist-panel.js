/* 画布歌单面板：歌单自己存一份音频、自己的曲目排序，所有增删管理都在面板里完成。
   播放器只接收一份只读快照，不承担歌单管理。 */

import {
  current,
  findItem,
  itemEls,
  promptDialog,
  refreshTree,
  scheduleItemsSave,
  showToast,
  store,
  syncItemElement,
} from "../canvas.js";
import { newId } from "../canvas-items/util.js";
import { confirmDialog } from "../dialog.js";

const AUDIO_RE = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i;
/* 歌单列表按固定行高做窗口化渲染：只挂当前可见区附近的几十行，避免 618 首一次生成整棵 DOM。 */
const ROW_HEIGHT = 50;
const ROW_OVERSCAN = 6;
const FALLBACK_LIST_VIEWPORT = 320;
const busyIds = new Set();
const probing = new Set();
let lastSnapshot = {
  context: "single",
  current: null,
  playlist: null,
  queue: [],
  playlistName: null,
};

let dropTarget = null;
let hoverPanelEl = null;

export function playlistKeyOf(canvasId, playlistId) {
  return `${canvasId}|${playlistId}`;
}

export function playlistTrackKeyOf(canvasId, playlistId, trackId) {
  return `${canvasId}|${playlistId}|${trackId}`;
}

function playlistTitles(item) {
  return String(item?.title || "").trim() || "未命名歌单";
}

function trackTitle(track) {
  return String(track?.title || "").trim() || "未命名音频";
}

function trackArtist(track) {
  return String(track?.artist || "").trim() || "未知歌手";
}

function formatDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "--:--";
  const total = Math.floor(value);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

function playlistTone(item) {
  const seed = `${item?.id || ""}:${item?.title || ""}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return hash % 6;
}

function coverLetterOf(item) {
  const title = playlistTitles(item).replace(/\s+/g, "");
  const first = Array.from(title)[0] || "♫";
  return /[a-z]/i.test(first) ? first.toUpperCase() : first;
}

/* ---------------- 面板 DOM 同步 ---------------- */

function applyRowStates(el, item) {
  const card = el.querySelector(".canvas-playlist-card");
  const canvasId = current?.meta?.id || "";
  const isPlaylistCurrent =
    lastSnapshot.context === "playlist" &&
    lastSnapshot.playlist === playlistKeyOf(canvasId, item.id);
  card?.classList.toggle("is-current", isPlaylistCurrent);
  const prefix = `${canvasId}|${item.id}|`;
  const currentTrackId =
    isPlaylistCurrent && typeof lastSnapshot.current === "string" && lastSnapshot.current.startsWith(prefix)
      ? lastSnapshot.current.slice(prefix.length)
      : "";
  for (const row of el.querySelectorAll(".canvas-playlist-row")) {
    const hit = row.dataset.trackId === currentTrackId;
    row.classList.toggle("is-current", hit);
    row.dataset.playing = hit ? "true" : "false";
  }
}

function createTrackRow(item, track, index) {
  const row = document.createElement("div");
  row.className = "canvas-playlist-row";
  row.dataset.trackId = track.id;
  row.setAttribute("role", "listitem");

  const play = document.createElement("button");
  play.type = "button";
  play.className = "canvas-playlist-row-play";
  play.title = "播放这首歌";
  play.setAttribute("aria-label", `播放 ${trackTitle(track)}`);
  play.innerHTML =
    '<svg class="canvas-playlist-row-play-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.4 2.8 12.8 8l-8.4 5.2z" fill="currentColor"/></svg>';

  const no = document.createElement("span");
  no.className = "canvas-playlist-row-no";
  no.textContent = String(index + 1);

  const lead = document.createElement("span");
  lead.className = "canvas-playlist-row-lead";
  lead.append(play, no);

  const info = document.createElement("div");
  info.className = "canvas-playlist-row-info";
  const title = document.createElement("div");
  title.className = "canvas-playlist-row-title";
  title.textContent = trackTitle(track);
  const artist = document.createElement("div");
  artist.className = "canvas-playlist-row-artist";
  artist.textContent = trackArtist(track);
  info.append(title, artist);

  const time = document.createElement("span");
  time.className = "canvas-playlist-row-time";
  time.textContent = formatDuration(track.duration);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "canvas-playlist-remove";
  remove.title = "从歌单移除";
  remove.setAttribute("aria-label", `从歌单移除 ${trackTitle(track)}`);
  remove.innerHTML =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg>';

  row.append(lead, info, time, remove);
  return row;
}

function applyBusyState(el, item) {
  const busy = busyIds.has(item.id);
  const card = el.querySelector(".canvas-playlist-card");
  card?.classList.toggle("is-busy", busy);
  const add = el.querySelector(".canvas-playlist-add");
  if (add) {
    add.disabled = busy;
    const span = add.querySelector("span");
    if (span) span.textContent = busy ? "导入中…" : "本地音频";
  }
}

function playlistWindowOf(list) {
  let win = list.querySelector(".canvas-playlist-window");
  if (!win) {
    win = document.createElement("div");
    win.className = "canvas-playlist-window";
    list.append(win);
  }
  return win;
}

function playlistVisibleRange(list, count) {
  if (count <= 0) return { start: 0, end: 0 };
  const viewport = list.clientHeight || FALLBACK_LIST_VIEWPORT;
  const scrollTop = Math.max(0, list.scrollTop);
  const first = Math.floor((scrollTop - 6) / ROW_HEIGHT);
  if (first >= count) {
    const tail = Math.max(0, count - Math.ceil(viewport / ROW_HEIGHT) - ROW_OVERSCAN * 2);
    return { start: tail, end: count };
  }
  const last = Math.ceil((scrollTop + viewport - 6) / ROW_HEIGHT);
  return {
    start: Math.max(0, first - ROW_OVERSCAN),
    end: Math.min(count, Math.max(first + 1, last) + ROW_OVERSCAN),
  };
}

function renderPlaylistRows(el, item, force = false) {
  const list = el?.querySelector(".canvas-playlist-list");
  if (!list) return;
  const tracks = Array.isArray(item.tracks) ? item.tracks : [];
  const win = playlistWindowOf(list);
  const totalHeight = tracks.length * ROW_HEIGHT;
  const heightText = `${totalHeight}px`;
  if (win.style.height !== heightText) win.style.height = heightText;
  const sig = JSON.stringify(
    tracks.map((track) => [track.id, track.title, track.artist, track.duration]),
  );
  if (list.__playlistSig !== sig) {
    list.__playlistSig = sig;
    force = true;
  }
  const { start, end } = playlistVisibleRange(list, tracks.length);
  const state = list.__playlistVirtual || (list.__playlistVirtual = { start: -1, end: -1, sig: "" });
  if (!force && state.start === start && state.end === end && state.sig === sig) return;
  state.start = start;
  state.end = end;
  state.sig = sig;
  const rows = [];
  for (let index = start; index < end; index += 1) {
    const row = createTrackRow(item, tracks[index], index);
    row.style.transform = `translateY(${index * ROW_HEIGHT}px)`;
    rows.push(row);
  }
  win.replaceChildren(...rows);
  applyRowStates(el, item);
}

function refreshPlaylistRows(el) {
  if (!el?.isConnected) return;
  const id = el.dataset.id;
  const item = id ? findItem(id) : null;
  if (!item || item.type !== "playlist") return;
  renderPlaylistRows(el, item);
}

export function syncPlaylistPanel(el, item) {
  if (!el || !item || item.type !== "playlist") return;
  const card = el.querySelector(".canvas-playlist-card");
  if (!card) return;
  const radius = Number.isFinite(item.radius) ? item.radius : 10;
  card.style.borderRadius = `${radius}px`;
  card.dataset.tone = String(playlistTone(item));

  const titleEl = el.querySelector(".canvas-playlist-title");
  if (titleEl) titleEl.textContent = playlistTitles(item);
  titleEl?.setAttribute("title", playlistTitles(item));
  const coverLetter = el.querySelector(".canvas-playlist-cover-letter");
  if (coverLetter) coverLetter.textContent = coverLetterOf(item);
  const count = el.querySelector(".canvas-playlist-count");
  if (count) count.textContent = `${item.tracks.length} 首`;

  const playAll = el.querySelector(".canvas-playlist-playall");
  if (playAll) {
    playAll.disabled = item.tracks.length === 0;
    playAll.classList.toggle("is-empty", item.tracks.length === 0);
  }
  applyBusyState(el, item);

  const list = el.querySelector(".canvas-playlist-list");
  const empty = el.querySelector(".canvas-playlist-empty");
  if (list) {
    list.hidden = item.tracks.length === 0;
    renderPlaylistRows(el, item);
  }
  if (empty) empty.hidden = item.tracks.length > 0;
  applyRowStates(el, item);
}

export function syncPlaylistPanelStates(snapshot) {
  if (!snapshot) return;
  lastSnapshot = { ...lastSnapshot, ...snapshot };
  const canvasId = current?.meta?.id || "";
  if (!canvasId) return;
  for (const [id, el] of itemEls) {
    const item = findItem(id);
    if (!item || item.type !== "playlist") continue;
    applyRowStates(el, item);
  }
}

/* ---------------- 播放 ---------------- */

export function playlistTracksForPlayer(item, canvasId) {
  if (!item || item.type !== "playlist" || !canvasId) return [];
  return (item.tracks || [])
    .filter((track) => track && track.src)
    .map((track) => ({
      key: playlistTrackKeyOf(canvasId, item.id, track.id),
      canvas: canvasId,
      itemId: track.id,
      src: track.src,
      linked: false,
      title: trackTitle(track),
      artist: String(track.artist || "").trim(),
      category: "",
      scope: "playlist",
      playlistId: item.id,
    }));
}

export async function playPlaylistItem(item, startTrackId = "") {
  if (!current || !item) return;
  const live = findItem(item.id);
  if (!live || live.type !== "playlist") return;
  const canvasId = current.meta.id;
  const tracks = playlistTracksForPlayer(live, canvasId);
  if (!tracks.length) {
    showToast("这份歌单还没有歌");
    return;
  }
  const startKey = startTrackId ? playlistTrackKeyOf(canvasId, live.id, startTrackId) : tracks[0].key;
  try {
    const next = await store.musicPlayPlaylist(
      playlistKeyOf(canvasId, live.id),
      playlistTitles(live),
      tracks,
      startKey,
    );
    if (next) syncPlaylistPanelStates(next);
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

/* ---------------- 增删与排序 ---------------- */

async function removeTrackFromPlaylist(item, track) {
  if (!current || !item || !track) return;
  const ok = await confirmDialog({
    title: "从歌单移除",
    message: `确认从「${playlistTitles(item)}」移除「${trackTitle(track)}」？\n音频副本和歌词会移到系统回收站。`,
    okText: "移除",
    danger: true,
  });
  /* 等确认的这段时间里画布可能被切走、曲目也可能已被移除，重新核对再动 */
  if (!ok || !current) return;
  const livePlaylist = findItem(item.id);
  if (livePlaylist?.type !== "playlist" || !livePlaylist.tracks.some((one) => one.id === track.id)) return;
  const canvasId = current.meta.id;
  try {
    await store.deletePlaylistTrack(canvasId, item.id, track.id, track.src);
  } catch (error) {
    showToast(String(error?.message || error));
    return;
  }
  const live = findItem(item.id);
  if (!live || live.type !== "playlist") return;
  live.tracks = live.tracks.filter((one) => one.id !== track.id);
  const el = itemEls.get(item.id);
  if (el) syncPlaylistPanel(el, live);
  scheduleItemsSave();
  /* 如果播放器正按这份歌单放歌，同时把已删曲目从只读队列里拿掉 */
  void store
    .musicRemove(playlistTrackKeyOf(canvasId, live.id, track.id))
    .then((next) => next && syncPlaylistPanelStates(next))
    .catch(() => {});
}

/* ---------------- 音频导入 ---------------- */

async function probeTrackDuration(canvasId, playlistId, trackId) {
  const key = `${canvasId}|${playlistId}|${trackId}`;
  if (probing.has(key)) return;
  probing.add(key);
  try {
    const item = findItem(playlistId);
    const track = item?.tracks?.find((one) => one.id === trackId);
    if (!item || item.type !== "playlist" || !track || !track.src || track.duration > 0) return;
    const url = await store.playlistAudioUrl(canvasId, track.src);
    const duration = await new Promise((resolve) => {
      const audio = new Audio();
      audio.preload = "metadata";
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        audio.removeAttribute("src");
        audio.load();
        resolve(value);
      };
      const timer = window.setTimeout(() => finish(0), 8000);
      audio.addEventListener(
        "loadedmetadata",
        () => {
          const raw = audio.duration;
          finish(Number.isFinite(raw) && raw > 0 ? Math.round(raw * 10) / 10 : 0);
        },
        { once: true },
      );
      audio.addEventListener("error", () => finish(0), { once: true });
      audio.src = url;
    });
    if (!duration) return;
    const live = findItem(playlistId);
    const liveTrack = live?.tracks?.find((one) => one.id === trackId);
    if (!live || !liveTrack) return;
    liveTrack.duration = duration;
    scheduleItemsSave();
    const el = itemEls.get(playlistId);
    const row = [...(el?.querySelectorAll(".canvas-playlist-row") || [])].find(
      (one) => one.dataset.trackId === trackId,
    );
    const time = row?.querySelector(".canvas-playlist-row-time");
    if (time) time.textContent = formatDuration(duration);
  } catch {
    /* 探时长失败就保留占位，不影响播放 */
  } finally {
    probing.delete(key);
  }
}

async function importPlaylistAudioEntries(itemLike, entries) {
  if (!current || !itemLike || !entries.length) return { added: 0, failed: 0 };
  const canvasId = current.meta.id;
  const playlistId = itemLike.id;
  if (busyIds.has(playlistId)) return { added: 0, failed: 0 };
  busyIds.add(playlistId);
  const el = itemEls.get(playlistId);
  const initial = findItem(playlistId);
  if (el && initial) syncPlaylistPanel(el, initial);
  let added = 0;
  let failed = 0;
  for (const entry of entries) {
    if (!current || current.meta.id !== canvasId) break;
    const live = findItem(playlistId);
    if (!live || live.type !== "playlist") break;
    try {
      const picked = await store.importPlaylistAudio(canvasId, playlistId, entry.path);
      const again = findItem(playlistId);
      if (!again || again.type !== "playlist") break;
      const fallbackTitle = String(picked.name || "").replace(/\.[^./\\]+$/, "").trim() || "未命名音频";
      const track = {
        id: newId(),
        src: picked.rel,
        title: String(entry.title || "").trim() || fallbackTitle,
        artist: String(entry.artist || "").trim(),
        duration: 0,
      };
      again.tracks.push(track);
      added += 1;
      const nowEl = itemEls.get(playlistId);
      if (nowEl) syncPlaylistPanel(nowEl, again);
      scheduleItemsSave();
      void probeTrackDuration(canvasId, playlistId, track.id);
    } catch {
      failed += 1;
    }
  }
  busyIds.delete(playlistId);
  const liveEl = itemEls.get(playlistId);
  const liveItem = findItem(playlistId);
  if (liveEl && liveItem) syncPlaylistPanel(liveEl, liveItem);
  if (liveItem) refreshTree();
  return { added, failed };
}

export async function addPlaylistAudioPaths(itemLike, paths) {
  if (!itemLike || itemLike.type !== "playlist") return 0;
  const audioPaths = (Array.isArray(paths) ? paths : []).filter(
    (one) => typeof one === "string" && AUDIO_RE.test(one),
  );
  if (!audioPaths.length) {
    if (paths?.length) showToast("只支持 mp3、wav、ogg、m4a、flac 等音频文件");
    return 0;
  }
  const { added, failed } = await importPlaylistAudioEntries(
    itemLike,
    audioPaths.map((path) => ({ path })),
  );
  if (added > 0) {
    showToast(`已添加 ${added} 首${failed ? `，${failed} 首失败` : ""}`);
  } else if (failed) {
    showToast("音频没能加进歌单");
  }
  return added;
}

/* 把单曲面板拖进/复制到歌单：拷一份到歌单自己的目录，单曲面板原文件不碰 */
export async function copyAudioPanelsToPlaylist(playlistLike, audioItems) {
  if (!current || !playlistLike || playlistLike.type !== "playlist") return 0;
  const livePlaylist = findItem(playlistLike.id);
  if (!livePlaylist || livePlaylist.type !== "playlist") return 0;
  const canvasId = current.meta.id;
  const entries = [];
  let failed = 0;
  for (const audio of audioItems || []) {
    if (!audio || audio.type !== "audio" || !audio.src) continue;
    try {
      const path = await store.audioPath(canvasId, audio.src, Boolean(audio.linked));
      if (!path) {
        failed += 1;
        continue;
      }
      const fallbackTitle =
        String(audio.title || "").trim() ||
        String(audio.name || "").replace(/\.[^./\\]+$/, "").trim() ||
        "未命名音频";
      entries.push({
        path,
        title: fallbackTitle,
        artist: String(audio.artist || "").trim(),
      });
    } catch {
      failed += 1;
    }
  }
  if (!entries.length) {
    showToast("没有可复制的音频");
    return 0;
  }
  const { added, failed: importFailed } = await importPlaylistAudioEntries(livePlaylist, entries);
  const totalFailed = failed + importFailed;
  if (added > 0) {
    const live = findItem(livePlaylist.id);
    showToast(`已复制 ${added} 首到「${playlistTitles(live || livePlaylist)}」${totalFailed ? `，${totalFailed} 首失败` : ""}`);
  } else if (totalFailed) {
    showToast("音频没能复制进歌单");
  }
  return added;
}

/* ---------------- 改名 ---------------- */

export async function renamePlaylistPanel(item) {
  if (!item || item.type !== "playlist") return;
  const name = await promptDialog({
    title: "修改歌单名",
    label: "歌单名称",
    value: playlistTitles(item),
    okText: "保存",
    validate: (text) => (String(text).trim() ? "" : "歌单得有个名字"),
  });
  if (name === null) return;
  item.title = String(name).trim().slice(0, 80) || "未命名歌单";
  scheduleItemsSave();
  refreshTree();
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
}

/* ---------------- 与画布其他模块配合 ---------------- */

/* 单曲面板拖到歌单面板上方时：找到指针下面真正的那块歌单面板 */
export function playlistDropTargetAt(clientX, clientY, ignoreIds) {
  const stack = document.elementsFromPoint?.(clientX, clientY) || [];
  for (const node of stack) {
    const panelEl = node?.closest?.(".canvas-item-playlist");
    if (!panelEl) continue;
    const id = panelEl.dataset.id;
    if (ignoreIds?.has?.(id)) continue;
    const item = findItem(id);
    if (item?.type === "playlist") return { item, el: panelEl };
  }
  return null;
}

export function syncPlaylistDropHover(event, active, ignoreIds) {
  const hit = active ? playlistDropTargetAt(event.clientX, event.clientY, ignoreIds) : null;
  const nextEl = hit?.el || null;
  if (hoverPanelEl && hoverPanelEl !== nextEl) hoverPanelEl.classList.remove("is-audio-drop-target");
  hoverPanelEl = nextEl;
  if (nextEl) nextEl.classList.add("is-audio-drop-target");
}

/* ---------------- 事件绑定 ---------------- */

export function attachPlaylistPanel(el, item) {
  if (!el || el.__playlistBound) return;
  el.__playlistBound = true;
  const card = el.querySelector(".canvas-playlist-card");
  if (!card) return;
  /* 从视口外回到视野时按当前列表高度补一次窗口；平时滚动只换可见区那几十行。 */
  el.__onShown = () => refreshPlaylistRows(el);

  /* 点按钮、曲目列表时不要把画布拖拽/框选/快捷键引走；标题区域跟面板一起选中/拖动 */
  card.addEventListener("pointerdown", (event) => {
    if (event.target.closest(".canvas-playlist-actions, .canvas-playlist-body")) {
      event.stopPropagation();
    }
  });
  card.addEventListener("click", (event) => {
    if (event.target.closest(".canvas-playlist-actions, .canvas-playlist-body")) {
      event.stopPropagation();
    }
  });

  el.querySelector(".canvas-playlist-playall")?.addEventListener("click", () => {
    void playPlaylistItem(item);
  });

  el.querySelector(".canvas-playlist-add")?.addEventListener("click", async () => {
    if (busyIds.has(item.id)) return;
    try {
      const paths = await store.pickCanvasAudios();
      if (!paths?.length) return;
      const live = findItem(item.id);
      if (live) await addPlaylistAudioPaths(live, paths);
    } catch (error) {
      showToast(String(error?.message || error));
    }
  });

  const list = el.querySelector(".canvas-playlist-list");
  let scrollRaf = 0;
  list?.addEventListener(
    "scroll",
    () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        refreshPlaylistRows(el);
      });
    },
    { passive: true },
  );
  list?.addEventListener("click", (event) => {
    const row = event.target.closest(".canvas-playlist-row");
    if (!row) return;
    const live = findItem(item.id);
    if (!live) return;
    const track = live.tracks.find((one) => one.id === row.dataset.trackId);
    if (!track) return;
    if (event.target.closest(".canvas-playlist-remove")) {
      event.stopPropagation();
      void removeTrackFromPlaylist(live, track);
      return;
    }
    void playPlaylistItem(live, track.id);
  });
}