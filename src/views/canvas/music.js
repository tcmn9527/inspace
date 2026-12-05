/* 画布音乐面板与独立播放器之间的共享队列。 */

import { current, findItem, itemEls, selectedIds, showToast } from "../canvas.js";
import { musicPanelKey } from "../canvas-items/dom-media.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

let snapshot = { queue: [], current: null, mode: "sequential", position: 0, volume: 0.8 };
let initialized = false;

function audioTrackOf(item, canvasId) {
  if (!item || item.type !== "audio" || !item.src || !canvasId) return null;
  return {
    key: musicPanelKey(item, canvasId),
    canvas: canvasId,
    itemId: item.id,
    src: item.src,
    linked: Boolean(item.linked),
    title: String(item.title || "").trim() || musicFallbackTitle(item),
    artist: String(item.artist || "").trim(),
    category: String(item.category || "").trim(),
  };
}

function musicFallbackTitle(item) {
  return String(item?.name || "").replace(/\.[^./\\]+$/, "").trim() || "未命名音频";
}

function sortTracks(items) {
  return [...items].sort((a, b) => (a.y || 0) - (b.y || 0) || (a.x || 0) - (b.x || 0));
}

function applySnapshot(next, autoplay = false) {
  if (!next) return;
  snapshot = { ...snapshot, ...next, autoplay };
  syncMusicPanelStates();
}

export function isMusicQueued(item) {
  if (!item || !current) return false;
  return snapshot.queue.some((track) => track.key === musicPanelKey(item, current.meta.id));
}

export function isMusicCurrent(item) {
  if (!item || !current) return false;
  return snapshot.current === musicPanelKey(item, current.meta.id);
}

export function musicCanvasTrack(item) {
  return audioTrackOf(item, current?.meta?.id || "");
}

export async function enqueueMusicFromPanel(clicked) {
  if (!current || !clicked || clicked.type !== "audio") return;
  const canvasId = current.meta.id;
  const selected = [...selectedIds]
    .map((id) => findItem(id))
    .filter((item) => item?.type === "audio" && item.src);
  let source = selectedIds.has(clicked.id) && selected.length ? selected : [clicked];
  source = [clicked, ...sortTracks(source.filter((item) => item.id !== clicked.id))];
  const tracks = source.map((item) => audioTrackOf(item, canvasId)).filter(Boolean);
  if (!tracks.length) return;
  try {
    const result = await invoke("music_enqueue", { tracks });
    applySnapshot(result.snapshot, Boolean(result.snapshot?.autoplay));
    if (result.was_open) {
      await invoke("open_music_player").catch(() => {});
    }
    if (!result.added) {
      if (!result.snapshot?.windowOpen) {
        await invoke("open_music_player");
        showToast("播放列表已打开");
      } else {
        showToast("播放器已显示");
      }
    } else if (result.was_open) {
      showToast(`已加入播放列表 · ${result.added} 首${result.skipped ? `，跳过 ${result.skipped} 首` : ""}`);
    } else {
      showToast(`已打开播放器并开始播放${result.added > 1 ? ` · 共加入 ${result.added} 首` : ""}`);
    }
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

export function syncMusicPanelStates() {
  const canvasId = current?.meta?.id || "";
  if (!canvasId) return;
  const queued = new Set(snapshot.queue.map((track) => track.key));
  for (const [id, el] of itemEls) {
    const item = findItem(id);
    if (!item || item.type !== "audio") continue;
    const button = el.querySelector("[data-music-key]");
    if (!button) continue;
    const key = musicPanelKey(item, canvasId);
    const isQueued = queued.has(key);
    const isCurrent = snapshot.current === key;
    const actionLabel = isQueued
      ? snapshot.windowOpen
        ? "显示播放器"
        : "打开播放列表"
      : "加入播放列表并播放";
    button.dataset.musicState = isQueued ? "queued" : "idle";
    button.classList.toggle("is-queued", isQueued);
    button.classList.toggle("is-current", isCurrent);
    button.title = actionLabel;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-disabled", "false");
  }
}

export function initMusicQueue() {
  if (initialized) return;
  initialized = true;
  listen("inspace:music-state", (event) => {
    applySnapshot(event.payload || {}, Boolean(event.payload?.autoplay));
  });
  listen("inspace:music-closed", () => {
    applySnapshot({ ...snapshot, windowOpen: false });
  });
  invoke("music_state")
    .then((state) => applySnapshot(state))
    .catch(() => {});
}
