/* 画布音乐面板与独立播放器之间的共享队列。 */

import { current, findItem, itemEls, promptDialog, selectedIds, showToast, store } from "../canvas.js";
import { musicPanelKey } from "../canvas-items/dom-media.js";
import { openMenu } from "../menu.js";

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

/* ---------------- 歌单 ---------------- */

/** 把一份歌单里的歌加进/移出：面板上的选择框直接调这个。 */
async function togglePlaylist(list, track) {
  try {
    if (list.has) {
      await store.musicPlaylistRemove(list.id, track.key);
      showToast(`已从「${list.name}」移出`);
      return;
    }
    const result = await store.musicPlaylistAdd(list.id, [track]);
    if (result.added > 0) {
      showToast(`已加入「${list.name}」· 共 ${result.summary.count} 首`);
    } else {
      showToast(`「${list.name}」里已经有这首了`);
    }
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

async function createPlaylistWith(track) {
  const name = await promptDialog({
    title: "新建歌单",
    label: "歌单名",
    value: "",
    okText: "创建",
    validate: (text) => (String(text).trim() ? "" : "给歌单起个名字"),
  });
  if (name === null) return;
  try {
    const created = await store.musicPlaylistCreate(String(name).trim(), [track]);
    showToast(`已新建「${created.name}」并放入 1 首`);
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

/** 面板上「加入歌单」按钮：在按钮右侧弹出歌单列表，勾选即加入，取消勾选即移出。 */
export async function openPlaylistPicker(anchor, item) {
  if (!anchor || !item || item.type !== "audio") return;
  const canvasId = current?.meta?.id || "";
  const track = audioTrackOf(item, canvasId);
  if (!track) return;
  const rect = anchor.getBoundingClientRect();
  const x = Math.round(rect.right + 8);
  const y = Math.round(rect.top - 6);
  let lists = [];
  try {
    lists = await store.musicPlaylists(track);
  } catch (error) {
    showToast(String(error?.message || error));
    return;
  }
  const entries = lists.map((list) => ({
    label: list.name,
    checked: Boolean(list.has),
    trailing: `<span class="menu-trailing-text">${list.count} 首</span>`,
    onClick: () => void togglePlaylist(list, track),
  }));
  if (entries.length) entries.push("-");
  entries.push({ label: "新建歌单…", onClick: () => void createPlaylistWith(track) });
  openMenu(x, y, entries);
}

export function syncMusicPanelStates() {  const canvasId = current?.meta?.id || "";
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
