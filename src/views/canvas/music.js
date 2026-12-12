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

/* 点中某块音乐面板时，实际要操作的曲目：
   若这块在多选里，就把所有选中的音乐一起带上（点中的排第一，其余按位置排序）；
   否则只操作点中的这一块。播放和加入歌单共用这套口径。 */
function tracksForPanel(clicked) {
  if (!current || !clicked || clicked.type !== "audio") return [];
  const canvasId = current.meta.id;
  const selected = [...selectedIds]
    .map((id) => findItem(id))
    .filter((item) => item?.type === "audio" && item.src);
  let source = selectedIds.has(clicked.id) && selected.length ? selected : [clicked];
  source = [clicked, ...sortTracks(source.filter((item) => item.id !== clicked.id))];
  return source.map((item) => audioTrackOf(item, canvasId)).filter(Boolean);
}

export async function enqueueMusicFromPanel(clicked) {
  const tracks = tracksForPanel(clicked);
  if (!tracks.length) return;
  try {
    /* 点播放键 = 加入默认歌单 + 直接播这一首（song 已在歌单里也会照常播） */
    const result = await invoke("music_play_default", { tracks });
    applySnapshot(result.snapshot, Boolean(result.snapshot?.autoplay));
    if (result.was_open) {
      await invoke("open_music_player").catch(() => {});
    }
    const added = result.added || 0;
    if (added > 0) {
      showToast(
        `已加入默认歌单并开始播放 · ${added} 首${result.skipped ? `，跳过 ${result.skipped} 首` : ""}`,
      );
    } else {
      showToast(result.was_open ? "已开始播放" : "已打开播放器并开始播放");
    }
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

/* ---------------- 歌单 ---------------- */

/** 把一份歌单里的歌加进/移出：面板上的选择框直接调这个。 */
/* 面板「添加到歌单」：纯加入，不管这些歌是不是已经在里面。
   后端按 same_song 去重，重复点只会跳过，不会移出——这一项只负责加。 */
async function addToPlaylist(list, tracks) {
  try {
    const result = await store.musicPlaylistAdd(list.id, tracks);
    if (result.added > 0) {
      const more = result.skipped ? `，跳过 ${result.skipped} 首` : "";
      showToast(`已加入「${list.name}」${result.added} 首 · 共 ${result.summary.count} 首${more}`);
    } else {
      showToast(`「${list.name}」里已经有这些歌了`);
    }
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

async function createPlaylistWith(tracks) {
  const name = await promptDialog({
    title: "新建歌单",
    label: "歌单名",
    value: "",
    okText: "创建",
    validate: (text) => (String(text).trim() ? "" : "给歌单起个名字"),
  });
  if (name === null) return;
  try {
    const created = await store.musicPlaylistCreate(String(name).trim(), tracks);
    showToast(`已新建「${created.name}」并放入 ${created.count ?? tracks.length} 首`);
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

/** 面板上「加入歌单」按钮：每次都弹出歌单列表让你选一个加入。
   纯歌单操作——不看这首歌是否已在某歌单、不显示勾选、不改播放按钮/播放队列。 */
export async function openPlaylistPicker(anchor, item) {
  if (!anchor || !item || item.type !== "audio") return;
  /* 多选时把选中的所有音乐一起加入；单选时就是点中的这一首 */
  const tracks = tracksForPanel(item);
  if (!tracks.length) return;
  const rect = anchor.getBoundingClientRect();
  const x = Math.round(rect.right + 8);
  const y = Math.round(rect.top - 6);
  let lists = [];
  try {
    /* 不传曲目：歌单列表不带 has，弹出就是一份纯选择清单 */
    lists = await store.musicPlaylists();
  } catch (error) {
    showToast(String(error?.message || error));
    return;
  }
  const countHint = tracks.length > 1 ? `<span class="menu-trailing-text">${tracks.length} 首</span>` : "";
  const entries = lists.map((list) => ({
    label: list.name,
    trailing: `<span class="menu-trailing-text">${list.count} 首</span>`,
    onClick: () => void addToPlaylist(list, tracks),
  }));
  if (entries.length) entries.push("-");
  entries.push({
    label: "新建歌单…",
    trailing: countHint,
    onClick: () => void createPlaylistWith(tracks),
  });
  openMenu(x, y, entries, { label: "加入歌单" });
}

export function syncMusicPanelStates() {  const canvasId = current?.meta?.id || "";
  if (!canvasId) return;
  for (const [id, el] of itemEls) {
    const item = findItem(id);
    if (!item || item.type !== "audio") continue;
    const button = el.querySelector("[data-music-key]");
    if (!button) continue;
    const key = musicPanelKey(item, canvasId);
    const isCurrent = snapshot.current === key;
    /* 播放键语义恒定：点一下就是「加入默认歌单并播放这首」，
       不因这首歌是否已在队列/歌单而改变功能或提示 */
    button.dataset.musicState = "idle";
    button.classList.remove("is-queued");
    button.classList.toggle("is-current", isCurrent);
    button.title = "加入默认歌单并播放";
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
