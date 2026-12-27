/* 从 canvas.js 拆出：tools-camera */

import { MAX_SCALE, MIN_SCALE, ZOOM_HOLD_DELAY, ZOOM_HOLD_INTERVAL, active, agentRevealBlock, assignTool, clamp, ctrlHeld, current, editingId, findItem, fileTypeMenuItems, insertFileFromPicker, insertGenPanel, insertPoint, insertVideoPanel, itemBounds, itemEls, materializeItem, openMenu, placeBlock, positionEdgeLabelEditor, scheduleCameraSave, scheduleItemsSave, scheduleMeasure, select, tool, toolboxMarkup, ui, updateSelection, wxArticleActive, ttArticleActive } from "../canvas.js";
import { refreshMinimap } from "../minimap.js";
import { CHART_DEFAULT_HEIGHT, CHART_DEFAULT_WIDTH, LINK_DEFAULT_HEIGHT, LINK_DEFAULT_WIDTH, PLAYLIST_DEFAULT_HEIGHT, PLAYLIST_DEFAULT_WIDTH, makeChart, makeLink, makePlaylist } from "../canvas-items.js";
import { isGradientColor } from "../canvas-color-presets.js";
import { clampCameraXToPage } from "./page-width-core.js";

/* ---------- 工具与相机 ---------- */

/* 画布格网点的显示开关：按画布各存一份（localStorage 按画布 id 分键），
   互不影响——隐藏 A 的网格不会连 B 的一起隐藏。没设过的画布默认显示。
   切画布时 switchTo() → applyCamera() 会重新读当前画布这份状态并应用到舞台。
   canvasId 省略时取当前画布，保持旧调用/外部 re-export 兼容。 */
const GRID_KEY_PREFIX = "workbench.canvas.grid.";
const GRID_KEY_LEGACY = "workbench.canvas.grid";
function gridKey(canvasId) { return GRID_KEY_PREFIX + (canvasId || ""); }
export function isGridVisible(canvasId) {
  const id = canvasId || current?.meta?.id || "";
  try {
    const v = localStorage.getItem(gridKey(id));
    if (v !== null) return v !== "off";
    /* 该画布没单独设过：沿用老版本那个全局开关，避免升级后突然全显示 */
    return localStorage.getItem(GRID_KEY_LEGACY) !== "off";
  } catch { return true; }
}
export function setGridVisible(on, canvasId) {
  const id = canvasId || current?.meta?.id || "";
  try { localStorage.setItem(gridKey(id), on ? "on" : "off"); } catch {}
  /* 只刷当前画布的舞台：在树上右键别的画布时只记下那份状态，切过去才生效 */
  if (id === (current?.meta?.id || "")) {
    const grid = document.querySelector("#canvas-grid");
    if (grid) grid.hidden = !on;
  }
}

/* 网格吸附开关：和网格点一样按画布各存一份，默认开启（网格隐藏时容器层会自动跳过吸附）。
   关掉后拖动/拉尺寸只保留面板之间的对齐吸附，不再咬 24px 点阵。 */
const GRID_SNAP_KEY_PREFIX = "workbench.canvas.gridsnap.";
function gridSnapKey(canvasId) { return GRID_SNAP_KEY_PREFIX + (canvasId || ""); }
export function isGridSnapEnabled(canvasId) {
  const id = canvasId || current?.meta?.id || "";
  try { return localStorage.getItem(gridSnapKey(id)) !== "off"; } catch { return true; }
}
export function setGridSnapEnabled(on, canvasId) {
  const id = canvasId || current?.meta?.id || "";
  try { localStorage.setItem(gridSnapKey(id), on ? "on" : "off"); } catch {}
}

/* 手里端着哪个工具，标题栏那颗「工具」按钮就换成哪个工具的图标；
   没端工具（选择态）时显示工具箱图标。图标与旧工具栏逐一对齐。 */
export const TOOL_ICONS = {
  rect: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.5" y="4.5" width="13" height="11" rx="1" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  ellipse: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.4" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  line: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 16 16 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  arrow:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 16 16 4M9.5 4H16v6.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  text: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.5" y="3.5" width="13" height="13" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M6.5 7h7M10 7v7" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>',
  picture:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1.4" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M5.2 13.4c1.6-3.4 3-1.2 4.3-3.1 1.2-1.8 2.5.9 4.2-1.6" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>',
  link:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="3.6" width="13.6" height="12.8" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M7.6 12.4 12.4 7.6M9 7.6h3.4V11" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chart:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 16.4V3.8M3.4 16.4h13" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/><rect x="6" y="10.4" width="2.6" height="4.2" rx="0.6" fill="currentColor"/><rect x="10.2" y="7.4" width="2.6" height="7.2" rx="0.6" fill="currentColor"/><rect x="14.4" y="4.6" width="2.6" height="10" rx="0.6" fill="currentColor"/></svg>',
};
export const TOOL_LABELS = {
  rect: "矩形",
  ellipse: "圆形",
  line: "直线",
  arrow: "箭头",
  text: "文字",
  picture: "画图",
};

/* 工具菜单下方那几行动作的行首图标；只有工具菜单用，不影响块右键菜单 */
const TOOL_ACTION_ICONS = {
  file: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.8h6.2l3.8 3.8v10.6H5z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M11.2 2.8v3.8H15" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  newfile: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.8h6.2l3.8 3.8v10.6H5z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M11.2 2.8v3.8H15M10 9v5M7.5 11.5h5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>',
  spark: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5 11.4 8l5.6 1.4-5.6 1.4L10 16.5 8.6 10.8 3 9.4 8.6 8z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/></svg>',
  video: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.8" y="5" width="10.4" height="10" rx="1.6" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="m13.2 9 4-2.4v6.8l-4-2.4z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
};

/* 工具下拉清单：标题栏工具按钮和画布空白处右键共用这一份。
   六种画图工具 + 一个跳转面板动作排在图标格里（标题栏里也是 15px 图标，这里放大到 17px）；
   画图工具都是一次性的，用完自动回选择，所以不列「选择」。
   插入文件和 AI 出图是动作，保持文字行。 */
export function toolMenuEntries() {
  const entry = (name) => ({
    label: TOOL_LABELS[name],
    icon: TOOL_ICONS[name],
    active: tool === name,
    onClick: () => setTool(name),
  });
  /* 跳转面板不是画笔，不参与 setTool 的「用完自动回选择」，点一下直接插一块 */
  const linkEntry = {
    label: "跳转面板",
    icon: TOOL_ICONS.link,
    onClick: () => {
      dropTool();
      insertLinkPanel();
    },
  };
  const chartEntry = {
    label: "图表",
    icon: TOOL_ICONS.chart,
    onClick: () => {
      dropTool();
      insertChart();
    },
  };
  return [
    { grid: [entry("rect"), entry("ellipse"), entry("line"), entry("arrow"), entry("text"), entry("picture"), linkEntry, chartEntry] },
    "-",
    {
      label: "插入文件…",
      icon: TOOL_ACTION_ICONS.file,
      onClick: () => {
        dropTool();
        insertFileFromPicker();
      },
    },
    {
      label: "新建文件",
      icon: TOOL_ACTION_ICONS.newfile,
      searchable: true,
      children: fileTypeMenuItems(),
    },
    {
      label: "AI 生图",
      icon: TOOL_ACTION_ICONS.spark,
      children: [
        { label: "文生图", onClick: () => armAndInsertGen("t2i") },
        { label: "图生图", onClick: () => armAndInsertGen("i2i") },
        { label: "局部重绘", onClick: () => armAndInsertGen("inpaint") },
      ],
    },
    {
      label: "AI 视频",
      icon: TOOL_ACTION_ICONS.video,
      onClick: () => {
        dropTool();
        insertVideoPanel();
      },
    },
    {
      label: "歌单面板",
      icon: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.2 14.5V5.2l7-1.4v9.1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.1" cy="14.7" r="2.1" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="13.1" cy="13.1" r="2.1" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
      onClick: () => {
        dropTool();
        insertPlaylistPanel();
      },
    },
  ];
}

export function insertPlaylistPanel() {
  if (!current) return;
  const at = insertPoint(PLAYLIST_DEFAULT_WIDTH, PLAYLIST_DEFAULT_HEIGHT);
  placeBlock(makePlaylist(at.x, at.y));
}

export function insertLinkPanel() {
  if (!current) return;
  const at = insertPoint(LINK_DEFAULT_WIDTH, LINK_DEFAULT_HEIGHT);
  placeBlock(makeLink(at.x, at.y));
}

/* 图表块：先进画布放一块带示例的流程图，想改内容双击它写 Mermaid */
export function insertChart() {
  if (!current) return;
  const at = insertPoint(CHART_DEFAULT_WIDTH, CHART_DEFAULT_HEIGHT);
  placeBlock(makeChart(at.x, at.y));
}

export function armAndInsertGen(mode) {
  dropTool();
  insertGenPanel(mode);
}

export function openToolMenu() {
  if (!current) return;
  const rect = ui.toolMenu.getBoundingClientRect();
  openMenu(rect.left, rect.bottom + 8, toolMenuEntries(), { kind: "tools" });
}

export function setTool(name, keepSelection = false) {
  assignTool(name);
  const armed = name !== "select";
  ui.toolMenu?.classList.toggle("is-active", armed);
  ui.toolMenu?.setAttribute("aria-pressed", String(armed));
  if (ui.toolIcon) ui.toolIcon.innerHTML = (armed && TOOL_ICONS[name]) || toolboxMarkup;
  ui.stage.dataset.tool = name;
  if (name !== "select" && !keepSelection) select(null);
  setMarqueeCursor();
}

/* Ctrl 按住 = 框选：光标换成十字，拖出矩形松手把相交的块加进选择。
   输入框里的 Ctrl（选字/复制）不归它管，按下走原有输入逻辑。 */
export let marqueeEl = null;

export function setMarqueeCursor() {
  if (!ui?.stage) return;
  ui.stage.classList.toggle("is-marquee-ready", ctrlHeld && tool === "select");
}

/* 框选拖到窗口边缘时自动平移视野：拖出去的框才能罩到视野外的块。
   起点存世界坐标，相机一动框就跟着视野重新算（屏幕层只是显示）。 */
const MARQUEE_EDGE = 52;
const MARQUEE_MAX_SPEED = 22;
let marqueeFrame = 0;
let marqueeState = null;

function stopMarqueePan() {
  if (marqueeFrame) cancelAnimationFrame(marqueeFrame);
  marqueeFrame = 0;
  marqueeState = null;
}

function marqueeAutoPan(dragState) {
  const stage = ui.stage;
  const r = stage.getBoundingClientRect();
  const at = dragState.last;
  let vx = 0;
  let vy = 0;
  if (at.x < r.left + MARQUEE_EDGE) vx = MARQUEE_MAX_SPEED * Math.min(1, (r.left + MARQUEE_EDGE - at.x) / MARQUEE_EDGE);
  else if (at.x > r.right - MARQUEE_EDGE) vx = -MARQUEE_MAX_SPEED * Math.min(1, (at.x - (r.right - MARQUEE_EDGE)) / MARQUEE_EDGE);
  if (at.y < r.top + MARQUEE_EDGE) vy = MARQUEE_MAX_SPEED * Math.min(1, (r.top + MARQUEE_EDGE - at.y) / MARQUEE_EDGE);
  else if (at.y > r.bottom - MARQUEE_EDGE) vy = -MARQUEE_MAX_SPEED * Math.min(1, (at.y - (r.bottom - MARQUEE_EDGE)) / MARQUEE_EDGE);
  if (vx || vy) {
    current.camera.x += vx;
    current.camera.y += vy;
    applyCamera();
    scheduleCulling();
    scheduleCameraSave();
    updateMarquee(dragState, at.x, at.y);
  }
  marqueeFrame = requestAnimationFrame(() => marqueeAutoPan(dragState));
}

export function beginMarquee(event, clickId) {
  const box = document.createElement("div");
  box.className = "canvas-marquee";
  box.hidden = true;
  document.body.append(box);
  marqueeEl = box;
  const world = clientToWorld(event.clientX, event.clientY);
  const state = {
    kind: "marquee",
    startClient: { x: event.clientX, y: event.clientY },
    startWorld: { x: world.x, y: world.y },
    last: { x: event.clientX, y: event.clientY },
    clickId,
    moved: false,
  };
  stopMarqueePan();
  marqueeState = state;
  marqueeFrame = requestAnimationFrame(() => marqueeAutoPan(state));
  return state;
}

export function updateMarquee(dragState, clientX, clientY) {
  if (!marqueeEl) return;
  dragState.last = { x: clientX, y: clientY };
  /* 起点按世界坐标换算成当前屏幕位置：视野被自动平移后框会跟着一起走。
     worldToStage 给的是「舞台内坐标」，而框是 position:fixed 挂在 body 上、按视口定位，
     所以要把舞台相对视口的那点偏移补回去（左边有面板树时这一下差出去两百多像素） */
  const stageRect = ui.stage.getBoundingClientRect();
  const anchor = worldToStage(dragState.startWorld.x, dragState.startWorld.y);
  const startX = anchor.x + stageRect.left;
  const startY = anchor.y + stageRect.top;
  const left = Math.min(startX, clientX);
  const top = Math.min(startY, clientY);
  const width = Math.abs(clientX - startX);
  const height = Math.abs(clientY - startY);
  marqueeEl.hidden = false;
  marqueeEl.style.left = `${left}px`;
  marqueeEl.style.top = `${top}px`;
  marqueeEl.style.width = `${width}px`;
  marqueeEl.style.height = `${height}px`;
  const endWorld = clientToWorld(clientX, clientY);
  dragState.rect = {
    x1: Math.min(dragState.startWorld.x, endWorld.x),
    y1: Math.min(dragState.startWorld.y, endWorld.y),
    x2: Math.max(dragState.startWorld.x, endWorld.x),
    y2: Math.max(dragState.startWorld.y, endWorld.y),
  };
}

export function finishMarquee(dragState) {
  stopMarqueePan();
  marqueeEl?.remove();
  marqueeEl = null;
  if (!dragState.moved) {
    /* 没拖动就是一次 Ctrl+点击：点到块加选，点空白清空 */
    if (dragState.clickId && findItem(dragState.clickId)) select(dragState.clickId, true);
    else select(null);
    return;
  }
  const rect = dragState.rect;
  if (!rect || !current) return;
  const hits = [];
  for (const item of current.items) {
    if (item.type === "connector") continue;
    const el = itemEls.get(item.id);
    if (!el) continue;
    const box = itemBounds(item, el);
    if (box.x > rect.x2 || box.x + box.w < rect.x1 || box.y > rect.y2 || box.y + box.h < rect.y1) {
      continue;
    }
    hits.push(item.id);
  }
  for (const id of hits) select(id, true);
}

/* 画图工具是一次性的：这一按（或这一次操作）没能真的起画，就把选中态交回第一个按钮，
   别让蓝点卡在「文字」上。保留当前选中的块，退工具不该顺手把人选的清空。 */
export function dropTool() {
  if (tool !== "select") setTool("select", true);
}

export function applyCamera() {
  if (!current) return;
  const camera = current.camera;
  /* 固定宽度横移约束：视口不得跑出页面左右各 50px。所有改相机的入口（拖画布、
     缩放、鸟瞰窗、agent 动画）都走这里，集中一处收口。y 无限，不碰。 */
  clampCameraXToPage(camera, ui.stage?.clientWidth || 0, current.pageWidth);
  ui.world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  /* 选中框、端口、缩放手柄都画在块的坐标系里，乘上这个倒数才在屏幕上保持固定粗细和大小。
     只挂在 world 上：连线端点手柄在 world 外面的屏幕坐标层，本来就不该跟着缩放。 */
  ui.world.style.setProperty("--canvas-inv", String(1 / camera.scale));
  /* 连线层单独一层，靠同一套相机变换跟 world 对齐 */
  ui.edgeTransform.setAttribute(
    "transform",
    `translate(${camera.x} ${camera.y}) scale(${camera.scale})`,
  );
  /* 固定宽度的白页/灰底跟着相机一起走：横向两个色标就是页面左右边界的屏幕 x */
  const shade = document.querySelector("#canvas-page-shade");
  if (shade) {
    shade.hidden = !(current.pageWidth > 0);
  }
  if (shade && !shade.hidden) {
    const stageW = ui.stage?.clientWidth || 0;
    const left = Math.max(0, Math.min(stageW, camera.x));
    const right = Math.max(0, Math.min(stageW, camera.x + current.pageWidth * camera.scale));
    /* 页内底色现在是纯色或 linear-gradient 串（画布颜色色盘支持渐变）。
       页内渐变必须用一张独立的 background 图层铺在 [left,right] 这段里：
       顶层是页内（纯色 / 渐变都行），底层是两片页外色，叠起来等价于原来那条三段渐变。
       渐变串不能塞进别的 linear-gradient 当色标，否则整条 CSS 值会被判非法、背景全丢。 */
    const inside = current?.background || "var(--page-inside)";
    /* background-image 只吃 <image>：渐变串直接用，纯色要包成 gradient 才合法。
       判定用宽松的 isGradientColor（含 `0% / 100%` 色标写法的历史渐变也认），
       不能拿只认规范格式的 parseGradient：那样会把渐变串当纯色再包进一层，
       整条 background-image 变非法（none），页内背景直接消失。 */
    const insideLayer = isGradientColor(inside)
      ? inside
      : `linear-gradient(${inside}, ${inside})`;
    shade.style.backgroundImage =
      `linear-gradient(var(--page-outside), var(--page-outside)),` +
      ` ${insideLayer},` +
      ` linear-gradient(var(--page-outside), var(--page-outside))`;
    shade.style.backgroundSize =
      `${left}px 100%, ${Math.max(0, right - left)}px 100%, ${Math.max(0, stageW - right)}px 100%`;
    shade.style.backgroundPosition = `0 0, ${left}px 0, ${right}px 0`;
    shade.style.backgroundRepeat = "no-repeat, no-repeat, no-repeat";
  }
  /* 格网点跟着相机走：点距随缩放变，相位用取模保持小数值，
     世界坐标再大也不会让 background-position Precision 掉链子。
     点阵分主次：每 24px 一颗次点、每 4 颗（96px）一颗主点，主点另给一份对 96px 取模的相位，
     两级都对在世界的整数倍上（网格吸附的也是这组 24px / 96px 线）。 */
  if (ui.stage) {
    const cell = Math.max(10, Math.min(96, 24 * camera.scale));
    const major = cell * 4;
    const wrap = (v, mod) => ((v % mod) + mod) % mod;
    ui.stage.style.setProperty("--grid-cell", `${cell}px`);
    ui.stage.style.setProperty("--grid-x", `${wrap(camera.x, cell)}px`);
    ui.stage.style.setProperty("--grid-y", `${wrap(camera.y, cell)}px`);
    ui.stage.style.setProperty("--grid-x-major", `${wrap(camera.x, major)}px`);
    ui.stage.style.setProperty("--grid-y-major", `${wrap(camera.y, major)}px`);
  }
  const grid = document.querySelector("#canvas-grid");
  if (grid) {
    grid.hidden = !isGridVisible();
    /* 固定宽度画布：页外点阵淡一档，页内保持清晰；无限画布整屏一个亮度 */
    if (current.pageWidth > 0) {
      const stageW = ui.stage?.clientWidth || 0;
      const left = Math.max(0, Math.min(stageW, camera.x));
      const right = Math.max(0, Math.min(stageW, camera.x + current.pageWidth * camera.scale));
      const mask =
        `linear-gradient(to right, rgba(0,0,0,.28) 0 ${left}px,` +
        ` #000 ${left}px ${right}px,` +
        ` rgba(0,0,0,.28) ${right}px ${stageW}px)`;
      grid.style.maskImage = mask;
      grid.style.webkitMaskImage = mask;
    } else {
      grid.style.maskImage = "";
      grid.style.webkitMaskImage = "";
    }
  }
  syncZoomLabel();
  updateSelection();
  positionEdgeLabelEditor();
  scheduleCulling();
  /* 鸟瞰窗跟着相机走：以前只有拖块结束、改画布宽度才重画，平移/缩放/agent 改块之后
     它还停在上一帧的内容上（看着就像「鸟瞰图没显示全」）。这里每帧只排队一次，
     几百个块的矩形重画一帧也就一毫秒量级。 */
  refreshMinimap();
}

/* 视口裁剪：只渲染视野附近的面板。上千块的参考画布如果全部挂在 DOM 里，
   拖动和缩放每一帧都要把整棵树重新画一遍，卡得没法操作。
   生图面板自带运行时（任务在跑时画布外也在推进），显示/隐藏会把上下文弄坏，不碰。
   音乐和视频面板都只负责投递：播放器在各自的独立窗口里，块上只有信息和封面，
   所以可以放心裁。封面图走 data-src 懒加载，离开两屏撤掉 src 把解码位图还回去。 */
export const CULL_MARGIN_PX = 480;
export const CULL_TYPES = new Set(["text", "image", "audio", "playlist", "video", "rect", "ellipse", "line", "arrow", "picture", "page", "file", "link", "ebook", "gen"]);

/* 建块之前就算一次视口：视口外的块先摆轻量占位，不等几千张完整面板建好再藏。
   getBoundingClientRect 一次算完，别按块读布局。 */
export function cullBuildBounds() {
  if (!current || !ui?.stage) return null;
  const rect = ui.stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const { x, y, scale } = current.camera;
  const pad = CULL_MARGIN_PX / scale;
  return {
    left: -x / scale - pad,
    top: -y / scale - pad,
    right: (rect.width - x) / scale + pad,
    bottom: (rect.height - y) / scale + pad,
  };
}

export function cullBoxOf(item) {
  if (item.type === "line" || item.type === "arrow") {
    const x2 = Number.isFinite(item.x2) ? item.x2 : item.x;
    const y2 = Number.isFinite(item.y2) ? item.y2 : item.y;
    return {
      x: Math.min(item.x, x2),
      y: Math.min(item.y, y2),
      w: Math.abs(x2 - item.x),
      h: Math.abs(y2 - item.y),
    };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h || 24 };
}

export function shouldDeferBuild(item, bounds) {
  if (!bounds || !CULL_TYPES.has(item.type)) return false;
  if (item.id === editingId) return false;
  const b = cullBoxOf(item);
  return !(b.x + b.w >= bounds.left && b.x <= bounds.right && b.y + b.h >= bounds.top && b.y <= bounds.bottom);
}
export let cullingSuspended = 0;
export let cullFrame = 0;

/* 图片懒加载：块里该显示的图先只挂 data-src，进了视野才真的下载；
   离开两屏以外再撤掉 src，把解码后的位图内存还回去。
   一块可能有不止一张图（画面块就可能有多张），所以按集合处理。
   `ready` 记在元素上，只在状态切换时才去查 DOM，不是每帧都 quer。 */
function syncLazyImages(el, inside, far) {
  if (inside) {
    if (el.__imgReady) return;
    const list = el.querySelectorAll("img[data-src]");
    if (!list.length) return;
    el.__imgReady = true;
    for (const img of list) {
      if (!img.hasAttribute("src")) img.setAttribute("src", img.dataset.src);
    }
    return;
  }
  if (!far || !el.__imgReady) return;
  el.__imgReady = false;
  /* 只撤 src，保留 data-src：回到视野还能原样再加载 */
  for (const img of el.querySelectorAll("img[data-src]")) {
    if (img.hasAttribute("src")) img.removeAttribute("src");
  }
}

export function scheduleCulling() {
  if (cullingSuspended || cullFrame) return;
  cullFrame = requestAnimationFrame(() => {
    cullFrame = 0;
    refreshCulling();
  });
}

export function refreshCulling() {
  if (!current || !ui?.world || cullingSuspended) return;
  const rect = ui.stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const { x, y, scale } = current.camera;
  const pad = CULL_MARGIN_PX / scale;
  const left = -x / scale - pad;
  const top = -y / scale - pad;
  const right = (rect.width - x) / scale + pad;
  const bottom = (rect.height - y) / scale + pad;
  /* 正文卸载的门槛：离开视野两屏以外才丢，小范围来回平移不会反复重建 */
  const farX = (rect.width / scale) * 2;
  const farY = (rect.height / scale) * 2;
  const staleLeft = left - farX;
  const staleRight = right + farX;
  const staleTop = top - farY;
  const staleBottom = bottom + farY;
  /* 正在编辑的块不能被藏掉，不然输入焦点和光标会一起没 */
  const keep = editingId || "";
  const revealed = [];
  for (const item of current.items) {
    if (!CULL_TYPES.has(item.type)) continue;
    const el = itemEls.get(item.id);
    if (!el) continue;
    let bx = item.x;
    let by = item.y;
    let bw = item.w;
    let bh = item.h || 24;
    if (item.type === "line" || item.type === "arrow") {
      const x2 = Number.isFinite(item.x2) ? item.x2 : item.x;
      const y2 = Number.isFinite(item.y2) ? item.y2 : item.y;
      bx = Math.min(item.x, x2);
      by = Math.min(item.y, y2);
      bw = Math.abs(x2 - item.x);
      bh = Math.abs(y2 - item.y);
    }
    const inside =
      item.id === keep ||
      (bx + bw >= left && bx <= right && by + bh >= top && by <= bottom);
    /* 开画布时视野外的块只是空壳；进视野这一帧才补成完整面板 */
    if (inside && el.__placeholder) {
      materializeItem(item.id);
      continue;
    }
    /* 重的文件正文是懒挂的：进视野这一帧才把 PDF/Office 解析出来（见 dom-files 的
       mountWhenVisible）。没进过视野的卡片一辈子不解析，几百份文档也不吃内存。
       视频封面同理：进视野才抽帧（ffmpeg 进程按需起）。 */
    if (inside) {
      el.__mountBody?.();
      el.__mountCover?.();
    } else if (el.__isMounted?.() && item.id !== keep) {
      /* 出去两屏以外就把正文丢掉：一页 PDF 位图好几 MB，看过的卡攒起来才是大头 */
      if (bx + bw < staleLeft || bx > staleRight || by + bh < staleTop || by > staleBottom) {
        el.__unmountBody?.();
      }
    }
    const wasCulled = el.classList.contains("is-culled");
    el.classList.toggle("is-culled", !inside);
    /* 图片：进视野才下载，彻底离开两屏才释放解码内存 */
    const farAway =
      bx + bw < staleLeft || bx > staleRight || by + bh < staleTop || by > staleBottom;
    syncLazyImages(el, inside, farAway);
    /* 刚从裁剪里回来：ebook 这类靠尺寸自适应的块要重新量一次 */
    if (wasCulled && inside) el.__onShown?.();
    if (wasCulled && inside && item.type === "text") revealed.push(item);
  }
  /* 藏起来时量不到字高，回到视野里再补一次，后面的吸附/连线用的是最新高度。
     统一走测量队列：连着回来好几块时只算一次布局。 */
  for (const item of revealed) scheduleMeasure(item.id);
}

export async function withAllVisible(fn) {
  cullingSuspended += 1;
  /* 导出/截图要完整画面：视口外只是空壳的块先补成真面板，再走原来的挂载流程 */
  for (const id of [...itemEls.keys()]) {
    if (itemEls.get(id)?.__placeholder) materializeItem(id);
  }
  const hidden = ui?.world ? [...ui.world.querySelectorAll(".canvas-item.is-culled")] : [];
  /* 导出/截图要的是完整画面：懒挂的文件正文先全部建起来，别把骨架拍进去 */
  if (ui?.world) {
    for (const el of ui.world.querySelectorAll(".canvas-item")) {
      el.__mountBody?.();
      el.__mountCover?.();
    }
    /* 封面和图片可能已经被撤了 src（离开两屏时释放解码位图），先挂回来再拍 */
    for (const img of ui.world.querySelectorAll("img[data-src]")) {
      if (!img.getAttribute("src")) img.setAttribute("src", img.dataset.src);
    }
  }
  for (const el of hidden) el.classList.remove("is-culled");
  try {
    return await fn();
  } finally {
    cullingSuspended -= 1;
    if (!cullingSuspended) scheduleCulling();
  }
}

window.addEventListener("resize", scheduleCulling);

export function zoomLabel() {
  return `${Math.round((current?.camera.scale ?? 1) * 100)}%`;
}

export function selectZoomDigits() {
  if (document.activeElement !== ui.zoomValue) return;
  const value = ui.zoomValue.value;
  const end = value.endsWith("%") ? value.length - 1 : value.length;
  ui.zoomValue.setSelectionRange(0, end);
}

/* 正在输入时不要把手打的字盖掉 */
export function syncZoomLabel() {
  if (ui && document.activeElement === ui.zoomValue) return;
  if (ui) ui.zoomValue.value = zoomLabel();
}

export function applyZoomInput() {
  const raw = parseFloat(String(ui.zoomValue.value).replace(/[^0-9.]/g, ""));
  if ((wxArticleActive() || ttArticleActive())) {
    ui.zoomValue.value = zoomLabel();
    return;
  }
  if (!current || !Number.isFinite(raw)) {
    ui.zoomValue.value = zoomLabel();
    return;
  }
  zoomAt(ui.stage.clientWidth / 2, ui.stage.clientHeight / 2, raw / 100);
  ui.zoomValue.value = zoomLabel();
}

export function zoomAt(screenX, screenY, nextScale) {
  if (!current || (wxArticleActive() || ttArticleActive())) return;
  const camera = current.camera;
  const scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
  const worldX = (screenX - camera.x) / camera.scale;
  const worldY = (screenY - camera.y) / camera.scale;
  camera.scale = scale;
  camera.x = screenX - worldX * scale;
  camera.y = screenY - worldY * scale;
  applyCamera();
  scheduleCameraSave();
}

export function zoomBy(delta) {
  if (!current || (wxArticleActive() || ttArticleActive())) return;
  zoomAt(ui.stage.clientWidth / 2, ui.stage.clientHeight / 2, current.camera.scale + delta);
}

/* 缩放键长按连发：按下先走一步，按住不放就按节拍继续走，松开/移出/失焦都停 */
export function bindZoomHold(button, delta) {
  let delayTimer = 0;
  let repeatTimer = 0;

  const stop = () => {
    if (delayTimer) {
      clearTimeout(delayTimer);
      delayTimer = 0;
    }
    if (repeatTimer) {
      clearInterval(repeatTimer);
      repeatTimer = 0;
    }
  };

  button.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || (wxArticleActive() || ttArticleActive())) return;
    stop();
    zoomBy(delta);
    delayTimer = setTimeout(() => {
      delayTimer = 0;
      repeatTimer = setInterval(() => zoomBy(delta), ZOOM_HOLD_INTERVAL);
    }, ZOOM_HOLD_DELAY);
  });
  button.addEventListener("pointerup", stop);
  button.addEventListener("pointerleave", stop);
  button.addEventListener("pointercancel", stop);
  window.addEventListener("pointerup", stop);
  window.addEventListener("blur", stop);
  /* 鼠标点下的那一步已经在 pointerdown 里走了；键盘回车/空格没有 pointerdown，照旧走 click */
  button.addEventListener("click", (e) => {
    if (e.detail === 0 && !(wxArticleActive() || ttArticleActive())) zoomBy(delta);
  });
}

export function resetZoom() {
  if (!current || (wxArticleActive() || ttArticleActive())) return;
  zoomAt(ui.stage.clientWidth / 2, ui.stage.clientHeight / 2, 1);
}

/* 从落点往上找有没有真的带滚动条的容器（文件正文、编辑框、代码块等） */
export function hasScrollableAncestor(node, vertical) {
  for (let el = node; el && el !== ui.stage; el = el.parentElement) {
    const overflow = vertical ? getComputedStyle(el).overflowY : getComputedStyle(el).overflowX;
    if (overflow !== "auto" && overflow !== "scroll") continue;
    const room = vertical
      ? el.scrollHeight - el.clientHeight
      : el.scrollWidth - el.clientWidth;
    if (room > 1) return true;
  }
  return false;
}

export function clientToWorld(clientX, clientY) {
  const rect = ui.stage.getBoundingClientRect();
  const camera = current.camera;
  return {
    x: (clientX - rect.left - camera.x) / camera.scale,
    y: (clientY - rect.top - camera.y) / camera.scale,
  };
}

export function worldToStage(x, y) {
  const camera = current.camera;
  return { x: camera.x + x * camera.scale, y: camera.y + y * camera.scale };
}
