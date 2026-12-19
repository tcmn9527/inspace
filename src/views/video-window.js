/* 视频播放窗口（主窗口这一侧）。
 *
 * 播放窗口是个独立的系统窗口（label = video-player），和主窗口同级：
 * 能在桌面上随便拖，置顶时真的压在所有程序之上。窗口内容和创建逻辑
 * 分别在 video.html 与 Rust 的 open_video_player 里，这里只负责发指令
 * 和记住"现在放的是哪一块"，供删块时判断要不要收窗口。
 */

import { mediaLabel } from "./canvas-items/dom-media.js";
import { current, refreshFileBlock, scheduleItemsSave } from "./canvas.js";
import { dropCoverFile } from "./canvas/cover.js";
import { videoCover } from "./canvas-store.js";

const { invoke } = window.__TAURI__.core;
const { emitTo, listen } = window.__TAURI__.event;

/* 当前窗口里放着的块 id：空串表示窗口没开（或已关） */
let playingItemId = "";

let listening = false;

/* 只挂一次：子窗口关闭时把它自己从状态里摘掉 */
function watchClose() {
  if (listening) return;
  listening = true;
  listen("inspace:video-closed", () => {
    playingItemId = "";
  });
  /* 播放窗口里右键"将当前帧设为封面"：那边只报时间点，
     块和画布都在这边，抽帧、落字段、刷新卡面一条龙在这儿做完 */
  listen("inspace:video-set-cover", (event) => {
    const shot = String(event.payload?.shot || "");
    const vw = Number(event.payload?.vw || 0);
    const vh = Number(event.payload?.vh || 0);
    void grabCoverAt(Number(event.payload?.time || 0), shot, vw, vh);
  });
}

async function grabCoverAt(time, shot, vw, vh) {
  /* 播放窗口现在是 mpv 原生窗口，没有 WebView 可以 emit 过去：
     成功/失败都交给 Rust 转成 mpv 里那行提示（旧窗口那边的监听留着不影响） */
  const reply = (ok, message) => {
    emitTo("video-player", "inspace:video-cover-result", { ok, message }).catch(() => {});
    invoke("mpv_toast", { message: ok ? message || "封面已更新" : `封面失败：${message}` }).catch(
      () => {},
    );
  };

  const item = current?.items?.find((one) => one.id === playingItemId);
  if (!item || item.type !== "video" || !item.src) {
    await reply(false, "找不到正在播放的视频");
    return;
  }
  try {
    const key = `video-${item.id}-${Date.now()}.jpg`;
    const oldKey = item.coverKey;
    /* 播放窗口那边已经让 mpv 截了一帧（HDR 也做过色调映射）。有这张就用它：
       自己再抽一次帧，DV/PQ 的片子会暗一大截，和窗口里看到的对不上。
       拿不到才退回 ffmpeg 按时间点抽帧。 */
    if (shot) {
      await invoke("canvas_video_cover_from_shot", {
        id: current.meta.id,
        key,
        shot,
        vw: vw || 0,
        vh: vh || 0,
      });
    } else {
      await videoCover(current.meta.id, item.src, Boolean(item.linked), key, time);
    }
    item.coverKey = key;
    /* 这一张是用户自己挑的帧，按自定义封面记，别被自动抽帧覆盖 */
    item.coverCustom = true;
    item.coverPreset = "";
    item.coverAuto = false;
    item.coverOff = false;
    scheduleItemsSave();
    /* 一块只留一张：之前那张（自动抽的还是设过的）连同文件一起收掉 */
    if (oldKey && oldKey !== key) void dropCoverFile(current.meta.id, oldKey);
    refreshFileBlock(item);
    await reply(true, "封面已更新");
  } catch (error) {
    await reply(false, String(error?.message || error));
  }
}

export function isVideoWindowOpen(itemId) {
  return Boolean(playingItemId) && (!itemId || playingItemId === itemId);
}

export function closeVideoWindow() {
  playingItemId = "";
  return invoke("close_video_player");
}

/* 删块时用：放的正是这一块（或主窗口重载过、认不出是哪一块）才收窗口，
   放的是别的片子就不动它 */
export async function closeVideoWindowFor(itemId) {
  if (playingItemId && playingItemId !== itemId) return;
  const open = await invoke("video_player_open").catch(() => false);
  if (!open) {
    playingItemId = "";
    return;
  }
  await closeVideoWindow();
}

/* item 只用来取片名和路径；canvasId 决定相对路径落在哪个画布目录下 */
export function openVideoWindow(item, canvasId) {
  if (!item?.src) return Promise.resolve();
  watchClose();
  playingItemId = item.id;
  return invoke("open_video_player", {
    canvas: canvasId || "",
    src: item.src,
    linked: Boolean(item.linked),
    name: mediaLabel(item),
  });
}
