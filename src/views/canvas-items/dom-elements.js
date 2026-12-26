/* canvas-items/dom-elements.js —— 从 canvas-items.js 拆出（导出名不变，入口统一 re-export）。 */

import { createChartCard } from "./chart-element.js";
import { createMissingCard } from "./dom-connectors.js";
import { createEbookCard, createFileCard } from "./dom-files.js";
import { createMediaCoverCard, createMusicPanel, hydrateVideoPoster } from "./dom-media.js";
import { createLineSvg, syncItemElement } from "./dom-sync.js";
import { SVG_NS } from "./util.js";
import { GEN_QUICK_SIZES } from "./constants.js";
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
    /* 果冻便签风生图面板：头部（标题+比例+连接态）→ 取景窗 → 尺寸胶囊 → 开始生成。
       生成完的图会自动落在右侧成为普通图片面板，所以这里不再放落图按钮。 */
    const sparkSvg =
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9.4 3.2c.5 2.9 1.6 4 4.5 4.5-2.9.5-4 1.6-4.5 4.5-.5-2.9-1.6-4-4.5-4.5 2.9-.5 4-1.6 4.5-4.5Z"/><path d="M15.1 11.6c.2 1.1.65 1.55 1.75 1.75-1.1.2-1.55.65-1.75 1.75-.2-1.1-.65-1.55-1.75-1.75 1.1-.2 1.55-.65 1.75-1.75Z" fill="currentColor" stroke="none"/></svg>';
    const card = document.createElement("div");
    card.className = "canvas-gen-card";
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
    const kicker = document.createElement("span");
    kicker.className = "canvas-gen-kicker";
    kicker.textContent = "AI 生图";
    const titleRow = document.createElement("div");
    titleRow.className = "canvas-gen-title-row";
    const title = document.createElement("h3");
    title.className = "canvas-gen-title";
    const ratioPill = document.createElement("span");
    ratioPill.className = "canvas-gen-ratio";
    titleRow.append(title, ratioPill);
    brandText.append(kicker, titleRow);
    brand.append(orb, brandText);
    const linked = document.createElement("span");
    linked.className = "canvas-gen-linked";
    linked.hidden = true;
    const linkedDot = document.createElement("i");
    linkedDot.setAttribute("aria-hidden", "true");
    const linkedText = document.createElement("span");
    linked.append(linkedDot, linkedText);
    /* 右上角状态区：提示词来源（文字面板）和接入的参考图数量分两枚胶囊上下排，
       长文字面板名不会把参考图状态挤没 */
    const refs = document.createElement("span");
    refs.className = "canvas-gen-refs";
    refs.hidden = true;
    const refsDot = document.createElement("i");
    refsDot.setAttribute("aria-hidden", "true");
    const refsText = document.createElement("span");
    refs.append(refsDot, refsText);
    const statuses = document.createElement("div");
    statuses.className = "canvas-gen-statuses";
    statuses.append(linked, refs);
    head.append(brand, statuses);

    const stage = document.createElement("div");
    stage.className = "canvas-gen-stage";
    const image = document.createElement("img");
    image.className = "canvas-gen-image";
    image.draggable = false;
    image.alt = "";
    const hint = document.createElement("p");
    hint.className = "canvas-gen-hint";
    /* 取景窗左上角的档位胶囊：带一颗状态点，随运行态变色（等/跑/成） */
    const chip = document.createElement("div");
    chip.className = "canvas-gen-chip";
    const chipDot = document.createElement("i");
    const chipText = document.createElement("span");
    chip.append(chipDot, chipText);
    /* 空态果冻球：不出图时躺着一颗柔光球，不抢画面 */
    const placeholder = document.createElement("div");
    placeholder.className = "canvas-gen-placeholder";
    const placeholderOrb = document.createElement("span");
    placeholderOrb.className = "canvas-gen-placeholder-orb";
    placeholderOrb.setAttribute("aria-hidden", "true");
    placeholderOrb.innerHTML = sparkSvg;
    placeholder.append(placeholderOrb);
    /* 生成完成态：结果已经作为普通图片面板落在右侧，这里只报一声完成，不再把图重复垫一遍 */
    const done = document.createElement("div");
    done.className = "canvas-gen-done";
    done.hidden = true;
    const doneOrb = document.createElement("span");
    doneOrb.className = "canvas-gen-done-orb";
    doneOrb.setAttribute("aria-hidden", "true");
    doneOrb.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.2 4.2L19 6.8"/></svg>';
    const doneLabel = document.createElement("span");
    doneLabel.className = "canvas-gen-done-label";
    doneLabel.textContent = "生成完成";
    done.append(doneOrb, doneLabel);
    const maskCanvas = document.createElement("canvas");
    maskCanvas.className = "canvas-gen-mask";
    maskCanvas.hidden = true;
    stage.append(placeholder, image, done, chip, maskCanvas, hint);

    const bar = document.createElement("div");
    bar.className = "canvas-gen-bar";
    const feed = document.createElement("p");
    feed.className = "canvas-gen-feed";
    feed.hidden = true;
    const promptWrap = document.createElement("div");
    promptWrap.className = "canvas-gen-prompt-wrap";
    const prompt = document.createElement("textarea");
    prompt.className = "canvas-gen-prompt";
    prompt.placeholder = "写下你想看的东西";
    prompt.rows = 2;
    prompt.spellcheck = false;
    promptWrap.append(prompt);
    /* 尺寸区：五颗常用比例胶囊 + 自定义宽高，一直摊在面板上 */
    const more = document.createElement("div");
    more.className = "canvas-gen-more";
    const sizeHead = document.createElement("div");
    sizeHead.className = "canvas-gen-size-head";
    const sizeLabel = document.createElement("span");
    sizeLabel.className = "canvas-gen-size-label";
    sizeLabel.textContent = "尺寸";
    const sizeTag = document.createElement("span");
    sizeTag.className = "canvas-gen-size-tag";
    sizeTag.textContent = "标准尺寸";
    sizeHead.append(sizeLabel, sizeTag);
    const chips = document.createElement("div");
    chips.className = "canvas-gen-size-chips";
    for (const preset of GEN_QUICK_SIZES) {
      const chipButton = document.createElement("button");
      chipButton.type = "button";
      chipButton.className = "canvas-gen-size-chip";
      chipButton.dataset.sizeW = String(preset.w);
      chipButton.dataset.sizeH = String(preset.h);
      chipButton.textContent = preset.label;
      chipButton.title = `${preset.label} · ${preset.w} × ${preset.h}`;
      chips.append(chipButton);
    }
    const width = document.createElement("input");
    width.className = "canvas-gen-more-input";
    width.dataset.genField = "imageW";
    width.inputMode = "numeric";
    width.spellcheck = false;
    width.title = "宽度（像素）";
    const times = document.createElement("span");
    times.textContent = "×";
    const height = document.createElement("input");
    height.className = "canvas-gen-more-input";
    height.dataset.genField = "imageH";
    height.inputMode = "numeric";
    height.spellcheck = false;
    height.title = "高度（像素）";
    const custom = document.createElement("div");
    custom.className = "canvas-gen-size-custom";
    custom.append(width, times, height);
    more.append(sizeHead, chips, custom);

    const actions = document.createElement("div");
    actions.className = "canvas-gen-actions";
    const run = document.createElement("button");
    run.type = "button";
    run.className = "canvas-gen-run";
    run.textContent = "开始生成";
    actions.append(run);
    bar.append(feed, promptWrap, more, actions);
    card.append(head, stage, bar);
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
