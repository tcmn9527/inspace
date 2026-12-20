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
  } else if (item.type === "note") {
    const card = document.createElement("div");
    card.className = "canvas-note-card";
    const body = document.createElement("div");
    body.className = "md-body canvas-note-body";
    /* 正文比卡片高时这块能滚：滚到哪儿记在块自己身上 */
    body.dataset.scrollKey = "note";
    body.innerHTML = renderMarkdown(item.source);
    card.append(body);
    el.append(card);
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
    /* 上面是取景窗、下面是提示词和一颗开始。出图要几十秒，这一上半截就是给「等」留的。 */
    const card = document.createElement("div");
    card.className = "canvas-gen-card";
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
    /* 局部重绘的「涂抹 / 清除」挪到取景窗右上角，和模式胶囊同一排；底部按钮行留给真正的操作 */
    const brush = document.createElement("button");
    brush.type = "button";
    brush.className = "canvas-gen-brush";
    brush.textContent = "涂抹";
    brush.title = "开启后在预览上涂要重绘的地方；再点一下就能拖动面板";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "canvas-gen-clear";
    clear.textContent = "清除";
    clear.title = "把涂过的遮罩清空，重新涂";
    const stageTools = document.createElement("div");
    stageTools.className = "canvas-gen-stage-tools";
    stageTools.append(brush, clear);
    /* 鼠标停在「涂抹」上时从按钮下方展开的粗细滑条；按块记在 item.maskBrush */
    const brushPop = document.createElement("div");
    brushPop.className = "canvas-gen-brush-pop";
    brushPop.hidden = true;
    const brushPopHead = document.createElement("div");
    brushPopHead.className = "canvas-gen-brush-pop-head";
    const brushPopLabel = document.createElement("span");
    brushPopLabel.textContent = "画笔粗细";
    const brushPopValue = document.createElement("b");
    brushPopValue.className = "canvas-gen-brush-pop-value";
    brushPopValue.textContent = "23px";
    brushPopHead.append(brushPopLabel, brushPopValue);
    const brushRange = document.createElement("div");
    brushRange.className = "canvas-gen-brush-range";
    brushRange.setAttribute("role", "slider");
    brushRange.tabIndex = 0;
    const brushThumb = document.createElement("i");
    brushRange.append(brushThumb);
    brushPop.append(brushPopHead, brushRange);
    /* 空态的柔和占位：一圈渐变的取景框，出图后自动让位给真图 */
    const placeholder = document.createElement("div");
    placeholder.className = "canvas-gen-placeholder";
    /* 局部重绘的遮罩层：白色笔迹是「这里要重画」，叠在底图上 */
    const maskCanvas = document.createElement("canvas");
    maskCanvas.className = "canvas-gen-mask";
    maskCanvas.hidden = true;
    stage.append(placeholder, image, chip, stageTools, brushPop, maskCanvas, hint);
    const bar = document.createElement("div");
    bar.className = "canvas-gen-bar";
    /* 标题行：「文生图」大标题 + 比例胶囊。档位细项已由取景窗的胶囊显示，不再重复一行 */
    const controls = document.createElement("div");
    controls.className = "canvas-gen-controls";
    const title = document.createElement("h3");
    title.className = "canvas-gen-title";
    const ratioPill = document.createElement("span");
    ratioPill.className = "canvas-gen-ratio";
    controls.append(title, ratioPill);
    /* 这一行只报「这张会怎么出」：接了几张输入图、走的哪一档。没接图就不占地方 */
    const feed = document.createElement("p");
    feed.className = "canvas-gen-feed";
    feed.hidden = true;
    const promptWrap = document.createElement("div");
    promptWrap.className = "canvas-gen-prompt-wrap";
    const prompt = document.createElement("textarea");
    prompt.className = "canvas-gen-prompt";
    prompt.placeholder = "写下你想看的东西";
    prompt.rows = 3;
    prompt.spellcheck = false;
    promptWrap.append(prompt);
    const more = document.createElement("div");
    more.className = "canvas-gen-more";
    more.hidden = true;
    {
      const row = (labelText, control, wide = false) => {
        const label = document.createElement("label");
        label.className = wide ? "canvas-gen-more-row is-wide" : "canvas-gen-more-row";
        const name = document.createElement("span");
        name.textContent = labelText;
        label.append(name, control);
        more.append(label);
      };
      const field = (tag, name, attrs = {}) => {
        const control = document.createElement(tag);
        control.className = "canvas-gen-more-input";
        control.dataset.genField = name;
        Object.assign(control, attrs);
        return control;
      };
      /* 这一版只走 API：步数 / CFG / 种子 / 负向 / 改动幅度 / 模型族在远端都没有对应字段，
         面板上不再摆这些行，只留尺寸。 */
      const width = field("input", "imageW", { inputMode: "numeric", spellcheck: false });
      const height = field("input", "imageH", { inputMode: "numeric", spellcheck: false });
      const size = document.createElement("div");
      size.className = "canvas-gen-more-size";
      const times = document.createElement("span");
      times.textContent = "×";
      const sizePreset = document.createElement("button");
      sizePreset.type = "button";
      sizePreset.className = "canvas-gen-more-size-preset";
      sizePreset.textContent = "常用";
      sizePreset.title = "选一个常用尺寸（手机壁纸、电脑壁纸等），也可以直接改左右两个数";
      size.append(width, times, height, sizePreset);
      row("尺寸", size, true);
      const apiNote = document.createElement("p");
      apiNote.className = "canvas-gen-more-api";
      apiNote.hidden = true;
      more.insertBefore(apiNote, more.firstChild);
    }
    const actions = document.createElement("div");
    actions.className = "canvas-gen-actions";
    const moreToggle = document.createElement("button");
    moreToggle.type = "button";
    moreToggle.className = "canvas-gen-more-toggle";
    moreToggle.textContent = "更多设置";
    moreToggle.title = "展开出图尺寸（宽 × 高）";
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "canvas-gen-more-reset";
    reset.textContent = "恢复默认";
    reset.title = "把这套参数恢复成该模型的出厂值";
    /* 只在展开更多设置时出现：收起状态这颗按钮没有意义 */
    reset.hidden = true;
    const run = document.createElement("button");
    run.type = "button";
    run.className = "canvas-gen-run";
    const place = document.createElement("button");
    place.type = "button";
    place.className = "canvas-gen-place";
    place.textContent = "落图";
    /* 左侧一组参数按钮、右侧开始/落图，中间用弹性空位隔开 */
    const spacer = document.createElement("span");
    spacer.className = "canvas-gen-spacer";
    actions.append(moreToggle, reset, spacer, run, place);
    bar.append(controls, feed, promptWrap, more, actions);
    card.append(stage, bar);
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
  } else if (item.type === "product") {
    const card = document.createElement("div");
    card.className = "canvas-product-card";
    const media = document.createElement("div");
    media.className = "canvas-product-media";
    if (mediaSrc) {
      const img = document.createElement("img");
      img.className = "canvas-product-img";
      img.dataset.src = mediaSrc;
      img.draggable = false;
      img.alt = "";
      media.append(img);
    } else {
      const hint = document.createElement("span");
      hint.className = "canvas-product-noimg";
      hint.textContent = "无图";
      media.append(hint);
    }
    const info = document.createElement("div");
    info.className = "canvas-product-info";
    const name = document.createElement("p");
    name.className = "canvas-product-name";
    name.dataset.field = "name";
    const meta = document.createElement("p");
    meta.className = "canvas-product-meta";
    const brand = document.createElement("span");
    brand.dataset.field = "brand";
    const dot = document.createElement("span");
    dot.className = "canvas-product-dot";
    dot.textContent = "·";
    const sku = document.createElement("span");
    sku.dataset.field = "sku";
    meta.append(brand, dot, sku);
    const spec = document.createElement("p");
    spec.className = "canvas-product-spec";
    spec.dataset.field = "spec";
    const foot = document.createElement("div");
    foot.className = "canvas-product-foot";
    const price = document.createElement("span");
    price.className = "canvas-product-price";
    price.dataset.field = "price";
    const qty = document.createElement("span");
    qty.className = "canvas-product-qty";
    qty.dataset.field = "qty";
    foot.append(price, qty);
    info.append(name, meta, spec, foot);
    card.append(media, info);
    el.append(card);
  } else if (item.type === "quote") {
    const card = document.createElement("div");
    card.className = "canvas-quote-card";
    const head = document.createElement("div");
    head.className = "canvas-quote-head";
    const title = document.createElement("span");
    title.className = "canvas-quote-title";
    title.dataset.field = "title";
    const count = document.createElement("span");
    count.className = "canvas-quote-count";
    head.append(title, count);
    const table = document.createElement("div");
    table.className = "canvas-quote-table";
    const headRow = document.createElement("div");
    headRow.className = "canvas-quote-row is-head";
    for (const label of ["名称", "规格", "单价", "数量", "小计"]) {
      const cell = document.createElement("span");
      cell.textContent = label;
      headRow.append(cell);
    }
    const rows = document.createElement("div");
    rows.className = "canvas-quote-rows";
    /* 清单长了要能滚：位置跟着块一起记 */
    rows.dataset.scrollKey = "quote";
    table.append(headRow, rows);
    const total = document.createElement("div");
    total.className = "canvas-quote-total";
    const totalLabel = document.createElement("span");
    totalLabel.textContent = "合计";
    const totalValue = document.createElement("b");
    totalValue.className = "canvas-quote-total-value";
    total.append(totalLabel, totalValue);
    card.append(head, table, total);
    el.append(card);
  } else if (item.type === "plan") {
    const card = document.createElement("div");
    card.className = "canvas-plan-card";
    if (mediaSrc) {
      const img = document.createElement("img");
      img.className = "canvas-plan-img";
      img.dataset.src = mediaSrc;
      img.draggable = false;
      img.alt = "";
      card.append(img);
    } else {
      const hint = document.createElement("span");
      hint.className = "canvas-plan-noimg";
      hint.textContent = "户型图没找到";
      card.append(hint);
    }
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "canvas-plan-svg");
    svg.setAttribute("preserveAspectRatio", "none");
    card.append(svg);
    const badge = document.createElement("span");
    badge.className = "canvas-plan-badge";
    card.append(badge);
    el.append(card);
  } else if (item.type === "link") {
    const card = document.createElement("div");
    card.className = "canvas-link-card";
    const icon = document.createElement("button");
    icon.type = "button";
    icon.className = "canvas-link-icon";
    icon.title = "双击跳转";
    icon.innerHTML =
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 14 14 6M8 6h6v6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    card.append(icon);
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
    item.type !== "ebook" &&
    item.type !== "note"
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
