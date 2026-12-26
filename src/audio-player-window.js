/* 独立音乐播放器窗口。队列由 Rust 侧共享保存，主窗口只负责投递曲目。 */

import {
  PLAYER_DARK_THEMES,
  PLAYER_LIGHT_THEMES,
  playerPalette,
  applyPlayerTheme,
  currentPlayerTheme,
  playerThemeById,
  playlistTone,
} from "./views/player-theme.js";
import { playlistCoverSvg } from "./views/playlist-cover.js";
import { initJellyTooltip } from "./jelly-tooltip.js";

initJellyTooltip();

const { invoke, convertFileSrc } = window.__TAURI__.core;
const { getCurrentWindow } = window.__TAURI__.window;
const { listen, emitTo } = window.__TAURI__.event;

/* 屏蔽 WebView2 原生右键菜单：跟主窗口/设置/视频窗口一致，整软件都不弹浏览器自带菜单。
   播放列表卡片自己的右键（换肤菜单）在下面单独绑定，不受影响。 */
document.addEventListener("contextmenu", (event) => event.preventDefault());

const appWindow = getCurrentWindow();
const audio = document.getElementById("audio");
const mainEl = document.querySelector(".audio-main");
const splitter = document.getElementById("audio-splitter");
const listEl = document.getElementById("audio-list");
const emptyEl = document.getElementById("audio-empty");
const countEl = document.getElementById("audio-count");
const listCountEl = document.getElementById("audio-list-count");
const nowArt = document.getElementById("audio-now-art");
const nowTitle = document.getElementById("audio-now-title");
const nowMeta = document.getElementById("audio-now-meta");
const nowState = document.getElementById("audio-state");
const coverEl = document.getElementById("audio-cover");
const coverMark = document.getElementById("audio-cover-mark");
const seek = document.getElementById("audio-seek");
const timeNow = document.getElementById("audio-time-now");
const timeTotal = document.getElementById("audio-time-total");
const toggleBtn = document.getElementById("audio-toggle");
const prevBtn = document.getElementById("audio-prev");
const nextBtn = document.getElementById("audio-next");
const modeBtn = document.getElementById("audio-mode");
const modeIcon = document.getElementById("audio-mode-icon");
const modeLabel = document.getElementById("audio-mode-label");
const modePop = document.getElementById("audio-mode-pop");
const volume = document.getElementById("audio-volume");
const muteBtn = document.getElementById("audio-mute");
const lyricsEl = document.getElementById("audio-lyrics");
const lyricsScroll = document.getElementById("audio-lyrics-scroll");
const lyricsToolbar = document.getElementById("audio-lyrics-toolbar");
const lyricsToolbarRetry = document.getElementById("audio-lyrics-retry");
const lyricsToolbarImport = document.getElementById("audio-lyrics-import");
const toastEl = document.getElementById("audio-toast");
const themeBtn = document.getElementById("audio-theme");
const themePop = document.getElementById("audio-theme-pop");
const pinBtn = document.getElementById("audio-pin");
const minBtn = document.getElementById("audio-min");
const clearBtn = document.getElementById("audio-clear");
const backBtn = document.getElementById("audio-back");
const listNameEl = document.getElementById("audio-list-name");
const playlistsEl = document.getElementById("audio-playlists");
const playlistsEmpty = document.getElementById("audio-playlists-empty");
const playlistCountEl = document.getElementById("audio-playlist-count");
const playlistNewBtn = document.getElementById("audio-playlist-new");

const MODE_ICONS = {
  single:
    '<svg viewBox="0 0 20 20"><path d="M6 4v12M11 4l5 4-5 4"/><path d="M11 12l5 4"/></svg>',
  repeatOne:
    '<svg viewBox="0 0 20 20"><path d="M4 7h10.5l-2-2M16 13H5.5l2 2"/><path d="M7 10h1.5v4M9.3 10v4"/></svg>',
  sequential:
    '<svg viewBox="0 0 20 20"><path d="M4 6h10m-3-3 3 3-3 3M4 14h10m-3-3 3 3-3 3"/></svg>',
  listLoop:
    '<svg viewBox="0 0 20 20"><path d="M5 7h10l-2-2M15 13H5l2 2"/></svg>',
  shuffle:
    '<svg viewBox="0 0 20 20"><path d="M4 6h2.2l7.6 8H16M4 14h2.2l2.4-2.6M12.8 7.2 14 6h2M14 4l2 2-2 2M14 12l2 2-2 2"/></svg>',
};

const MODES = [
  ["single", "播放单曲", MODE_ICONS.single],
  ["repeat-one", "单曲循环", MODE_ICONS.repeatOne],
  ["sequential", "列表顺序", MODE_ICONS.sequential],
  ["list-loop", "列表循环", MODE_ICONS.listLoop],
  ["shuffle", "随机播放", MODE_ICONS.shuffle],
];

const PLAYER_THEME_CHOICES = {
  dark: ["obsidian", "sea-glass", "pine", "ember", "berry", "cobalt"],
  light: ["cloud", "cream", "fog", "lake", "sage", "blossom"],
};

let snap = null;
let loadedKey = "";
let loadingKey = "";
let lyrics = [];
/* 当前展示的歌词正文：点「重新获取」没找到别的版本时，用它把画面还原回去 */
let lyricsRaw = "";
let lyricsRequest = 0;
let activeLyricIndex = -1;
let lyricsUserScrollUntil = 0;
const autoLyricsTried = new Set();
let pinned = localStorage.getItem("inspace:audio-pinned") === "1";
let progressTimer = 0;
let listSignature = "";

function formatTime(value) {
  const total = Math.max(0, Math.round(Number(value) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function showToast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toastEl.hidden = true;
  }, 1800);
}

function themeById(id) {
  return playerThemeById(id);
}

function paintThemeButton() {
  const theme = themeById(currentPlayerTheme());
  themeBtn.title = theme ? `主题：${theme[1]}` : "主题";
  themeBtn.setAttribute("aria-label", themeBtn.title);
  for (const option of themePop.querySelectorAll(".audio-theme-option")) {
    const active = option.dataset.theme === currentPlayerTheme();
    option.classList.toggle("is-active", active);
    option.setAttribute("aria-checked", String(active));
  }
}

function themeOption(theme) {
  const [id, name] = theme;
  const vars = playerPalette(theme);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "audio-theme-option";
  button.dataset.theme = id;
  button.setAttribute("role", "menuitemradio");
  button.innerHTML = '<span class="audio-theme-swatch" aria-hidden="true"></span><span class="audio-theme-name"></span>';
  button.querySelector(".audio-theme-name").textContent = name;
  const swatch = button.querySelector(".audio-theme-swatch");
  swatch.style.background = vars["--surface"];
  swatch.style.setProperty("--swatch-accent", vars["--accent"]);
  button.addEventListener("click", () => {
    closeThemePop();
    if (currentPlayerTheme() === id) return;
    applyPlayerTheme(id);
  });
  return button;
}

function themeGroup(title, ids) {
  const group = document.createElement("section");
  group.className = "audio-theme-group";
  const label = document.createElement("div");
  label.className = "audio-theme-group-title";
  label.textContent = title;
  const grid = document.createElement("div");
  grid.className = "audio-theme-grid";
  for (const id of ids) {
    const theme = themeById(id);
    if (theme) grid.append(themeOption(theme));
  }
  group.append(label, grid);
  return group;
}

function renderThemeMenu() {
  themePop.replaceChildren(
    themeGroup("深色", PLAYER_THEME_CHOICES.dark),
    themeGroup("浅色", PLAYER_THEME_CHOICES.light),
  );
  paintThemeButton();
}

function closeThemePop() {
  themePop.hidden = true;
  themeBtn.classList.remove("is-open");
  themeBtn.setAttribute("aria-expanded", "false");
}

function currentTrack() {
  return snap?.queue?.find((track) => track.key === snap.current) || null;
}

function textHash(text) {
  let hash = 0;
  for (const char of String(text || "")) {
    hash = ((hash << 5) - hash + char.codePointAt(0)) | 0;
  }
  return Math.abs(hash);
}

function coverLetter(track) {
  const source = String(track?.title || track?.category || "音").trim();
  return Array.from(source)[0] || "音";
}

function renderNow() {
  const track = currentTrack();
  nowTitle.textContent = track?.title || "还没有播放音乐";
  nowMeta.textContent = track
    ? [track.artist || "未知歌手", track.category || "未分类"].join(" · ")
    : "从画布音乐面板加入播放列表";
  nowState.textContent = !track
    ? "等待播放"
    : audio.ended
      ? "播放结束"
      : audio.paused
        ? "已暂停"
        : "正在播放";
  coverEl.classList.toggle("is-idle", !track);
  coverEl.dataset.tone = String(textHash(track?.title || track?.key || "") % 6);
  coverMark.textContent = coverLetter(track);
  document.title = track?.title ? `${track.title} · 音乐播放器` : "音乐播放器";
}

function renderList(force = false) {
  const queue = snap?.queue || [];
  const signature = `${snap?.current || ""}|${queue
    .map((track) => [track.key, track.title, track.artist, track.category].join("\u001f"))
    .join("\n")}`;
  if (!force && signature === listSignature) {
    for (const row of listEl.querySelectorAll(".audio-track")) {
      const current = row.dataset.key === snap?.current;
      row.classList.toggle("is-current", current);
      row.classList.toggle("is-playing", row.dataset.key === snap?.current && !audio.paused);
      if (current) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    }
    return;
  }
  listSignature = signature;
  listEl.textContent = "";
  listEl.hidden = queue.length === 0;
  emptyEl.hidden = queue.length > 0;
  countEl.textContent = String(queue.length);
  listCountEl.textContent = `${queue.length} 首`;
  for (const [index, track] of queue.entries()) {
    const row = document.createElement("div");
    row.className = "audio-track";
    row.dataset.key = track.key;
    row.classList.toggle("is-current", track.key === snap?.current);
    row.classList.toggle("is-playing", track.key === snap?.current && !audio.paused);
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-label", `播放 ${track.title || "未命名音频"}`);
    if (track.key === snap?.current) row.setAttribute("aria-current", "true");

    const state = document.createElement("span");
    state.className = "audio-track-state";
    state.setAttribute("aria-hidden", "true");
    state.innerHTML = `
      <span class="audio-track-number">${index + 1}</span>
      <svg class="audio-track-play-icon" viewBox="0 0 16 16"><path d="M4.4 2.9 13 8l-8.6 5.1z"/></svg>
      <span class="audio-bars"><span></span><span></span><span></span></span>
    `;

    const text = document.createElement("div");
    text.className = "audio-track-text";
    const title = document.createElement("div");
    title.className = "audio-track-title";
    title.textContent = track.title || "未命名音频";
    const meta = document.createElement("div");
    meta.className = "audio-track-meta";
    meta.textContent = [track.artist || "未知歌手", track.category || "未分类"].join(" · ");
    text.append(title, meta);

    const playlistId = snap?.playlist || "";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "audio-track-remove";
    remove.title = playlistId
      ? "从这份歌单里移出（不删除音乐文件）"
      : "仅从播放列表移除，不删除音乐文件";
    remove.setAttribute("aria-label", remove.title);
    remove.innerHTML = '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" /></svg>';
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      /* 歌单模式下列表就是歌单本身，移出要改歌单，不能只动这一份队列 */
      if (playlistId) void invoke("music_playlist_remove", { id: playlistId, key: track.key });
      else void invoke("music_remove", { key: track.key });
    });

    const playTrack = () => {
      if (track.key !== snap?.current) void invoke("music_select", { key: track.key });
    };
    row.addEventListener("click", (event) => {
      if (!event.target.closest("button")) playTrack();
    });
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      playTrack();
    });

    row.append(state, text, remove);
    listEl.append(row);
  }
}

/* ---------------- 歌单 ---------------- */

function paintQueueHead() {
  const inList = Boolean(snap?.playlist);
  backBtn.hidden = !inList;
  clearBtn.hidden = inList;
  listNameEl.textContent = inList ? snap?.playlistName || "歌单" : "播放列表";
  /* 头部标题后面带出当前歌单名（CSS ::after 用 attr 读它） */
  const headTitle = document.querySelector(".audio-player-title");
  if (headTitle) {
    if (inList && snap?.playlistName) headTitle.dataset.playlistName = snap.playlistName;
    else delete headTitle.dataset.playlistName;
  }
}

/* 歌单模式：整窗换成这份歌单的色调——头部强调色、播放列表、当前歌单卡都跟着变。
   直接改 --accent（所有控件都吃它）；记下主题原色，自由队列/换主题时恢复或重取。 */
let themeAccent = null; /* 用户所选主题的原始 --accent，进歌单前先存一份 */
function paintPlaylistTone() {
  const root = document.documentElement;
  const inList = Boolean(snap?.playlist);
  if (!inList) {
    delete root.dataset.playlistTone;
    if (themeAccent !== null) root.style.setProperty("--accent", themeAccent);
    root.style.removeProperty("--song-hue");
    if (nowArt) {
      nowArt.hidden = true;
      nowArt.innerHTML = "";
    }
    return;
  }
  const name = snap.playlistName || snap.playlist || "";
  const tone = playlistTone(name);
  if (themeAccent === null) themeAccent = root.style.getPropertyValue("--accent").trim() || "";
  root.dataset.playlistTone = String(tone.tone);
  const dark = root.dataset.audioThemeIsDark === "1";
  root.style.setProperty("--accent", dark ? tone.accentDark : tone.accentLight);
  root.style.setProperty("--song-hue", String(tone.hue));

  /* 顶部「正在播放」区铺这份歌单的图案（无字版、低透明度），
     和封面卡同一套生成逻辑，一眼看出现在在哪份歌单里 */
  if (nowArt) {
    nowArt.innerHTML = playlistCoverSvg(name, tone.tone, "", "bg", false);
    nowArt.hidden = false;
  }
}

function playlistLetter(list) {
  return Array.from(String(list?.name || "歌").trim())[0] || "歌";
}

function renderPlaylists(force = false) {
  const signature =
    playlists
      .map((one) => `${one.id}:${one.name}:${one.count}:${one.updatedAt}`)
      .join("|") + `#${snap?.playlist || ""}`;
  if (!force && signature === playlistSignature) return;
  playlistSignature = signature;
  playlistsEl.textContent = "";
  playlistsEl.hidden = playlists.length === 0;
  playlistsEmpty.hidden = playlists.length > 0;
  playlistCountEl.textContent = `${playlists.length} 个`;
  for (const list of playlists) {
    const playing = snap?.playlist === list.id;
    const card = document.createElement("button");
    card.type = "button";
    card.className = "audio-playlist-card";
    card.classList.toggle("is-active", playing);
    card.title = `播放「${list.name}」`;
    const cover = document.createElement("span");
    cover.className = "audio-playlist-cover";
    const tone = textHash(list.name || "") % 6;
    cover.dataset.tone = String(tone);
    cover.innerHTML = playlistCoverSvg(list.name, tone, playlistLetter(list));
    const body = document.createElement("span");
    body.className = "audio-playlist-body";
    const name = document.createElement("span");
    name.className = "audio-playlist-name";
    name.textContent = list.name;
    const meta = document.createElement("span");
    meta.className = "audio-playlist-meta";
    meta.textContent = playing
      ? `播放中 · ${list.count} 首`
      : list.sample || `${list.count} 首`;
    body.append(name, meta);
    card.append(cover, body);
    card.addEventListener("click", () => void applyPlaylist(list));
    card.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openPlaylistMenu(event.clientX, event.clientY, list);
    });
    playlistsEl.append(card);
  }
}

async function loadPlaylists() {
  try {
    playlists = (await invoke("music_playlists", {})) || [];
  } catch {
    playlists = [];
  }
  renderPlaylists(true);
}

async function applyPlaylist(list) {
  if (!list.count) {
    showToast("这份歌单还没有歌，先去画布上往里加");
    return;
  }
  try {
    await invoke("music_playlist_apply", { id: list.id });
    activateView("queue");
  } catch (error) {
    showToast(String(error?.message || error));
  }
}

/* 卡片右键：重命名 / 删除。播放器窗口里没有画布那套菜单，就地做个小浮层 */
let playlistMenu = null;

function closePlaylistMenu() {
  playlistMenu?.remove();
  playlistMenu = null;
}

function openPlaylistMenu(x, y, list) {
  closePlaylistMenu();
  const box = document.createElement("div");
  box.className = "audio-popmenu";
  const rename = document.createElement("button");
  rename.type = "button";
  rename.textContent = "重命名…";
  rename.addEventListener("click", async () => {
    closePlaylistMenu();
    const name = await askName("重命名歌单", list.name);
    if (name === null || name === list.name) return;
    try {
      await invoke("music_playlist_rename", { id: list.id, name });
    } catch (error) {
      showToast(String(error?.message || error));
    }
  });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "is-danger";
  remove.textContent = "删除歌单";
  remove.addEventListener("click", async () => {
    closePlaylistMenu();
    if (!window.confirm(`删除歌单「${list.name}」？歌单里的歌不会被删掉。`)) return;
    try {
      await invoke("music_playlist_delete", { id: list.id });
    } catch (error) {
      showToast(String(error?.message || error));
    }
  });
  box.append(rename, remove);
  box.style.left = `${x}px`;
  box.style.top = `${y}px`;
  document.body.append(box);
  playlistMenu = box;
  const away = (event) => {
    if (box.contains(event.target)) return;
    closePlaylistMenu();
    document.removeEventListener("pointerdown", away, true);
  };
  setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
}

/* 播放器窗口里没有 canvas 的 promptDialog，起个名字就地弹一个 */
function askName(title, value) {
  return new Promise((resolve) => {
    const mask = document.createElement("div");
    mask.className = "audio-ask";
    mask.innerHTML = `
      <div class="audio-ask-box" role="dialog" aria-modal="true">
        <div class="audio-ask-title"></div>
        <input class="audio-ask-input" type="text" spellcheck="false" />
        <div class="audio-ask-actions">
          <button type="button" data-act="cancel">取消</button>
          <button type="button" data-act="ok" class="is-primary">确定</button>
        </div>
      </div>`;
    mask.querySelector(".audio-ask-title").textContent = title;
    const input = mask.querySelector("input");
    input.value = value || "";
    const done = (result) => {
      mask.remove();
      resolve(result);
    };
    const confirm = () => {
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }
      done(text);
    };
    mask.querySelector('[data-act="cancel"]').addEventListener("click", () => done(null));
    mask.querySelector('[data-act="ok"]').addEventListener("click", confirm);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") confirm();
      if (event.key === "Escape") done(null);
    });
    document.body.append(mask);
    input.focus();
    input.select();
  });
}

function paintMode() {  const found = MODES.find(([id]) => id === snap?.mode) || MODES[2];
  modeIcon.innerHTML = found[2];
  modeLabel.textContent = found[1];
  modePop.textContent = "";
  for (const [id, label] of MODES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "audio-mode-item";
    button.classList.toggle("is-active", id === snap?.mode);
    button.textContent = label;
    button.addEventListener("click", async () => {
      modePop.hidden = true;
      await invoke("music_set_mode", { mode: id });
    });
    modePop.append(button);
  }
}

function paintTransport() {
  const playing = !audio.paused && !audio.ended;
  const hasTrack = Boolean(currentTrack());
  toggleBtn.classList.toggle("is-playing", playing);
  toggleBtn.title = playing ? "暂停" : "播放";
  toggleBtn.setAttribute("aria-label", toggleBtn.title);
  toggleBtn.disabled = !hasTrack;
  seek.disabled = !hasTrack;
  prevBtn.disabled = !hasTrack;
  nextBtn.disabled = !hasTrack;
  if (hasTrack) nowState.textContent = audio.ended ? "播放结束" : playing ? "正在播放" : "已暂停";
  renderList();
}

function retryCurrentLyrics() {
  const track = currentTrack();
  if (!track) return;
  autoLyricsTried.delete(track.key);
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  void loadLyrics(track, duration, true, true);
}

async function importCurrentLyrics(button) {
  const track = currentTrack();
  if (!track) return;
  const key = track.key;
  button.disabled = true;
  try {
    const result = await invoke("canvas_pick_audio_lyrics", {
      id: track.canvas,
      itemId: track.itemId,
    });
    if (!result || snap?.current !== key) return;
    if (!renderLyricsContent(result.content)) {
      showToast("歌词文件里没有可用的时间轴");
      return;
    }
    showToast("歌词已导入");
  } catch (error) {
    showToast(`导入歌词失败：${String(error?.message || error)}`);
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

function showLyricsState({
  title,
  detail = "",
  loading = false,
  retry = false,
  candidates = [],
}) {
  lyrics = [];
  lyricsRaw = "";
  activeLyricIndex = -1;
  lyricsToolbar.hidden = true;
  lyricsEl.textContent = "";
  lyricsEl.classList.add("is-message");
  const state = document.createElement("div");
  state.className = "audio-lyrics-state";
  state.setAttribute("role", "status");
  state.setAttribute("aria-live", "polite");
  if (loading) {
    const spinner = document.createElement("span");
    spinner.className = "audio-lyrics-spinner";
    spinner.setAttribute("aria-hidden", "true");
    state.append(spinner);
  }
  const heading = document.createElement("div");
  heading.className = "audio-lyrics-state-title";
  heading.textContent = title;
  state.append(heading);
  if (detail) {
    const note = document.createElement("div");
    note.className = "audio-lyrics-state-detail";
    note.textContent = detail;
    state.append(note);
  }
  if (candidates.length) {
    const list = document.createElement("div");
    list.className = "audio-lyrics-candidates";
    for (const candidate of candidates) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "audio-lyrics-candidate";
      const name = document.createElement("span");
      name.className = "audio-lyrics-candidate-title";
      name.textContent = candidate.title || "未命名歌曲";
      const meta = document.createElement("span");
      meta.className = "audio-lyrics-candidate-meta";
      meta.textContent = [
        candidate.artist || "未知歌手",
        formatTime(Number(candidate.durationMs) / 1000),
        candidate.version || "普通版",
      ].join(" · ");
      button.append(name, meta);
      button.addEventListener("click", async () => {
        const track = currentTrack();
        if (!track) return;
        const key = track.key;
        for (const one of list.querySelectorAll("button")) one.disabled = true;
        try {
          const result = await invoke("canvas_save_audio_lyric_candidate", {
            id: track.canvas,
            itemId: track.itemId,
            songId: candidate.songId,
            title: candidate.title,
            artist: candidate.artist,
          });
          if (!result || snap?.current !== key) return;
          if (!renderLyricsContent(result.content)) {
            showToast("这个版本暂时没有可用歌词");
            return;
          }
          showToast("已保存所选歌词");
        } catch (error) {
          showToast(`保存歌词失败：${String(error?.message || error)}`);
        } finally {
          if (list.isConnected) {
            for (const one of list.querySelectorAll("button")) one.disabled = false;
          }
        }
      });
      list.append(button);
    }
    state.append(list);
  }
  if (retry) {
    const actions = document.createElement("div");
    actions.className = "audio-lyrics-actions";
    const retryButton = document.createElement("button");
    retryButton.type = "button";
    retryButton.className = "audio-lyrics-retry";
    retryButton.textContent = "重新获取";
    retryButton.addEventListener("click", retryCurrentLyrics);
    const importButton = document.createElement("button");
    importButton.type = "button";
    importButton.className = "audio-lyrics-import";
    importButton.textContent = "导入歌词";
    importButton.addEventListener("click", () => void importCurrentLyrics(importButton));
    actions.append(retryButton, importButton);
    state.append(actions);
  }
  lyricsEl.append(state);
  lyricsScroll.scrollTop = 0;
}

function renderLyricsContent(raw) {
  lyrics = parseLrc(raw);
  lyricsEl.textContent = "";
  lyricsEl.classList.remove("is-message");
  activeLyricIndex = -1;
  if (!lyrics.length) return false;
  lyricsRaw = String(raw || "");
  lyricsToolbar.hidden = false;
  for (const [index, line] of lyrics.entries()) {
    const el = document.createElement("div");
    el.className = "audio-lyric-line";
    el.dataset.index = String(index);
    el.textContent = line.text;
    el.addEventListener("click", () => {
      lyricsUserScrollUntil = Date.now() + 2500;
      audio.currentTime = line.time;
      void audio.play().catch(() => {});
    });
    lyricsEl.append(el);
  }
  renderLyricAt(audio.currentTime || 0);
  return true;
}

lyricsToolbarRetry.addEventListener("click", retryCurrentLyrics);
lyricsToolbarImport.addEventListener("click", () => {
  void importCurrentLyrics(lyricsToolbarImport);
});

async function loadLyrics(track, duration = 0, autoDownload = false, force = false) {
  const request = ++lyricsRequest;
  /* 重新获取前先把手上这份记下来：后端要是找不到别的版本，还得把它摆回去 */
  const previous = force ? lyricsRaw : "";
  activeLyricIndex = -1;
  if (!track) {
    lyrics = [];
    showLyricsState({ title: "暂无歌词", detail: "播放歌曲后会尝试获取歌词" });
    return;
  }
  const auto = Boolean(autoDownload) && (force || !autoLyricsTried.has(track.key));
  if (auto) autoLyricsTried.add(track.key);
  showLyricsState({
    title: auto ? "正在获取歌词" : "正在读取歌词",
    detail: auto ? "正在匹配歌名、歌手和时长" : "检查音乐面板和音频旁边的歌词文件",
    loading: true,
  });
  try {
    const result = await invoke("canvas_audio_lyrics", {
      id: track.canvas,
      itemId: track.itemId,
      src: track.src,
      linked: Boolean(track.linked),
      title: track.title || "",
      artist: track.artist || "",
      duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
      autoDownload: auto,
      /* 用户主动点了「重新获取」：手上的歌词不算数，别再原样发回来 */
      refetch: Boolean(force),
    });
    if (request !== lyricsRequest || snap?.current !== track.key) return;
    const raw = typeof result === "string" ? result : result?.content || "";
    if (result?.downloaded) {
      const matched = [result.matchedTitle, result.matchedArtist].filter(Boolean).join(" · ");
      showToast(matched ? `已自动匹配歌词 · ${matched}` : "已自动匹配歌词");
    }
    if (!renderLyricsContent(raw)) {
      const candidates = Array.isArray(result?.candidates) ? result.candidates : [];
      /* 重新获取却没找到别的版本：把原来那份摆回去，只用一句提示说明白，
         别把已经能看的歌词换成一张错误页 */
      if (force && previous && !candidates.length) {
        renderLyricsContent(previous);
        showToast(result?.message || "没有找到别的版本");
        return;
      }
      if (auto) {
        showLyricsState({
          title: candidates.length ? "找到多个可能版本" : "暂无匹配歌词",
          detail: candidates.length
            ? "请选择歌手、时长和版本最接近的一项"
            : result?.message
              ? force
                ? String(result.message).slice(0, 120)
                : `获取失败：${String(result.message).slice(0, 120)}`
              : "没有找到可靠匹配，可以重新获取",
          candidates,
          retry: true,
        });
      } else {
        showLyricsState({
          title: "准备获取歌词",
          detail: "正在等待音频信息",
          loading: true,
        });
      }
      return;
    }
  } catch {
    if (request !== lyricsRequest) return;
    lyrics = [];
    showLyricsState({
      title: auto ? "歌词获取失败" : "歌词读取失败",
      detail: "可以点击下方按钮重新获取",
      retry: auto,
    });
  }
}

function parseLrc(text) {
  const out = [];
  for (const source of String(text || "").split(/\r?\n/)) {
    const times = [...source.matchAll(/\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]/g)];
    const body = source.replace(/\[[^\]]+\]/g, "").trim();
    if (!times.length || !body) continue;
    for (const found of times) {
      out.push({
        time: Number(found[1]) * 60 + Number(found[2]),
        text: body,
      });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

function renderLyricAt(time) {
  if (!lyrics.length) return;
  let index = 0;
  for (let i = 0; i < lyrics.length; i += 1) {
    if (lyrics[i].time <= time + 0.08) index = i;
    else break;
  }
  const changed = index !== activeLyricIndex;
  activeLyricIndex = index;
  const lines = lyricsEl.querySelectorAll(".audio-lyric-line");
  lines.forEach((line, at) => {
    const active = at === index;
    line.classList.toggle("is-active", active);
    if (active) line.setAttribute("aria-current", "true");
    else line.removeAttribute("aria-current");
  });
  if (changed && Date.now() >= lyricsUserScrollUntil) {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    lines[index]?.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
  }
}

async function syncCurrent(autoplay) {
  const track = currentTrack();
  renderNow();
  if (!track) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    loadedKey = "";
    loadingKey = "";
    renderNow();
    paintTransport();
    await loadLyrics(null);
    return;
  }
  if (loadedKey !== track.key && loadingKey !== track.key) {
    loadingKey = track.key;
    nowState.textContent = "正在载入";
    try {
      const path = await invoke("canvas_audio_url", {
        id: track.canvas,
        src: track.src,
        linked: Boolean(track.linked),
      });
      if (snap?.current !== track.key) return;
      audio.src = convertFileSrc(path);
      audio.currentTime = Math.max(0, Number(snap?.position) || 0);
      const savedVolume = Number(snap?.volume);
      audio.volume = Number.isFinite(savedVolume) ? Math.max(0, Math.min(1, savedVolume)) : 0.8;
      loadedKey = track.key;
      loadingKey = "";
      await loadLyrics(track, 0, false);
      if (autoplay) await audio.play().catch(() => showToast("自动播放被系统拦住了，点播放继续"));
    } catch (error) {
      loadingKey = "";
      nowState.textContent = "载入失败";
      showToast(`这首音乐打不开：${error}`);
    }
  } else if (autoplay && loadedKey === track.key && audio.paused) {
    await audio.play().catch(() => {});
  }
  renderNow();
  paintTransport();
}

async function applyState(next, autoplay = false) {
  const beforeCurrent = snap?.current;
  const wasPlaying = !audio.paused;
  snap = next;
  document.documentElement.dataset.musicMode = snap?.mode || "sequential";
  paintMode();
  paintQueueHead();
  paintPlaylistTone();
  renderList(true);
  /* 歌单页开着的话，顺手把「播放中」标识与首数刷新一下 */
  if (activeView === "playlists") renderPlaylists();
  const continueAfterRemoval =
    Boolean(beforeCurrent) && beforeCurrent !== snap?.current && wasPlaying;
  await syncCurrent(autoplay || continueAfterRemoval);
}

function queueIndex() {
  return Math.max(0, snap?.queue?.findIndex((track) => track.key === snap.current) ?? 0);
}

function randomIndex() {
  const count = snap?.queue?.length || 0;
  if (count <= 1) return 0;
  const now = queueIndex();
  let next = now;
  while (next === now) next = Math.floor(Math.random() * count);
  return next;
}

function move(delta, wrap = false) {
  if (!snap?.queue?.length) return;
  let at = queueIndex();
  if (snap.mode === "shuffle" && delta > 0) at = randomIndex();
  else {
    at += delta;
    if (wrap || snap.mode === "list-loop") at = (at + snap.queue.length) % snap.queue.length;
    at = Math.max(0, Math.min(snap.queue.length - 1, at));
  }
  const track = snap.queue[at];
  if (track) void invoke("music_select", { key: track.key });
}

async function ended() {
  const mode = snap?.mode || "sequential";
  if (mode === "repeat-one") {
    audio.currentTime = 0;
    await audio.play().catch(() => {});
    return;
  }
  if (mode === "single") {
    paintTransport();
    return;
  }
  if (mode === "shuffle") {
    move(1);
    return;
  }
  const at = queueIndex();
  if (at < (snap?.queue?.length || 0) - 1) {
    move(1);
  } else if (mode === "list-loop" && snap?.queue?.length) {
    move(1, true);
  } else {
    paintTransport();
  }
}

toggleBtn.addEventListener("click", async () => {
  if (!currentTrack()) return;
  if (audio.paused) await audio.play().catch(() => {});
  else audio.pause();
});
prevBtn.addEventListener("click", () => move(-1, snap?.mode === "list-loop"));
nextBtn.addEventListener("click", () => move(1, snap?.mode === "list-loop"));
modeBtn.addEventListener("click", () => {
  modePop.hidden = !modePop.hidden;
});
themeBtn.addEventListener("click", () => {
  const opening = themePop.hidden;
  themePop.hidden = !opening;
  themeBtn.classList.toggle("is-open", opening);
  themeBtn.setAttribute("aria-expanded", String(opening));
  if (opening) paintThemeButton();
});
document.addEventListener("pointerdown", (event) => {
  if (!modePop.hidden && !event.target.closest(".audio-mode-wrap")) modePop.hidden = true;
  if (!themePop.hidden && !event.target.closest(".audio-theme-wrap")) closeThemePop();
});
document.addEventListener("player-themechange", () => {
  paintThemeButton();
  /* 主题换了：主题原色要重新取（此时 --accent 可能是歌单色，不能读它），
     歌单模式下再用新主题的亮/暗档重算歌单强调色。 */
  const theme = playerThemeById(currentPlayerTheme());
  const vars = theme ? playerPalette(theme) : null;
  if (vars?.["--accent"]) themeAccent = vars["--accent"];
  paintPlaylistTone();
});

function paintSeek(percent, at, total) {
  const progress = Math.max(0, Math.min(1, Number(percent) || 0));
  seek.style.setProperty("--seek-progress", `${progress * 100}%`);
  seek.value = String(Math.round(progress * 1000));
  seek.setAttribute("aria-valuetext", `${formatTime(at)} / ${formatTime(total)}`);
}

function paintVolume() {
  const level = audio.muted ? 0 : audio.volume;
  volume.value = String(level);
  muteBtn.classList.toggle("is-muted", audio.muted);
  muteBtn.title = audio.muted ? "取消静音" : "静音";
  muteBtn.setAttribute("aria-label", muteBtn.title);
}

function persistPlayback() {
  if (!snap?.current) return;
  void invoke("music_position", {
    key: snap.current,
    position: audio.currentTime,
    volume: audio.volume,
  }).catch(() => {});
}

seek.addEventListener("input", () => {
  if (!Number.isFinite(audio.duration) || !audio.duration) return;
  const progress = Number(seek.value) / 1000;
  audio.currentTime = progress * audio.duration;
  paintSeek(progress, audio.currentTime, audio.duration);
});

volume.addEventListener("input", () => {
  audio.volume = Number(volume.value) || 0;
  audio.muted = false;
  paintVolume();
  persistPlayback();
});

muteBtn.addEventListener("click", () => {
  audio.muted = !audio.muted;
  paintVolume();
  persistPlayback();
});

audio.addEventListener("play", paintTransport);
audio.addEventListener("pause", paintTransport);
audio.addEventListener("volumechange", paintVolume);
audio.addEventListener("ended", () => void ended());
audio.addEventListener("loadedmetadata", () => {
  const total = Number.isFinite(audio.duration) ? audio.duration : 0;
  timeTotal.textContent = formatTime(total);
  if (snap?.position) audio.currentTime = Math.min(audio.duration, snap.position);
  paintSeek(total ? audio.currentTime / total : 0, audio.currentTime, total);
  const track = currentTrack();
  if (track && loadedKey === track.key) void loadLyrics(track, total, true);
});
audio.addEventListener("timeupdate", () => {
  const total = Number.isFinite(audio.duration) ? audio.duration : 0;
  const at = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  paintSeek(total ? at / total : 0, at, total);
  timeNow.textContent = formatTime(at);
  timeTotal.textContent = formatTime(total);
  renderLyricAt(at);
  if (snap?.current && Date.now() - progressTimer > 2000) {
    progressTimer = Date.now();
    void invoke("music_position", {
      key: snap.current,
      position: at,
      volume: audio.volume,
    });
  }
});

/* 歌单：名字 + 首数的轻量列表，点卡片就铺成当前播放列表 */
let playlists = [];
let playlistSignature = "";
let activeView = "queue";
const widePlayer = window.matchMedia("(min-width: 780px)");
const SPLIT_STORAGE_KEY = "inspace.audio.queue-width";
const MIN_LEFT_WIDTH = 320;
const MIN_RIGHT_WIDTH = 280;
const SPLITTER_WIDTH = 8;

function savedQueueWidth() {
  const value = Number(localStorage.getItem(SPLIT_STORAGE_KEY));
  return Number.isFinite(value) && value > 0 ? value : 360;
}

let queueWidth = savedQueueWidth();
let splitterFrame = 0;

function maxQueueWidth() {
  return Math.max(MIN_RIGHT_WIDTH, mainEl.clientWidth - MIN_LEFT_WIDTH - SPLITTER_WIDTH);
}

function applyQueueWidth(value, { persist = true } = {}) {
  if (!widePlayer.matches) return;
  const max = maxQueueWidth();
  const next = Math.round(Math.min(max, Math.max(MIN_RIGHT_WIDTH, Number(value) || 0)));
  queueWidth = next;
  mainEl.style.setProperty("--audio-queue-width", `${next}px`);
  splitter.setAttribute("aria-valuemin", String(MIN_RIGHT_WIDTH));
  splitter.setAttribute("aria-valuemax", String(Math.round(max)));
  splitter.setAttribute("aria-valuenow", String(next));
  if (persist) {
    try {
      localStorage.setItem(SPLIT_STORAGE_KEY, String(next));
    } catch {
      /* 写不进去只影响下次打开时的宽度 */
    }
  }
}

function queueWidthAt(clientX) {
  const rect = mainEl.getBoundingClientRect();
  return rect.right - clientX - SPLITTER_WIDTH / 2;
}

splitter.addEventListener("pointerdown", (event) => {
  if (!widePlayer.matches || event.button !== 0) return;
  event.preventDefault();
  splitter.classList.add("is-dragging");
  document.body.classList.add("is-resizing-audio");
  applyQueueWidth(queueWidthAt(event.clientX), { persist: false });

  const move = (next) => {
    if (next.pointerId !== event.pointerId) return;
    applyQueueWidth(queueWidthAt(next.clientX), { persist: false });
  };
  const finish = (next) => {
    if (next.pointerId !== event.pointerId) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", finish);
    window.removeEventListener("pointercancel", finish);
    splitter.classList.remove("is-dragging");
    document.body.classList.remove("is-resizing-audio");
    applyQueueWidth(queueWidth);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", finish);
  window.addEventListener("pointercancel", finish);
});

splitter.addEventListener("keydown", (event) => {
  if (!widePlayer.matches) return;
  const max = maxQueueWidth();
  if (event.key === "ArrowLeft") applyQueueWidth(Math.min(max, queueWidth + 20));
  else if (event.key === "ArrowRight") applyQueueWidth(Math.max(MIN_RIGHT_WIDTH, queueWidth - 20));
  else if (event.key === "Home") applyQueueWidth(MIN_RIGHT_WIDTH);
  else if (event.key === "End") applyQueueWidth(max);
  else return;
  event.preventDefault();
});

function activateView(name) {
  activeView = name === "lyrics" ? "lyrics" : name === "playlists" ? "playlists" : "queue";
  const showingLists = activeView === "playlists";
  document.querySelectorAll(".audio-tab").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.tab === activeView);
  });
  document.querySelectorAll(".audio-view").forEach((view) => {
    const which = view.dataset.view;
    let visible;
    if (widePlayer.matches) {
      /* 宽屏：歌词常驻左栏；右栏是 tab，queue / playlists 互斥，绝不叠在一格 */
      visible = which === "lyrics" || which === activeView;
    } else {
      /* 窄屏：三个视图就是三个 tab，互斥 */
      visible = which === activeView;
    }
    view.classList.toggle("is-view-hidden", !visible);
    view.setAttribute("aria-hidden", String(!visible));
  });
  if (showingLists) void loadPlaylists();
  if (activeView === "lyrics") renderLyricAt(audio.currentTime || 0);
}

document.querySelectorAll(".audio-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    activateView(tab.dataset.tab);
  });
});
widePlayer.addEventListener("change", () => {
  /* 宽窄屏布局切换后重新按当前 tab 排布（宽屏右栏也是 tab，歌单照常可用） */
  activateView(activeView);
  applyQueueWidth(queueWidth, { persist: false });
});
window.addEventListener("resize", () => {
  if (!widePlayer.matches) return;
  cancelAnimationFrame(splitterFrame);
  splitterFrame = requestAnimationFrame(() => applyQueueWidth(queueWidth, { persist: false }));
});

lyricsScroll.addEventListener(
  "wheel",
  () => {
    lyricsUserScrollUntil = Date.now() + 3200;
  },
  { passive: true },
);
lyricsScroll.addEventListener("pointerdown", () => {
  lyricsUserScrollUntil = Date.now() + 3200;
});

clearBtn.addEventListener("click", () => {
  if (!snap?.queue?.length) return;
  if (!window.confirm("清空整个播放列表？音乐文件不会被删除。")) return;
  void invoke("music_clear");
});

backBtn.addEventListener("click", () => {
  activateView("playlists");
});

playlistNewBtn.addEventListener("click", async () => {
  const name = await askName("新建歌单", "");
  if (name === null) return;
  try {
    const created = await invoke("music_playlist_create", { name, tracks: [] });
    showToast(`已新建「${created.name}」`);
    await loadPlaylists();
  } catch (error) {
    showToast(String(error?.message || error));
  }
});

listen("inspace:music-playlists", (event) => {
  playlists = Array.isArray(event.payload) ? event.payload : [];
  renderPlaylists();
});

listen("inspace:music-state", (event) => {
  void applyState(event.payload || {}, Boolean(event.payload?.autoplay));
});

/* MCP 的音乐工具把播放/暂停/进度/音量这类「窗口内 audio 的行为」发到这儿。
   这些没有对应的 Rust 命令——audio 元素就在这个窗口里，直接操作它再上报状态。 */
listen("inspace:music-command", (event) => {
  const cmd = String(event.payload?.action || "");
  const value = Number(event.payload?.value);
  if (cmd === "play") void audio.play().catch(() => {});
  else if (cmd === "pause") audio.pause();
  else if (cmd === "toggle") {
    if (audio.paused) void audio.play().catch(() => {});
    else audio.pause();
  } else if (cmd === "seek" && Number.isFinite(value)) {
    audio.currentTime = Math.max(0, Math.min(audio.duration || value, value));
    paintSeek(audio.duration ? audio.currentTime / audio.duration : 0, audio.currentTime, audio.duration);
  } else if (cmd === "volume" && Number.isFinite(value)) {
    audio.volume = Math.max(0, Math.min(1, value));
    audio.muted = false;
    paintVolume();
  } else if (cmd === "mute") {
    audio.muted = !audio.muted;
    paintVolume();
  } else if (cmd === "view") {
    /* MCP 验证用：切到某个视图（queue/playlists/lyrics） */
    const view = String(event.payload?.view || "playlists");
    if (["queue", "playlists", "lyrics"].includes(view)) activateView(view);
    return;
  } else if (cmd === "resize") {
    /* MCP 验证用：调整窗口尺寸，复现宽/窄布局 */
    const w = Number(event.payload?.w) || 600;
    const h = Number(event.payload?.h) || 760;
    void emitTo("main", "inspace:music-diag", { resizeGot: { w, h, inner: window.innerWidth } });
    void appWindow.setSize({ width: w, height: h }).catch((e) => {
      void emitTo("main", "inspace:music-diag", { resizeError: String(e) });
    });
    return;
  } else if (cmd === "diag") {
    /* MCP 验证用：把歌单卡的真实盒模型回报给主窗口，定位副标题被裁的原因 */
    const card = document.querySelector(".audio-playlist-card");
    const body = card?.querySelector(".audio-playlist-body");
    const meta = card?.querySelector(".audio-playlist-meta");
    const cs = body ? getComputedStyle(body) : null;
    const report = {
      window: { w: window.innerWidth, h: window.innerHeight },
      card: card ? { h: card.offsetHeight, scrollH: card.scrollHeight } : null,
      body: body
        ? {
            h: body.offsetHeight,
            scrollH: body.scrollHeight,
            padTop: cs?.paddingTop,
            padBottom: cs?.paddingBottom,
            height: cs?.height,
            flex: cs?.flex,
          }
        : null,
      meta: meta
        ? { h: meta.offsetHeight, top: meta.offsetTop, bottom: meta.getBoundingClientRect().bottom }
        : null,
    };
    void emitTo("main", "inspace:music-diag", report);
    return;
  } else {
    return;
  }
  persistPlayback();
  paintTransport();
  renderNow();
});
pinBtn.addEventListener("click", () => {
  pinned = !pinned;
  localStorage.setItem("inspace:audio-pinned", pinned ? "1" : "0");
  void appWindow.setAlwaysOnTop(pinned).catch(() => {});
  pinBtn.classList.toggle("is-on", pinned);
});
minBtn.addEventListener("click", () => {
  void appWindow.minimize();
});

document.addEventListener("keydown", (event) => {
  const target = event.target;
  const typing = target?.closest?.("input, textarea, select, [contenteditable='true']");
  if (typing || target?.closest?.("button")) return;

  if (event.key === "Escape") {
    modePop.hidden = true;
    closeThemePop();
    closePlaylistMenu();
    return;
  }
  if (event.code === "Space") {
    event.preventDefault();
    if (currentTrack()) void (audio.paused ? audio.play() : audio.pause());
    return;
  }
  if (event.ctrlKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1, snap?.mode === "list-loop");
    return;
  }
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    if (!currentTrack() || !Number.isFinite(audio.duration)) return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? -5 : 5;
    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
    return;
  }
  if (event.key.toLowerCase() === "m") {
    event.preventDefault();
    audio.muted = !audio.muted;
    paintVolume();
    persistPlayback();
  }
});

async function shut() {
  audio.pause();
  if (snap?.current) {
    await invoke("music_position", {
      key: snap.current,
      position: audio.currentTime,
      volume: audio.volume,
    }).catch(() => {});
  }
  await emitTo("main", "inspace:music-closed", {}).catch(() => {});
  await appWindow.destroy();
}
document.getElementById("audio-close").addEventListener("click", () => void shut());
appWindow.onCloseRequested((event) => {
  event.preventDefault();
  void shut();
});

(async function boot() {
  const autoplay = new URLSearchParams(location.search).get("autoplay") === "1";
  renderThemeMenu();
  pinBtn.classList.toggle("is-on", pinned);
  if (pinned) void appWindow.setAlwaysOnTop(true).catch(() => {});
  paintVolume();
  activateView(activeView);
  applyQueueWidth(queueWidth, { persist: false });
  try {
    const state = await invoke("music_state");
    await applyState(state, autoplay && Boolean(state.current));
    if (!playlists.length) void loadPlaylists();
  } catch (error) {
    showToast(String(error));
  }
})();
