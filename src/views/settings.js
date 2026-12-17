/* 设置窗口的内容：数据文件夹、图片生成、MCP、视频组件。

   这个模块只管各页里的控件和状态，窗口长什么样、左侧菜单选哪一项由
   settings-window.js 负责。所有路径/模型目录都在 Rust 侧，主窗口和这里读写同一份。

   视频组件只在没认到的时候才出现：那种情况下用户需要「把 ffmpeg.exe 放进哪个文件夹」
   和「放完了点一下重新检测」，整张卡就是为这两步存在的。认到了就一行都不显示，
   因为这时候他没有任何事可干——音轨转 AAC 是画布里点播放时顺手做的。 */

import { choiceDialog, confirmDialog, progressDialog } from "./dialog.js";
import { createModelPicker } from "./model-picker.js";

const { invoke } = window.__TAURI__.core;
const { emit, emitTo } = window.__TAURI__.event;
/* Tauri v2 的 Channel 在 core 里，不在 event 里；0.0.11 从 event 取，
   结果一直是 undefined，检查到新版本后下载前就抛错。 */
const Channel = window.__TAURI__?.core?.Channel;

const ui = {};
const UPDATE_STATE_KEY = "inspace.updateState";
const UPDATE_EVENT = "inspace:update-state";
/* 两处模型选择器（AI 图片 / AI 视频），在 initSettings 里建 */
let genModelPicker = null;
let videoModelPicker = null;
let statusTimer = 0;
let currentRoot = "";
let isPortable = false; /* 绿色版：更新只提示手动下载 zip，不调用安装器 */
let mcpInfo = null;
let mcpStatusTimer = 0;
let onFfmpegState = null;

/* 搬运在后台线程跑，进度走 data-root-move 事件。命令一返回，线程就可能已经发过
   好几条了，所以监听器常驻、事件先按任务号攒着，等进度弹层挂上再补画。 */
const moveEvents = new Map();
let activeMove = null;

function showError(message) {
  ui.error.textContent = message;
  ui.error.hidden = !message;
}

function showFfmpegError(message) {
  ui.ffmpegError.textContent = message;
  ui.ffmpegError.hidden = !message;
}

function showStatus(message) {
  clearTimeout(statusTimer);
  ui.status.textContent = message;
  ui.status.hidden = false;
  statusTimer = setTimeout(() => {
    ui.status.hidden = true;
  }, 3000);
}

function setBusy(busy) {
  for (const button of [ui.pick, ui.reveal, ui.reset]) button.disabled = busy;
}

/* options.onFfmpegState(found)：视频组件这一页只在缺 ffmpeg 时才出现在菜单里，
   检测是异步的，检测完让窗口那边同步菜单。 */
export function initSettings(options = {}) {
  onFfmpegState = options.onFfmpegState || null;
  ui.path = document.querySelector("#settings-data-path");
  ui.pick = document.querySelector("#settings-data-pick");
  ui.reveal = document.querySelector("#settings-data-reveal");
  ui.reset = document.querySelector("#settings-data-reset");
  ui.status = document.querySelector("#settings-data-status");
  ui.error = document.querySelector("#settings-data-error");
  ui.ffmpegCard = document.querySelector("#settings-ffmpeg-card");
  ui.ffmpegDir = document.querySelector("#settings-ffmpeg-dir");
  ui.ffmpegReveal = document.querySelector("#settings-ffmpeg-reveal");
  ui.ffmpegRecheck = document.querySelector("#settings-ffmpeg-recheck");
  ui.ffmpegError = document.querySelector("#settings-ffmpeg-error");
  ui.mcpUrl = document.querySelector("#settings-mcp-url");
  ui.mcpCopy = document.querySelector("#settings-mcp-copy");
  ui.mcpReset = document.querySelector("#settings-mcp-reset");
  ui.mcpStatus = document.querySelector("#settings-mcp-status");
  ui.mcpError = document.querySelector("#settings-mcp-error");
  ui.genApi = document.querySelector("#settings-gen-api");
  ui.genProvider = document.querySelector("#settings-gen-provider");
  ui.genApiRemote = document.querySelector("#settings-gen-api-remote");
  ui.genComfy = document.querySelector("#settings-gen-comfy");
  ui.genApiProtocol = document.querySelector("#settings-gen-api-protocol");
  ui.genApiUrl = document.querySelector("#settings-gen-api-url");
  ui.genApiModel = document.querySelector("#settings-gen-api-model");
  ui.genApiModelToggle = document.querySelector("#settings-gen-api-model-toggle");
  ui.genApiModelPanel = document.querySelector("#settings-gen-api-model-panel");
  ui.genApiHint = document.querySelector("#settings-gen-api-hint");
  ui.genApiKey = document.querySelector("#settings-gen-api-key");
  ui.genApiParallel = document.querySelector("#settings-gen-api-parallel");
  ui.genApiReload = document.querySelector("#settings-gen-api-reload");
  ui.comfyUrl = document.querySelector("#settings-comfy-url");
  ui.comfyWorkflow = document.querySelector("#settings-comfy-workflow");
  ui.comfyPick = document.querySelector("#settings-comfy-pick");
  ui.comfyTest = document.querySelector("#settings-comfy-test");
  ui.genApiStatus = document.querySelector("#settings-gen-api-status");
  ui.genApiError = document.querySelector("#settings-gen-api-error");
  ui.videoProtocol = document.querySelector("#settings-video-protocol");
  ui.videoUrl = document.querySelector("#settings-video-url");
  ui.videoKey = document.querySelector("#settings-video-key");
  ui.videoModel = document.querySelector("#settings-video-model");
  ui.videoModelToggle = document.querySelector("#settings-video-model-toggle");
  ui.videoModelPanel = document.querySelector("#settings-video-model-panel");
  ui.videoHint = document.querySelector("#settings-video-hint");
  ui.videoParallel = document.querySelector("#settings-video-parallel");
  ui.videoReload = document.querySelector("#settings-video-reload");
  ui.videoStatus = document.querySelector("#settings-video-status");
  ui.videoError = document.querySelector("#settings-video-error");
  ui.videoCloudBox = document.querySelector("#settings-video-cloud");
  ui.videoDir = document.querySelector("#settings-video-dir");
  ui.aboutVersion = document.querySelector("#settings-about-version");
  ui.updateCheck = document.querySelector("#settings-update-check");
  ui.updateStatus = document.querySelector("#settings-update-status");

  /* 模型选择器：点箭头就把接口重新问一遍（load 每次展开都会跑），
     所以不管设置页是刚打开还是放了很久，看到的都是当下支持的模型 */
  genModelPicker = createModelPicker({
    input: ui.genApiModel,
    toggle: ui.genApiModelToggle,
    panel: ui.genApiModelPanel,
    load: () => invoke("gen_api_models", { config: readGenApiForm() }),
    onPick: () => void saveGenApiForm(),
  });
  videoModelPicker = createModelPicker({
    input: ui.videoModel,
    toggle: ui.videoModelToggle,
    panel: ui.videoModelPanel,
    load: () => invoke("gen_video_models", { config: readVideoForm() }),
    onPick: () => void saveVideoForm(),
  });

  ui.pick.addEventListener("click", pickRoot);
  ui.reveal.addEventListener("click", reveal);
  ui.reset.addEventListener("click", reset);
  ui.ffmpegReveal.addEventListener("click", revealFfmpegDir);
  ui.ffmpegRecheck.addEventListener("click", refreshFfmpeg);
  ui.mcpCopy.addEventListener("click", copyMcpConfig);
  ui.mcpReset.addEventListener("click", resetMcpToken);
  applyUpdateState(readUpdateState());
  ui.updateCheck.addEventListener("click", checkForUpdate);
  /* 绿色版没有安装器：查一次标记，异步回来后重画更新按钮文案。
     查询失败按安装版处理，不会影响正常使用。 */
  invoke("app_is_portable").then((value) => {
    isPortable = Boolean(value);
    applyUpdateState(readUpdateState());
  }).catch(() => {});
  for (const field of [ui.genApiUrl, ui.genApiKey]) {
    /* 地址和 Key 填完就去把模型列表读回来：模型名不给手填，只能从列表里挑 */
    field.addEventListener("blur", async () => {
      await saveGenApiForm();
      await reloadGenApiModels();
    });
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        field.blur();
      }
    });
  }
  ui.genApiModel.addEventListener("change", saveGenApiForm);
  ui.genApiParallel.addEventListener("change", saveGenApiForm);
  ui.genProvider.addEventListener("change", async () => {
    paintGenApi();
    await saveGenApiForm();
  });
  ui.genApiProtocol.addEventListener("change", async () => {
    /* 换了协议就是换了服务商：旧模型名不一定还在，清掉让人重挑，
       免得拿着上一家的模型名去发请求，报一串看不懂的 404 */
    ui.genApiModel.value = "";
    genModelPicker?.setItems([]);
    paintGenApi();
    await saveGenApiForm();
    await reloadGenApiModels();
  });
  ui.genApiReload.addEventListener("click", reloadGenApiModels);
  ui.comfyUrl.addEventListener("blur", saveGenApiForm);
  ui.comfyPick.addEventListener("click", pickComfyWorkflow);
  ui.comfyTest.addEventListener("click", probeComfyui);
  ui.videoProtocol.addEventListener("change", async () => {
    /* 换协议就是换了一家，旧模型名不一定还在 */
    ui.videoModel.value = "";
    videoModelPicker?.setItems([]);
    paintVideoUrl();
    await saveVideoForm();
    await reloadVideoModels();
  });
  for (const field of [ui.videoUrl, ui.videoKey]) {
    field.addEventListener("blur", async () => {
      await saveVideoForm();
      await reloadVideoModels();
    });
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        field.blur();
      }
    });
  }
  ui.videoModel.addEventListener("change", saveVideoForm);
  ui.videoParallel.addEventListener("change", saveVideoForm);
  ui.videoReload.addEventListener("click", () => reloadVideoModels());
  setupMoveEvents();
}

function setupMoveEvents() {
  const listen = window.__TAURI__?.event?.listen;
  if (typeof listen !== "function") return;
  Promise.resolve(
    listen("data-root-move", (event) => {
      const payload = event?.payload;
      if (!payload?.job) return;
      moveEvents.set(payload.job, payload);
      activeMove?.(payload);
    }),
  ).catch(() => {});
}

export async function refreshSettings() {
  try {
    currentRoot = await invoke("data_root");
    ui.path.textContent = currentRoot;
  } catch (error) {
    showError(String(error));
  }
  refreshFfmpeg();
  refreshMcp();
  refreshGen();
  refreshVideo();
  refreshAbout();
}

async function refreshAbout() {
  if (!ui.aboutVersion) return;
  try {
    ui.aboutVersion.textContent = `v${await invoke("app_version")}`;
  } catch (error) {
    ui.aboutVersion.textContent = "未知";
  }
}

/* 新版本提示：主窗口齿轮和本窗口「关于」共用 localStorage 里的一份状态 */
function readUpdateState() {
  try {
    return JSON.parse(localStorage.getItem(UPDATE_STATE_KEY) || "null");
  } catch {
    return null;
  }
}

export function applyUpdateState(info) {
  const has = Boolean(info?.version);
  document.querySelector('.settings-nav-item[data-pane="about"]')?.classList.toggle("has-update", has);
  if (ui.updateCheck) {
    /* 绿色版不能调用安装器（会把正式版装进系统），点按钮改成打开 Release 页手动下载 */
    ui.updateCheck.textContent = has
      ? (isPortable ? "下载绿色版" : "升级新版本")
      : "检查更新";
    ui.updateCheck.classList.toggle("has-update", has);
  }
  if (ui.updateStatus && has) {
    ui.updateStatus.textContent = isPortable
      ? `发现新版本：v${info.version}，请在打开的页面下载绿色版 zip 覆盖`
      : `发现新版本：v${info.version}`;
  }
}

function publishUpdateState(info) {
  try {
    if (info) localStorage.setItem(UPDATE_STATE_KEY, JSON.stringify(info));
    else localStorage.removeItem(UPDATE_STATE_KEY);
  } catch {
    /* 写不进去不影响本窗口显示 */
  }
  applyUpdateState(info);
  emit(UPDATE_EVENT, info).catch(() => {});
}

/* 真正下载安装：点击「升级新版本」后不再二次确认，直接走更新器 */
async function installUpdate() {
  const button = ui.updateCheck;
  const status = ui.updateStatus;
  button.disabled = true;
  try {
    const update = await invoke("plugin:updater|check", { timeout: 15000 });
    if (!update) {
      publishUpdateState(null);
      status.textContent = "已是最新版本";
      return;
    }
    /* 没有 Channel 也要能升级：进度只是锦上添花，不该挡住下载安装 */
    const channel = Channel ? new Channel() : null;
    if (channel) {
      let total = 0;
      let done = 0;
      channel.onmessage = (event) => {
        if (event.event === "Started") total = Number(event.data.contentLength) || 0;
        if (event.event === "Progress") done += Number(event.data.chunkLength) || 0;
        if (event.event === "Progress" && total > 0) {
          status.textContent = `正在下载更新 ${Math.min(99, Math.round((done / total) * 100))}%`;
        } else if (event.event === "Finished") {
          status.textContent = "下载完成，正在安装…";
        }
      };
    }
    status.textContent = channel ? "正在下载更新 0%" : "正在下载更新…";
    await invoke("plugin:updater|download_and_install", {
      rid: update.rid,
      ...(channel ? { onEvent: channel } : {}),
    });
    status.textContent = "安装完成，正在重启…";
    await invoke("plugin:process|restart");
  } catch (error) {
    status.textContent = `升级失败：${String(error?.message || error)}`;
  } finally {
    button.disabled = false;
  }
}

/* 检查更新：没发现新版本就提示已是最新；发现了只点亮提示，
   再点同一个按钮才下载安装（那一步直接执行，不再弹确认）。 */
async function checkForUpdate() {
  if (!ui.updateStatus || !ui.updateCheck) return;
  const button = ui.updateCheck;
  const status = ui.updateStatus;
  if (readUpdateState()?.version) {
    if (isPortable) {
      /* 绿色版：下载 zip 自己覆盖，数据和程序在同一文件夹，覆盖不会丢书和画布。
         只打开 Release 页，绝不调用 updater 的安装器。 */
      await invoke("plugin:opener|open_url", { url: "https://github.com/tcmn9527/inspace/releases/latest" })
        .catch((error) => { status.textContent = `打开下载页失败：${String(error?.message || error)}`; });
      return;
    }
    await installUpdate();
    return;
  }
  button.disabled = true;
  status.textContent = "正在检查更新…";
  try {
    const update = await invoke("plugin:updater|check", { timeout: 15000 });
    if (!update) {
      publishUpdateState(null);
      status.textContent = "已是最新版本";
      return;
    }
    publishUpdateState({ version: String(update.version) });
  } catch (error) {
    status.textContent = `检查失败：${String(error?.message || error)}`;
  } finally {
    button.disabled = false;
  }
}

function sameDir(a, b) {
  const norm = (p) => p.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase();
  return norm(a) === norm(b);
}

function countText(counts) {
  const bits = [];
  if (counts.canvases) bits.push(`${counts.canvases} 个画布`);
  return bits.join("、");
}

const hasAny = (counts) => counts.canvases > 0;

const STATUS_TEXT = {
  copy: "已复制一份到新文件夹，旧文件夹原样留着",
  move: "数据已搬到新文件夹，旧文件夹里的文件在回收站",
  fresh: "已切换文件夹，原有数据留在原地",
};

const MOVE_TITLE = { copy: "正在拷贝数据…", move: "正在搬运数据…" };
const STAGE_TEXT = { copy: "复制到新文件夹", recycle: "旧文件送回收站" };

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, Number(bytes) || 0);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

/* 后端报的是「处理到第几个文件 + 当前大文件的字节数」，两者合成一根条：
   小文件一格一格走，碰到几 GB 的视频时按字节填，不至于盯着不动。 */
function paintMove(dialog, payload) {
  const bytes = payload.bytesTotal > 0 ? Math.min(1, payload.bytesDone / payload.bytesTotal) : 0;
  const fraction = payload.total > 0 ? Math.min(1, (payload.done + bytes) / payload.total) : 0;
  const bits = [`${STAGE_TEXT[payload.stage] || "搬运"} ${payload.done} / ${payload.total} 个`];
  if (payload.bytesTotal > 0) {
    bits.push(`${formatBytes(payload.bytesDone)} / ${formatBytes(payload.bytesTotal)}`);
  }
  if (payload.label) bits.push(payload.label);
  dialog.set(fraction, bits.join(" · "));
}

/* 等一次搬运跑完，返回 done / cancelled / error 三种收尾事件之一。
   弹层是攒到第一条进度才建：几十个几百个小文件一眨眼就完，提前弹反而闪人。 */
function watchMove(job, mode) {
  return new Promise((resolve) => {
    let dialog = null;

    const finish = (payload) => {
      activeMove = null;
      moveEvents.delete(job);
      dialog?.close();
      resolve(payload);
    };

    const handle = (payload) => {
      if (payload.job !== job) return;
      if (payload.phase !== "progress") {
        finish(payload);
        return;
      }
      if (!dialog) {
        dialog = progressDialog({ title: MOVE_TITLE[mode] || "正在搬运数据…" });
        dialog.onCancel(async () => {
          dialog.cancelPending();
          try {
            await invoke("data_root_cancel", { job });
          } catch (error) {
            dialog.setText?.(String(error));
          }
        });
      }
      paintMove(dialog, payload);
    };

    activeMove = handle;
    const backlog = moveEvents.get(job);
    if (backlog) handle(backlog);
  });
}

/* 主窗口和设置窗口是两个 webview：换完数据根要让它重新进一次画布，
   不然页面上还挂着旧目录那些内容。 */
function broadcast(name, payload = {}) {
  emitTo("main", name, payload).catch(() => {});
}

function applyRoot(path, mode) {
  currentRoot = path;
  ui.path.textContent = path;
  window.dispatchEvent(new Event("data-root-changed"));
  broadcast("inspace:data-root-changed");
  showStatus(STATUS_TEXT[mode]);
}

/* 换目录前先问清旧文件夹怎么处置：拷贝留两份、剪贴清旧的、新建谁也不动。
   源目录本来就空的话没什么可问的，直接切。
   新建只挪指针，一步就完；拷贝/剪贴把搬运交给后台线程，前端弹进度条，随时能停。 */
async function switchRoot(target) {
  if (sameDir(target, currentRoot)) {
    showStatus("已经在这个文件夹了");
    return;
  }
  const from = await invoke("data_stats", { root: currentRoot });
  let mode = "fresh";
  if (hasAny(from)) {
    const to = await invoke("data_stats", { root: target });
    const full = hasAny(to);
    const choice = await choiceDialog({
      title: "旧文件夹里的数据怎么处理？",
      message: `现有 ${countText(from)}。新文件夹：${target}`,
      options: [
        {
          value: "copy",
          label: "拷贝",
          hint: full
            ? "目标里已经有数据，会拒绝以免两份混在一起"
            : "新文件夹放一份，旧文件夹原样留着；以后两边各改各的",
        },
        {
          value: "move",
          label: "剪贴",
          hint: full
            ? "目标里已经有数据，会拒绝以免两份混在一起"
            : "新文件夹放一份，旧文件夹里的数据文件送进回收站",
        },
        {
          value: "fresh",
          label: "新建",
          hint: full
            ? `切过去显示那一份（${countText(to)}），原来的不动`
            : "什么都不带，新文件夹从空的开始；旧数据原地留着，指回来还能看见",
        },
      ],
    });
    if (choice === null) return;
    mode = choice;
  }
  const switchResult = await invoke("data_set_root", { root: target, mode });
  if (!switchResult.job) {
    applyRoot(switchResult.path, mode);
    return;
  }
  const outcome = await watchMove(switchResult.job, mode);
  if (outcome.phase === "done") {
    applyRoot(switchResult.path, mode);
  } else if (outcome.phase === "cancelled") {
    showStatus("已停止：复制过去的都清掉了，旧文件夹没动");
  } else {
    showError(outcome.error || "搬运数据失败");
  }
}

/* 认到了就什么都不显示：这时候用户没事儿可干——转音轨是画布里点播放时顺手做的。
   只有没认到（或检测本身出错）才摆出修复入口：放哪儿、打开文件夹、重新检测。 */
async function refreshFfmpeg() {
  showFfmpegError("");
  try {
    const status = await invoke("ffmpeg_status");
    ui.ffmpegCard.hidden = status.found;
    if (!status.found) ui.ffmpegDir.textContent = status.componentsDir;
    onFfmpegState?.(status.found);
  } catch (error) {
    ui.ffmpegCard.hidden = false;
    showFfmpegError(String(error));
    onFfmpegState?.(false);
  }
}

async function revealFfmpegDir() {
  showFfmpegError("");
  ui.ffmpegReveal.disabled = true;
  try {
    await invoke("ffmpeg_reveal");
  } catch (error) {
    showFfmpegError(String(error));
  } finally {
    ui.ffmpegReveal.disabled = false;
  }
}

async function pickRoot() {
  showError("");
  setBusy(true);
  try {
    const path = await invoke("data_pick_root");
    if (path) await switchRoot(path);
  } catch (error) {
    showError(String(error));
  } finally {
    setBusy(false);
  }
}

async function reveal() {
  showError("");
  try {
    await invoke("data_reveal");
  } catch (error) {
    showError(String(error));
  }
}

async function reset() {
  showError("");
  setBusy(true);
  try {
    await switchRoot(await invoke("data_default_root"));
  } catch (error) {
    showError(String(error));
  } finally {
    setBusy(false);
  }
}

/* ---------- Agent 连接（MCP） ---------- */

function showMcpError(message) {
  ui.mcpError.textContent = message || "";
  ui.mcpError.hidden = !message;
}

function showMcpStatus(message) {
  clearTimeout(mcpStatusTimer);
  ui.mcpStatus.textContent = message;
  ui.mcpStatus.hidden = false;
  mcpStatusTimer = setTimeout(() => {
    ui.mcpStatus.hidden = true;
  }, 3000);
}

function mcpConfigText() {
  if (!mcpInfo?.running) return "";
  return JSON.stringify(
    {
      mcpServers: {
        inspace: {
          type: "http",
          url: mcpInfo.url,
          headers: { Authorization: `Bearer ${mcpInfo.token}` },
        },
      },
    },
    null,
    2,
  );
}

async function refreshMcp() {
  showMcpError("");
  try {
    mcpInfo = await invoke("mcp_info");
  } catch (error) {
    mcpInfo = null;
    ui.mcpUrl.textContent = "状态读取失败";
    ui.mcpCopy.disabled = true;
    showMcpError(String(error));
    return;
  }
  if (!mcpInfo?.running) {
    ui.mcpUrl.textContent = "本地服务没有启动";
    ui.mcpCopy.disabled = true;
    showMcpError(mcpInfo?.error || "本地 MCP 服务没有启动");
    return;
  }
  ui.mcpUrl.textContent = mcpInfo.url;
  ui.mcpCopy.disabled = false;
}

async function copyMcpConfig() {
  const text = mcpConfigText();
  if (!text) {
    showMcpError("连接配置还没准备好");
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    showMcpError("");
    showMcpStatus("已复制连接配置");
  } catch (error) {
    showMcpError(`复制失败：${error}`);
  }
}

async function resetMcpToken() {
  const ok = await confirmDialog({
    title: "重置 MCP token",
    message: "已经连上的 agent 会断开，需要重新复制新的连接配置给它们。",
    okText: "重置",
    danger: true,
  });
  if (!ok) return;
  try {
    await invoke("mcp_reset_token");
    await refreshMcp();
    showMcpStatus("token 已重置，请重新复制连接配置");
  } catch (error) {
    showMcpError(String(error));
  }
}

/* ---------- 图片生成 ---------- */

/* 两种运行方式共用同一张卡：云端 API，或本地 ComfyUI。 */
let genApi = {
  enabled: true,
  provider: "api",
  protocol: "images",
  baseUrl: "",
  apiKey: "",
  model: "",
  parallel: 2,
  comfyUrl: "http://127.0.0.1:8188",
  comfyWorkflow: "",
};
let genBusy = false;

/* 七种协议：前两种是 OpenAI 的形状，其余各家按官方接口来。
   地址留空就用该协议的官方默认，所以占位符写的就是那个默认值。 */
const GEN_API_PROTOCOLS = new Set([
  "images",
  "chat",
  "gemini",
  "dashscope",
  "ark",
  "minimax",
  "custom",
]);

const GEN_API_URL_HINTS = {
  images: "https://api.openai.com/v1",
  chat: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com",
  dashscope: "https://dashscope.aliyuncs.com",
  ark: "https://ark.cn-beijing.volces.com/api/v3",
  minimax: "https://api.minimax.cn",
  custom: "https://你的网关/完整生成地址",
};

/* 每个协议自己要交代的事：地址怎么填、能不能带参考图、模型在哪取。
   写在提示行里，省得用户一个个试出来。 */
const GEN_API_HINTS = {
  images: "填到 /v1 为止，程序自己拼 /images/generations 和 /images/edits。支持参考图与局部重绘（可带遮罩）。",
  chat: "填到 /v1 为止，走 /chat/completions 多模态。能带参考图，但尺寸由模型定，控制不了。",
  gemini: "地址可留空（用官方）。模型挑 gemini-*-image 那几档能带参考图，imagen-* 只吃文生图；比例按最接近的一档取。",
  dashscope: "地址可留空（用官方）。文生图是原生异步，出图要轮询几十秒；参考图只收公网 URL，画布里的本地图发不进去。想用 qwen-image 走兼容模式，请选 OpenAI Images 协议、地址填 …/compatible-mode/v1。",
  ark: "填到 /api/v3 为止。形状同 OpenAI Images；参考图只收公网 URL，画布里的本地图发不进去。",
  minimax: "地址可留空（用国内站）。同步返回；参考图走 subject_reference，一次只带一张。",
  custom: "接口地址填完整的生成地址（不再拼路径）。按 OpenAI 图片的 JSON 格式发，不带参考图。",
};

function showGenApiError(message) {
  ui.genApiError.textContent = message;
  ui.genApiError.hidden = !message;
}

function showGenApiStatus(message) {
  ui.genApiStatus.textContent = message || "";
  ui.genApiStatus.hidden = !message;
}

function apiProblem(config = genApi) {
  if (config.provider === "comfyui") {
    if (!String(config.comfyWorkflow || "").trim()) return "API 格式工作流 JSON";
    return "";
  }
  /* 除自定义之外都有官方默认地址，地址留空不算缺（和后端 problem() 保持一致） */
  if (config.protocol === "custom" && !config.baseUrl.trim()) return "接口地址";
  if (!config.model.trim()) return "模型名";
  if (!(config.apiKey || "").trim()) return "API Key";
  return "";
}

/* 协议换了，提示行和地址占位符跟着换 —— 各家的默认地址和能不能带图都不一样 */
function paintGenApi() {
  const provider = ui.genProvider.value === "comfyui" ? "comfyui" : "api";
  const comfy = provider === "comfyui";
  ui.genApiRemote.hidden = comfy;
  ui.genComfy.hidden = !comfy;
  ui.genApiReload.hidden = comfy;
  ui.comfyTest.hidden = !comfy;
  const protocol = ui.genApiProtocol.value;
  ui.genApiUrl.placeholder = GEN_API_URL_HINTS[protocol] || "";
  ui.genApiHint.textContent = GEN_API_HINTS[protocol] || "";
  ui.genApiModel.disabled = genBusy || comfy;
}

function fillGenApiForm() {
  ui.genProvider.value = genApi.provider === "comfyui" ? "comfyui" : "api";
  ui.genApiProtocol.value = GEN_API_PROTOCOLS.has(genApi.protocol)
    ? genApi.protocol
    : "images";
  ui.genApiUrl.value = genApi.baseUrl || "";
  ui.genApiKey.value = genApi.apiKey || "";
  ui.genApiParallel.value = String(genApi.parallel || 2);
  ui.comfyUrl.value = genApi.comfyUrl || "http://127.0.0.1:8188";
  ui.comfyWorkflow.value = genApi.comfyWorkflow || "";
  fillModelOptions([]);
  paintGenApi();
}

/* 把读到的模型交给选择器当候选。输入框仍然可编辑：万相、方舟、MiniMax 这些
   没有 /models 接口，内置清单一更新就跟不上，得让用户自己能填。 */
function fillModelOptions(names) {
  const current = genApi.model || "";
  const list = [...new Set(names)];
  if (current && !list.includes(current)) list.unshift(current);
  genModelPicker?.setItems(list);
  if (!ui.genApiModel.value.trim()) {
    ui.genApiModel.value = current || list[0] || "";
  }
  ui.genApiModel.disabled = genBusy;
}

function readGenApiForm() {
  return {
    ...genApi,
    enabled: true,
    provider: ui.genProvider.value === "comfyui" ? "comfyui" : "api",
    protocol: GEN_API_PROTOCOLS.has(ui.genApiProtocol.value)
      ? ui.genApiProtocol.value
      : "images",
    baseUrl: ui.genApiUrl.value.trim(),
    model: ui.genApiModel.value.trim(),
    apiKey: ui.genApiKey.value,
    parallel: Math.min(10, Math.max(1, Math.round(Number(ui.genApiParallel.value) || 2))),
    comfyUrl: ui.comfyUrl.value.trim(),
    comfyWorkflow: ui.comfyWorkflow.value.trim(),
  };
}

async function saveGenApiForm() {
  const next = readGenApiForm();
  if (
    next.provider === genApi.provider &&
    next.protocol === genApi.protocol &&
    next.baseUrl === genApi.baseUrl &&
    next.model === genApi.model &&
    next.apiKey === genApi.apiKey &&
    next.parallel === genApi.parallel &&
    next.comfyUrl === genApi.comfyUrl &&
    next.comfyWorkflow === genApi.comfyWorkflow
  ) {
    return;
  }
  showGenApiError("");
  try {
    genApi = await invoke("gen_api_set", { config: next });
    const missing = apiProblem();
    showGenApiStatus(missing ? `还差：${missing}` : "");
    if (next.provider === "comfyui") paintGenApi();
  } catch (error) {
    showGenApiError(String(error));
  }
}

async function reloadGenApiModels() {
  const form = readGenApiForm();
  if (form.provider === "comfyui") {
    await probeComfyui();
    return;
  }
  /* 万相、方舟、MiniMax 没有列表接口，后端直接给内置清单，不用联网也不用 Key */
  const offline =
    form.protocol === "dashscope" || form.protocol === "minimax" || form.protocol === "ark";
  if (form.protocol === "custom" && !form.baseUrl.trim()) {
    showGenApiError("自定义协议要填完整的生成地址");
    return;
  }
  if (!offline && !(form.apiKey || "").trim()) {
    showGenApiError("先把 API Key 填上");
    return;
  }
  showGenApiError("");
  ui.genApiReload.disabled = true;
  ui.genApiModel.disabled = true;
  showGenApiStatus("读取模型列表…");
  try {
    const names = await invoke("gen_api_models", { config: form });
    fillModelOptions(names);
    showGenApiStatus(`读到 ${names.length} 个模型；挑一个就能出图`);
    /* 清单里预选的不一定是已保存的那个：把它落库，界面显示的就是真会用的 */
    if (ui.genApiModel.value && ui.genApiModel.value !== genApi.model) {
      await saveGenApiForm();
      showGenApiStatus(`读到 ${names.length} 个模型；现在用的是 ${ui.genApiModel.value}`);
    }
  } catch (error) {
    fillModelOptions([]);
    showGenApiStatus("");
    showGenApiError(String(error));
  } finally {
    ui.genApiReload.disabled = false;
    /* 模型框始终可编辑，读不到清单也能手填 */
    ui.genApiModel.disabled = false;
  }
}

/* 打开设置：只读配置和一句状态，不主动打网络——列表要用户点「重新读取模型」。 */
async function refreshGen() {
  showGenApiError("");
  genApi = await invoke("gen_api_get").catch(() => genApi);
  genApi.enabled = true;
  fillGenApiForm();
  const missing = apiProblem();
  showGenApiStatus(
    missing
      ? `还差：${missing}`
      : genApi.provider === "comfyui"
        ? `已配置：${genApi.comfyUrl || "http://127.0.0.1:8188"} · ${genApi.comfyWorkflow}`
        : `已连：${genApi.baseUrl || GEN_API_URL_HINTS[genApi.protocol] || "官方默认地址"} · ${genApi.model}`,
  );
}

async function pickComfyWorkflow() {
  try {
    const picked = await invoke("canvas_pick_file");
    if (!picked) return;
    if (String(picked.ext || "").toLowerCase() !== "json") {
      showGenApiError("请选择 ComfyUI 导出的 API 格式 JSON 工作流");
      return;
    }
    ui.comfyWorkflow.value = picked.path;
    showGenApiError("");
    await saveGenApiForm();
    showGenApiStatus(`已选择工作流：${picked.name}`);
  } catch (error) {
    showGenApiError(String(error));
  }
}

async function probeComfyui() {
  const form = readGenApiForm();
  await saveGenApiForm();
  showGenApiError("");
  showGenApiStatus("连接 ComfyUI…");
  ui.comfyTest.disabled = true;
  try {
    const text = await invoke("gen_comfy_probe", { config: form });
    showGenApiStatus(text);
  } catch (error) {
    showGenApiStatus("");
    showGenApiError(String(error));
  } finally {
    ui.comfyTest.disabled = false;
  }
}

/* ---------- 视频生成 API ----------
   视频没有本地兜底，配置好就能用。七种协议：OpenAI 兼容网关去 /models 拉模型，
   其余六家的模型清单在后端内置（各家都没有统一的列表接口）。 */
let videoApi = { protocol: "openai", baseUrl: "", apiKey: "", model: "" };
let videoDefaultDir = "";

const VIDEO_PROTOCOLS = new Set([
  "openai",
  "minimax",
  "dashscope",
  "veo",
  "ark",
  "kling",
  "custom",
]);

const VIDEO_URL_HINTS = {
  openai: "https://api.openai.com/v1",
  minimax: "https://api.minimax.cn",
  dashscope: "https://dashscope.aliyuncs.com",
  veo: "https://generativelanguage.googleapis.com",
  ark: "https://ark.cn-beijing.volces.com/api/v3",
  kling: "https://api-beijing.klingai.com",
  custom: "https://你的网关根地址",
};

/* 各家对首帧、时长、模型名的讲究不一样，写在提示行里省得用户试错 */
const VIDEO_PROTOCOL_HINTS = {
  openai: "填到 /v1 为止，走 /videos。首帧图用 multipart 传，能直接吃画布上的图。",
  minimax: "地址可留空（用国内站）。首帧图吃 Data URL；时长按 6 秒 / 10 秒两档取。",
  dashscope: "地址可留空（用官方）。万相和百炼托管的可灵都走这套；首帧只收公网 URL，画布里的本地图发不进去。",
  veo: "地址可留空（用官方）。模型名要带 -preview 后缀；时长只认 4 / 6 / 8 秒，首帧吃 base64。",
  ark: "填到 /api/v3 为止。比例和时长是接在提示词后面的 --ratio / --duration 写法，程序已经拼好。",
  kling: "地址可留空（用北京站）。模型名照控制台填；时长只有 5 秒和 10 秒两档，首帧走 base64。",
  custom: "接口地址填网关根地址（程序在后面拼 /videos），形状照 OpenAI videos。",
};

function showVideoError(message) {
  ui.videoError.textContent = message;
  ui.videoError.hidden = !message;
}

function showVideoStatus(message) {
  ui.videoStatus.textContent = message || "";
  ui.videoStatus.hidden = !message;
}

function paintVideoUrl() {
  const protocol = ui.videoProtocol.value;
  ui.videoUrl.placeholder = VIDEO_URL_HINTS[protocol] || "";
  ui.videoHint.textContent = VIDEO_PROTOCOL_HINTS[protocol] || "";
}

/* 和图片侧一样：模型框可编辑，清单只当候选 */
function fillVideoModels(names) {
  const current = videoApi.model || "";
  const list = [...new Set(names)];
  if (current && !list.includes(current)) list.unshift(current);
  videoModelPicker?.setItems(list);
  if (!ui.videoModel.value.trim()) {
    ui.videoModel.value = current || list[0] || "";
  }
  ui.videoModel.disabled = false;
}

function fillVideoForm() {
  ui.videoProtocol.value = VIDEO_PROTOCOLS.has(videoApi.protocol)
    ? videoApi.protocol
    : "openai";
  ui.videoUrl.value = videoApi.baseUrl || "";
  ui.videoKey.value = videoApi.apiKey || "";
  ui.videoParallel.value = String(videoApi.parallel || 2);
  paintVideoUrl();
  fillVideoModels([]);
}

async function refreshVideo() {
  videoApi = await invoke("gen_video_api_get").catch(() => videoApi);
  fillVideoForm();
  await reloadVideoModels(true);
}











function readVideoForm() {
  return {
    protocol: ui.videoProtocol.value,
    baseUrl: ui.videoUrl.value.trim(),
    apiKey: ui.videoKey.value,
    model: ui.videoModel.value,
    parallel: Math.min(10, Math.max(1, Math.round(Number(ui.videoParallel.value) || 2))),
  };
}

async function saveVideoForm() {
  const next = readVideoForm();
  if (
    next.protocol === videoApi.protocol &&
    next.baseUrl === videoApi.baseUrl &&
    next.apiKey === videoApi.apiKey &&
    next.model === videoApi.model &&
    next.parallel === videoApi.parallel
  ) {
    return;
  }
  showVideoError("");
  try {
    videoApi = await invoke("gen_video_api_set", { config: next });
  } catch (error) {
    showVideoError(String(error));
  }
}

async function reloadVideoModels(quiet = false) {
  const form = readVideoForm();
  /* 只有 OpenAI 兼容网关和自定义要去拉 /models；其余都是后端内置清单，
     不联网也不需要 Key */
  const needsNetwork = form.protocol === "openai" || form.protocol === "custom";
  if (needsNetwork && !(form.apiKey || "").trim() && !form.baseUrl) {
    fillVideoModels([]);
    showVideoStatus("");
    if (!quiet) showVideoError("先把接口地址或 API Key 填上");
    return;
  }
  showVideoError("");
  ui.videoReload.disabled = true;
  ui.videoModel.disabled = true;
  showVideoStatus("读取模型列表…");
  try {
    const names = await invoke("gen_video_models", { config: form });
    fillVideoModels(names);
    showVideoStatus(`读到 ${names.length} 个模型`);
    if (ui.videoModel.value && ui.videoModel.value !== videoApi.model) {
      await saveVideoForm();
    }
  } catch (error) {
    fillVideoModels([]);
    showVideoStatus("");
    if (quiet) showVideoStatus("模型列表还没读出来，点「读取模型列表」重试");
    else showVideoError(String(error));
  } finally {
    ui.videoReload.disabled = false;
    ui.videoModel.disabled = false;
  }
}
