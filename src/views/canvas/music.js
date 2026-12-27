/* 画布音乐面板与独立播放器：单曲面板只进单曲播放器，歌单面板自己管歌、自己播整份歌单。 */

import { current, findItem, itemEls, selectedIds, showToast, store } from "../canvas.js";
import { musicPanelKey } from "../canvas-items/dom-media.js";
import { openMenu } from "../menu.js";
import { copyAudioPanelsToPlaylist, syncPlaylistPanelStates } from "./playlist-panel.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

let snapshot = {
  queue: [],
  current: null,
  mode: "sequential",
  position: 0,
  volume: 0.8,
  context: "single",
  playlist: null,
  playlistName: null,
};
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
    scope: "audio",
    playlistId: "",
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
  syncPlaylistPanelStates(snapshot);
}

export function isMusicQueued(item) {
  if (!item || !current) return false;
  return snapshot.queue.some((track) => track.key === musicPanelKey(item, current.meta.id));
}

export function isMusicCurrent(item) {
  if (!item || !current) return false;
  return (
    snapshot.context === "single" &&
    snapshot.current === musicPanelKey(item, current.meta.id)
  );
}

export function musicCanvasTrack(item) {
  return audioTrackOf(item, current?.meta?.id || "");
}

/* 点中某块音乐面板时带上的音频块：多选时把所有选中的单曲面板一起带上 */
function audioItemsForPanel(clicked) {
  if (!current || !clicked || clicked.type !== "audio") return [];
  const selected = [...selectedIds]
    .map((id) => findItem(id))
    .filter((item) => item?.type === "audio" && item.src);
  let source = selectedIds.has(clicked.id) && selected.length ? selected : [clicked];
  source = [clicked, ...sortTracks(source.filter((item) => item.id !== clicked.id))];
  return source;
}

/* 单曲面板的播放键：只播这一首，打开单曲播放器（没有歌单、没有切歌） */
export async function enqueueMusicFromPanel(clicked) {
  if (!current || !clicked || clicked.type !== "audio") return;
  const track = audioTrackOf(clicked, current.meta.id);
  if (!track) return;
  try {
    const next = await store.musicPlaySingle(track);
    applySnapshot(next, true);
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

/* 面板上的「复制到歌单面板」：只列当前画布里的歌单面板，不建全局歌单。
   选一份歌单就把这份单曲音频拷一份进歌单自己的目录，两边之后互不影响。 */
export async function openPlaylistPicker(anchor, item) {
  if (!anchor || !item || item.type !== "audio" || !current) return;
  const audioItems = audioItemsForPanel(item);
  if (!audioItems.length) return;
  const playlistPanels = current.items.filter((one) => one.type === "playlist");
  const rect = anchor.getBoundingClientRect();
  const x = Math.round(rect.right + 8);
  const y = Math.round(rect.top - 6);
  if (!playlistPanels.length) {
    showToast("当前画布还没有歌单面板，先在工具菜单新建一个");
    return;
  }
  const countHint =
    audioItems.length > 1 ? `<span class="menu-trailing-text">${audioItems.length} 首</span>` : "";
  const entries = playlistPanels.map((playlist) => ({
    label: String(playlist.title || "").trim() || "未命名歌单",
    trailing: `<span class="menu-trailing-text">${playlist.tracks?.length || 0} 首</span>`,
    onClick: () => void copyAudioPanelsToPlaylist(playlist, audioItems),
  }));
  if (countHint) entries[0].trailing = `${entries[0].trailing}${countHint}`;
  openMenu(x, y, entries, { label: "复制到歌单面板" });
}

export function syncMusicPanelStates() {
  const canvasId = current?.meta?.id || "";
  if (!canvasId) return;
  for (const [id, el] of itemEls) {
    const item = findItem(id);
    if (!item || item.type !== "audio") continue;
    const button = el.querySelector("[data-music-key]");
    if (!button) continue;
    const key = musicPanelKey(item, canvasId);
    const isCurrent = snapshot.context === "single" && snapshot.current === key;
    button.dataset.musicState = "idle";
    button.classList.remove("is-queued");
    button.classList.toggle("is-current", isCurrent);
    button.title = "播放这首歌";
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