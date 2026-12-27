/* canvas-items/dom-elements.js —— 从 canvas-items.js 拆出（导出名不变，入口统一 re-export）。 */

import { createChartCard } from "./chart-element.js";
import { createMissingCard } from "./dom-connectors.js";
import { createEbookCard, createFileCard } from "./dom-files.js";
import { createMediaCoverCard, createMusicPanel, hydrateVideoPoster } from "./dom-media.js";
import { createLineSvg, syncItemElement } from "./dom-sync.js";
import { SVG_NS } from "./util.js";
import { renderMarkdown } from "../markdown.js";

export function createItemElement(item, mediaSrc, options = {}) {
  const el = document.createElement("div");
  el.className = `canvas-item canvas-item-${item.type}`;
  el.dataset.id = item.id;

  if (item.type === "text") {
    const body = document.createElement("div");
    body.className = "canvas-text-body";
    body.textContent = item.text;
    el.append(body);
  } else if (item.type === "image") {
    if (mediaSrc) {
      const img = document.createElement("img");
      img.className = "canvas-image";
      /* 先不设 src：地址挂在 data-src 上，等这块进了视野才真正下载。
         上百张大图同时建元素就是卡顿的根源（见 refreshCulling 里的 syncLazyImage） */
      img.dataset.src = mediaSrc;
      img.draggable = false;
      img.alt = "";
      el.append(img);
    } else {
      el.append(createMissingCard(item, options.canvasDir));
    }
  } else if (item.type === "audio") {
    el.append(createMusicPanel(item, options));
  } else if (item.type === "playlist") {
    /* 歌单面板：果冻便签风，本身就是歌单的家。增删、排序都在面板里完成；
       播放键只把当前曲目交给播放器的「歌单模式」。 */
    const card = document.createElement("div");
    card.className = "canvas-playlist-card";
    const head = document.createElement("div");
    head.className = "canvas-playlist-head";
    const cover = document.createElement("span");
    cover.className = "canvas-playlist-cover";
    cover.setAttribute("aria-hidden", "true");
    const coverLetter = document.createElement("span");
    coverLetter.className = "canvas-playlist-cover-letter";
    const coverDisc = document.createElement("i");
    coverDisc.className = "canvas-playlist-cover-disc";
    cover.append(coverLetter, coverDisc);
    const meta = document.createElement("div");
    meta.className = "canvas-playlist-meta";
    const title = document.createElement("div");
    title.className = "canvas-playlist-title";
    title.setAttribute("aria-label", "歌单名称");
    const count = document.createElement("span");
    count.className = "canvas-playlist-count";
    meta.append(title, count);
    const actions = document.createElement("div");
    actions.className = "canvas-playlist-actions";
    const playAll = document.createElement("button");
    playAll.type = "button";
    playAll.className = "canvas-playlist-playall";
    playAll.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 2.7 13 8l-8.8 5.3z" fill="currentColor"/></svg><span>播放全部</span>';
    const add = document.createElement("button");
    add.type = "button";
    add.className = "canvas-playlist-add";
    add.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg><span>本地音频</span>';
    actions.append(playAll, add);
    head.append(cover, meta, actions);

    const body = document.createElement("div");
    body.className = "canvas-playlist-body";
    body.dataset.playlistDrop = "audio";
    const list = document.createElement("div");
    list.className = "canvas-playlist-list";
    list.setAttribute("role", "list");
    const windowLayer = document.createElement("div");
    windowLayer.className = "canvas-playlist-window";
    list.append(windowLayer);
    const empty = document.createElement("p");
    empty.className = "canvas-playlist-empty";
    empty.textContent = "还没有歌曲，点「本地音频」或把音乐面板拖到这里";
    body.append(list, empty);
    card.append(head, body);
    el.append(card);
  } else if (item.type === "video") {
    /* 视频和音乐面板一个路子：块上只摆信息，播放全交给独立窗口。
       不再有「摊在画布上」的播放器形态，双击和那颗播放角标都是弹窗口。 */
    if (!item.src || options.mediaMissing) {
      el.append(createMissingCard(item, options.canvasDir));
    } else {
      /* 封面和图片块走同一条懒加载通道：进视野才抽帧、才挂 src，
         离开两屏由裁剪撤掉 src 把解码位图还回去 */
      const card = createMediaCoverCard(item);
      el.append(card);
      hydrateVideoPoster(card, item, options.canvasId);
      /* 抽帧不自己挂观察器，交给裁剪调：和 __mountBody 同一套懒挂 */
      el.__mountCover = card.__paintPoster;
      const badge = card.querySelector(".canvas-media-cover-badge");
      if (badge) {
        badge.addEventListener("pointerdown", (event) => event.stopPropagation());
        badge.addEventListener("click", (event) => {
          event.stopPropagation();
          options.onVideoPlay?.(item);
        });
      }
    }
  } else if (item.type === "line" || item.type === "arrow") {
    el.append(createLineSvg(item));
  } else if (item.type === "chart") {
    el.append(createChartCard(item));
  } else if (item.type === "picture") {
    const card = document.createElement("div");
    card.className = "canvas-picture-card";
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "canvas-picture-svg");
    card.append(svg);
    el.append(card);
  } else if (item.type === "gen") {
    /* 三个独立生图面板（文生图 / 图生图 / 局部重绘）：图文全内嵌。
       头部是标题与状态，身体是「左提示词 + 右参考图/重绘底图」，底部是状态说明、比例与开始。
       成图会自动落到右侧成为普通图片面板，面板里不再摆取景窗和落图按钮。 */
    const sparkSvg =
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9.4 3.2c.5 2.9 1.6 4 4.5 4.5-2.9.5-4 1.6-4.5 4.5-.5-2.9-1.6-4-4.5-4.5 2.9-.5 4-1.6 4.5-4.5Z"/><path d="M15.1 11.6c.2 1.1.65 1.55 1.75 1.75-1.1.2-1.55.65-1.75 1.75-.2-1.1-.65-1.55-1.75-1.75 1.1-.2 1.55-.65 1.75-1.75Z" fill="currentColor" stroke="none"/></svg>';
    const card = document.createElement("div");
    card.className = "canvas-gen-card";
    /* 本地上传参考图/重绘底图：只收图片，i2i 可多选，inpaint 只取第一张 */
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.className = "canvas-gen-file";
    fileInput.accept = "image/*";
    fileInput.hidden = true;

    const head = document.createElement("div");
    head.className = "canvas-gen-head";
    const brand = document.createElement("div");
    brand.className = "canvas-gen-brand";
    const orb = document.createElement("span");
    orb.className = "canvas-gen-orb";
    orb.setAttribute("aria-hidden", "true");
    orb.innerHTML = sparkSvg;
    const brandText = document.createElement("div");
    brandText.className = "canvas-gen-brand-text";
    const titleRow = document.createElement("div");
    titleRow.className = "canvas-gen-title-row";
    const title = document.createElement("h3");
    title.className = "canvas-gen-title";
    const tag = document.createElement("span");
    tag.className = "canvas-gen-tag";
    titleRow.append(title, tag);
    brandText.append(titleRow);
    brand.append(orb, brandText);
    const live = document.createElement("span");
    live.className = "canvas-gen-live";
    const liveDot = document.createElement("i");
    liveDot.setAttribute("aria-hidden", "true");
    const liveText = document.createElement("span");
    liveText.className = "canvas-gen-live-text";
    live.append(liveDot, liveText);
    head.append(brand, live);

    const body = document.createElement("div");
    body.className = "canvas-gen-body";
    const promptCol = document.createElement("div");
    promptCol.className = "canvas-gen-prompt-col";
    const promptHead = document.createElement("div");
    promptHead.className = "canvas-gen-mini-head";
    const promptLabel = document.createElement("span");
    promptLabel.className = "canvas-gen-mini-title";
    promptLabel.textContent = "提示词";
    promptHead.append(promptLabel);
    const prompt = document.createElement("textarea");
    prompt.className = "canvas-gen-prompt";
    prompt.placeholder = "描述你想生成的画面…";
    prompt.rows = 3;
    prompt.spellcheck = false;
    promptCol.append(promptHead, prompt);

    const refCol = document.createElement("div");
    refCol.className = "canvas-gen-ref-col";
    refCol.hidden = true;
    const refHead = document.createElement("div");
    refHead.className = "canvas-gen-mini-head";
    const refTitle = document.createElement("span");
    refTitle.className = "canvas-gen-mini-title canvas-gen-ref-title";
    refTitle.textContent = "参考图";
    const refCount = document.createElement("span");
    refCount.className = "canvas-gen-mini-count canvas-gen-ref-count";
    refCount.textContent = "0 张";
    refHead.append(refTitle, refCount);
    const tray = document.createElement("div");
    tray.className = "canvas-gen-ref-tray";
    refCol.append(refHead, tray);
    body.append(promptCol, refCol);

    const foot = document.createElement("div");
    foot.className = "canvas-gen-foot";
    const note = document.createElement("div");
    note.className = "canvas-gen-note";
    const noteDot = document.createElement("i");
    noteDot.className = "canvas-gen-note-dot";
    noteDot.setAttribute("aria-hidden", "true");
    const noteText = document.createElement("span");
    noteText.className = "canvas-gen-note-text";
    const noteMore = document.createElement("span");
    noteMore.className = "canvas-gen-note-more";
    noteMore.textContent = "详情";
    note.append(noteDot, noteText, noteMore);
    const ratio = document.createElement("button");
    ratio.type = "button";
    ratio.className = "canvas-gen-ratio";
    ratio.textContent = "比例 1 : 1";
    ratio.title = "选择比例或自定义尺寸";
    const run = document.createElement("button");
    run.type = "button";
    run.className = "canvas-gen-run";
    run.textContent = "开始生成";
    foot.append(note, ratio, run);

    const maskCanvas = document.createElement("canvas");
    maskCanvas.className = "canvas-gen-mask";
    maskCanvas.hidden = true;
    card.append(fileInput, head, body, foot, maskCanvas);
    el.append(card);
  } else if (item.type === "genvideo") {
    /* 视频面板：上半截是播放器/等待区，下半截提示词 + 时长画幅 + 开始/落图。
       版式借用生图面板那套类，视觉上是一家人；产物不落在这块上：
       出片留在缓存里直接播，点「落图」才拷一份成视频块。 */
    const card = document.createElement("div");
    card.className = "canvas-gen-card canvas-genvideo-card";
    const stage = document.createElement("div");
    stage.className = "canvas-gen-stage canvas-genvideo-stage";
    const video = document.createElement("video");
    video.className = "canvas-genvideo-video";
    video.controls = true;
    video.playsInline = true;
    video.hidden = true;
    const hint = document.createElement("p");
    hint.className = "canvas-gen-hint canvas-genvideo-hint";
    /* 取景窗左上角档位胶囊 + 空态柔和占位播放键 */
    const chip = document.createElement("div");
    chip.className = "canvas-gen-chip canvas-genvideo-chip";
    const chipDot = document.createElement("i");
    const chipText = document.createElement("span");
    chip.append(chipDot, chipText);
    const placeholder = document.createElement("div");
    placeholder.className = "canvas-gen-placeholder";
    const play = document.createElement("div");
    play.className = "canvas-gen-play";
    play.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5 13 8l-9 5.5z" fill="currentColor"/></svg>';
    stage.append(placeholder, video, play, chip, hint);
    const bar = document.createElement("div");
    bar.className = "canvas-gen-bar canvas-genvideo-bar";
    const feed = document.createElement("p");
    feed.className = "canvas-gen-feed canvas-genvideo-feed";
    /* 标题行：文生视频 + 比例胶囊 */
    const titleRow = document.createElement("div");
    titleRow.className = "canvas-gen-controls canvas-genvideo-controls-title";
    const title = document.createElement("h3");
    title.className = "canvas-gen-title";
    title.textContent = "文生视频";
    const ratioPill = document.createElement("span");
    ratioPill.className = "canvas-gen-ratio";
    titleRow.append(title, ratioPill);
    const prompt = document.createElement("textarea");
    prompt.className = "canvas-gen-prompt canvas-genvideo-prompt";
    prompt.placeholder = "写下这段视频要什么：画面、动作、镜头";
    prompt.rows = 3;
    prompt.spellcheck = false;
    const controls = document.createElement("div");
    controls.className = "canvas-gen-controls canvas-genvideo-controls";
    const input = (fieldName, extra = "") => {
      const control = document.createElement("input");
      control.className = `canvas-gen-more-input canvas-genvideo-input${extra}`;
      control.dataset.videoField = fieldName;
      control.inputMode = "numeric";
      control.spellcheck = false;
      return control;
    };
    const preset = (kind, title) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "canvas-gen-more-size-preset canvas-genvideo-preset";
      button.dataset.videoPreset = kind;
      button.textContent = "常用";
      button.title = title;
      return button;
    };
    const secondsRow = document.createElement("div");
    secondsRow.className = "canvas-genvideo-row";
    const secondsLabel = document.createElement("span");
    secondsLabel.className = "canvas-genvideo-label";
    secondsLabel.textContent = "时长";
    /* 「秒」是输入框里的后缀：放外面会把这一行撑得比尺寸行短，两个常用按钮就对不齐 */
    const secondsWrap = document.createElement("div");
    secondsWrap.className = "canvas-genvideo-seconds";
    const seconds = input("seconds");
    const secondsUnit = document.createElement("span");
    secondsUnit.className = "canvas-genvideo-unit-inside";
    secondsUnit.textContent = "秒";
    secondsWrap.append(seconds, secondsUnit);
    secondsRow.append(secondsLabel, secondsWrap, preset("seconds", "挑一个常用时长，也可以直接改左边的数"));
    const sizeRow = document.createElement("div");
    sizeRow.className = "canvas-genvideo-row";
    const sizeLabel = document.createElement("span");
    sizeLabel.className = "canvas-genvideo-label";
    sizeLabel.textContent = "尺寸";
    const width = input("width");
    const times = document.createElement("span");
    times.className = "canvas-genvideo-unit";
    times.textContent = "×";
    const height = input("height");
    /* 宽 × 高打成一组，和时长输入框同占一份 flex，两行「常用」才能对齐 */
    const sizeWrap = document.createElement("div");
    sizeWrap.className = "canvas-genvideo-size";
    sizeWrap.append(width, times, height);
    sizeRow.append(sizeLabel, sizeWrap, preset("size", "挑一个常用尺寸（720p、1080p），也可以直接改像素"));
    controls.append(secondsRow, sizeRow);
    const actions = document.createElement("div");
    actions.className = "canvas-gen-actions canvas-genvideo-actions";
    const spacer = document.createElement("span");
    spacer.className = "canvas-gen-spacer";
    const run = document.createElement("button");
    run.type = "button";
    run.className = "canvas-gen-run canvas-genvideo-run";
    const place = document.createElement("button");
    place.type = "button";
    place.className = "canvas-gen-place canvas-genvideo-place";
    place.textContent = "落图";
    place.hidden = true;
    actions.append(spacer, run, place);
    /* 和生图面板一致：标题行在上，进料说明跟着标题走，在它下面 */
    bar.append(titleRow, feed, prompt, controls, actions);
    card.append(stage, bar);
    el.append(card);
  } else if (item.type === "file") {
    const card = createFileCard(item, options);
    /* 重的正文是懒挂的：把挂载/卸载钩子提到块元素上，裁剪那一层拿到的是 el，
       不提到这里 refreshCulling 就永远找不到它（卡片只是 el 的子节点） */
    if (card.__mountBody) {
      el.__mountBody = card.__mountBody;
      el.__unmountBody = card.__unmountBody;
      el.__isMounted = card.__isMounted;
    }
    el.append(card);
  } else if (item.type === "ebook") {
    const card = createEbookCard(item, options);
    /* 和文件块一样把懒挂载钩子提到块元素上：refreshCulling 手里是 el，
       卡片只是它的子节点，不提上来就永远找不到（摊开的书不会挂载） */
    if (card.__mountBody) {
      el.__mountBody = card.__mountBody;
      el.__unmountBody = card.__unmountBody;
      el.__isMounted = card.__isMounted;
    }
    el.append(card);
  } else if (item.type === "wxarticle") {
    /* 公众号文章是真实文件：直接复用文件封面卡（深蓝书封 + WXARTICLE 徽标 +
       文件名 + 真实大小）。正文不进画布，双击进专用全屏层读写。 */
    const card = createFileCard(item, options);
    if (card.__mountBody) {
      el.__mountBody = card.__mountBody;
      el.__unmountBody = card.__unmountBody;
      el.__isMounted = card.__isMounted;
    }
    el.append(card);
  } else if (item.type === "ttarticle") {
    /* 头条文章：同样是真实文件，复用文件封面卡（红色书封 + 头条徽标） */
    const card = createFileCard(item, options);
    if (card.__mountBody) {
      el.__mountBody = card.__mountBody;
      el.__unmountBody = card.__unmountBody;
      el.__isMounted = card.__isMounted;
    }
    el.append(card);
  } else if (item.type === "link") {
    const card = document.createElement("div");
    card.className = "canvas-link-card";
    const text = document.createElement("span");
    text.className = "canvas-link-text";
    text.textContent = "";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "canvas-link-edit";
    edit.title = "选中并编辑";
    edit.setAttribute("aria-label", "选中并编辑链接");
    edit.innerHTML =
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.8 3.7 3.5 3.5L7.6 15.9l-4.3.8.8-4.3 8.7-8.7Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="m11.3 5.2 3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    card.append(text, edit);
    el.append(card);
  } else if (item.type === "page") {
    const card = document.createElement("div");
    card.className = "canvas-page-card";
    const label = document.createElement("span");
    label.className = "canvas-page-label";
    card.append(label);
    el.append(card);
  }

  /* 卡片类块由 addItemElement 在挂到画布后再同步一次：那时 getComputedStyle
     才能量到真实边框/圆角。这里再调一遍纯属重复，音乐面板几千块时尤其贵。 */
  if (
    item.type !== "audio" &&
    item.type !== "playlist" &&
    item.type !== "video" &&
    item.type !== "file" &&
    item.type !== "ebook"
  ) {
    syncItemElement(el, item);
  }
  return el;
}

export function chevronSvg(d, className = "") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.6");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

/* 公众号文章封面卡：数据全在块上（title + blocks），不建懒加载正文。
   摘要取正文第一段纯文本，字数按正文纯文本算。双击交给全屏层打开。 */
export function createWxArticleCard(item) {
  const card = document.createElement("div");
  card.className = "canvas-wxarticle-card";

  const cover = document.createElement("div");
  cover.className = "canvas-wxarticle-cover";
  cover.textContent = item.cover || "✉️";

  const badge = document.createElement("span");
  badge.className = "canvas-wxarticle-badge";
  badge.textContent = "公众号文章";

  const main = document.createElement("div");
  main.className = "canvas-wxarticle-main";
  const title = document.createElement("div");
  title.className = "canvas-wxarticle-title";
  title.textContent = item.title || "未命名文章";
  const excerpt = document.createElement("div");
  excerpt.className = "canvas-wxarticle-excerpt";
  const blocks = Array.isArray(item.blocks) ? item.blocks : [];
  const plain = (html) => {
    const d = document.createElement("div");
    d.innerHTML = html || "";
    return d.textContent || d.innerText || "";
  };
  const firstText = blocks.map((b) => plain(b.html)).find((t) => t && t.trim());
  excerpt.textContent = firstText ? firstText.trim().slice(0, 60) : "空白文章 · 双击进入编辑";
  const chars = blocks.map((b) => plain(b.html).replace(/\s/g, "")).join("").length;
  const foot = document.createElement("div");
  foot.className = "canvas-wxarticle-foot";
  foot.textContent = `${chars} 字 · ${blocks.length} 段`;

  main.append(title, excerpt, foot);
  card.append(cover, badge, main);
  return card;
}

export const FILE_DOC_SVG = `
  <svg class="canvas-file-icon" viewBox="0 0 20 20" aria-hidden="true">
    <path d="M5.2 3.2h6l3.6 3.6v9.4h-9.6z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M11.2 3.2v3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
  </svg>`;

/* 文本预览一次最多渲染这么多字：后端读的是 512KB 开头，全塞进 DOM 会拖慢画布 */
export const PREVIEW_RENDER_CHARS = 20000;
export const TABLE_EXTS = new Set(["csv", "tsv"]);
export const TABLE_MAX_ROWS = 200;
export const TABLE_MAX_COLS = 24;

/* 附件卡片：文件已经拷进画布的 files/ 了，这里负责把名字/体积说清楚，
   文本类的再附一段只读预览。要打开文件走右键菜单的「在文件夹中显示」。 */
