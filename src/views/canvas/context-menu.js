/* 从 canvas.js 拆出：context-menu */

import { canRead, followLink, openReader, openTtArticle, openWxArticle, openDbWorkbench, isDbFile, renameTtArticle, renameWxArticle, setLinkTargetFlow, ttArticleActive, ttArticleHostId, closeTtArticle, wxArticleActive, wxArticleHostId, closeWxArticle } from "../canvas.js";
import { isMarkdownExt } from "../canvas-items/dom-files.js";
import { CHART_STYLES, chartStyleSwatchColor } from "../canvas-items/mermaid-render.js";
import { ensureBorderVisible } from "../canvas-items/util.js";
import { TEXT_LINE_HEIGHT_DEFAULT, TEXT_LINE_HEIGHT_MAX, TEXT_LINE_HEIGHT_MIN, TEXT_LINE_HEIGHT_STEP } from "../canvas-items/constants.js";
import { FILE_PANEL_FAMILIES, FILE_PANEL_STYLES, filePanelStyleOf, filePanelStylesOfFamily, filePanelStyleThumbHtml, setFilePanelStyle } from "../canvas-items/file-panel-styles.js";
import { CHART_TEMPLATES, applyChartTemplate, setChartStyle, startChartEdit } from "./chart.js";
import * as cover from "./cover.js";
import { closeVideoWindowFor, openVideoWindow } from "../video-window.js";
import { coverLabels } from "./cover.js";
import { createCoverPanel } from "../cover-picker.js";
import { openColorPicker, closeColorPicker, parseGradient } from "../color-picker.js";
import { closeMenu, isMenuOpen } from "../menu.js";
import { ARROW_SIZE_DEFAULT, ARROW_SIZE_MAX, ARROW_SIZE_MIN, BORDER_DEFAULT_WIDTH, BORDER_MAX_WIDTH, CLOSE_X_SVG, LINE_WIDTH_DEFAULT, LINE_WIDTH_MAX, LINE_WIDTH_MIN, agentUpdateBlock, confirmDialog, PAGE_RATIOS, PICTURE_INK_COLORS, PICTURE_PEN_LABELS, PICTURE_WIDTH_STEPS, PRESETS, absolutePathOf, applyPicturePaper, clientToWorld, collectPictureImageSrcs, copyItems, current, dropGenRun, dropRegionImage, dropVideoRun, ebookKey, ebookTocCache, editingId, exporter, exportPictureImage, fileEditor, filePreviewCache, findItem, flushFileEditor, genTimers, imageCache, isContainer, itemBounds, itemEls, modalOpen, openImageCompare, openMenu, ownedMembers, panelTreeLabel, pictureEditorOf, pictureEditors, pictureMenuEntries, pictureStepMove, pictureTimers, placeChartImage, previewKey, promptDialog, refreshFileBlock, refreshPictureChrome, renamePageFlow, revealFileBlock, revealTarget, scheduleItemsSave, select, selectedIds, setConnectorBend, setEditingId, setLineType, setModalOpen, setPageOrderFlow, setPageRatio, setPictureEditing, setPictureTool, showError, showToast, srcInUse, startTextEdit, store, syncConnector, syncItemElement, toggleContainer, toolMenuEntries, updateSelection } from "../canvas.js";

/* ---------- 右键菜单 ---------- */

/* 颜色行：悬停就在右边展开取色板，选色实时落到块上，色板收起时才写盘 */
export function colorEntry(item, prop, { presets, allowAlpha = true, allowGradient = false, save } = {}) {
  let touched = false;
  return {
    label: "颜色",
    colorPicker: {
      /* 每次现读：同一份菜单里改完色再悬停回来，色板要停在新颜色上 */
      get value() {
        return item[prop] || "";
      },
      seed: prop === "color" || prop === "fillColor" ? "#ffffff" : "#9a9a9a",
      presets: presets || PRESETS,
      allowAlpha,
      allowGradient,
      onChange: (color) => {
        touched = true;
        applyColor(item, prop, color);
      },
      onDone: () => {
        if (touched) (save || scheduleItemsSave)();
      },
    },
  };
}

/* 带边框的块共用一组二级菜单：颜色、宽度、圆角。椭圆天生是圆的，不给圆角 */
export function borderMenuEntry(item, colorRow) {
  const children = [
    colorRow,
    { label: "宽度", onClick: () => openBorderWidthDialog(item) },
  ];
  if (item.type !== "ellipse") children.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
  return { label: "边框", children };
}

/* 文件卡（docx 正文 / 文本预览）的复制语义：正文区里有非空文字选区 → 复制纯文字；
   没有选区 → 复制整块（面板）。Ctrl+C 和右键「复制」共用一套判定，不另开菜单项。 */
export function itemBodyEl(item) {
  const el = itemEls.get(item.id);
  if (!el) return null;
  return el.querySelector(".canvas-file-docx-body, .canvas-file-preview, .canvas-file-xlsx-scroll, .canvas-file-pptx-scroll");
}
/* 给定正文元素内，当前有没有非空文字选区；有就返回纯文本，没有返回 null */
export function bodySelectionText(bodyEl) {
  if (!bodyEl) return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!bodyEl.contains(range.commonAncestorContainer)) return null;
  const text = sel.toString();
  return text && text.trim() ? text : null;
}
/* 任意文件卡正文区里的非空文字选区（不指定哪张卡），供全局 Ctrl+C 用 */
export function activeBodySelectionText() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const node = sel.anchorNode;
  const el = node && (node.nodeType === 3 ? node.parentElement : node);
  const body = el && el.closest && el.closest(".canvas-file-docx-body, .canvas-file-preview, .canvas-file-xlsx-scroll, .canvas-file-pptx-scroll");
  return body ? bodySelectionText(body) : null;
}
export async function copyBodySelectionText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    try {
      document.execCommand("copy");
    } catch {
      /* 都拿不到剪贴板就随它，选区还在，用户可以再试一次 */
    }
  }
}

export const STACK_LABELS = {
  text: "文字",
  image: "图片",
  audio: "音乐",
  video: "视频",
  file: "文件",
  ebook: "电子书",
  rect: "矩形",
  ellipse: "圆形",
  picture: "画面",
  gen: "生图面板",
  link: "跳转面板",
};

/* 右键落点下方还压着哪些块。DOM 命中永远只给最上面那块，
   被完全盖住的矩形只能从这一摞里挑。按层从高到低排。 */
export function blocksBelowPoint(item, x, y) {
  if (!current) return [];
  const point = clientToWorld(x, y);
  const baseZ = Number(item.z) || 0;
  const baseIndex = current.items.findIndex((entry) => entry.id === item.id);
  const out = [];
  current.items.forEach((other, index) => {
    if (other.id === item.id) return;
    if (other.type === "connector" || other.type === "line" || other.type === "arrow") return;
    const otherEl = itemEls.get(other.id);
    if (!otherEl) return;
    const b = itemBounds(other, otherEl);
    if (point.x < b.x || point.x > b.x + b.w || point.y < b.y || point.y > b.y + b.h) return;
    const z = Number(other.z) || 0;
    /* z 相撞时按创建顺序判上下：后建的压在先建的上面，和 DOM 的叠法一致 */
    if (z > baseZ || (z === baseZ && index > baseIndex)) return;
    out.push({ item: other, index });
  });
  out.sort((a, b) => (Number(b.item.z) || 0) - (Number(a.item.z) || 0) || b.index - a.index);
  return out.map((entry) => entry.item);
}

export function selectBelowEntry(item, x, y, depth = 0) {
  /* 只在最外层给这一项：嵌进某一层的菜单后再套一层会一路排到屏幕外，
     要再往下钻就收起菜单、在新选中的块上重新右键 */
  if (depth > 0) return null;
  const below = blocksBelowPoint(item, x, y);
  if (!below.length) return null;
  return {
    label: "选择下层",
    children: below.map((other) => ({
      label: `${STACK_LABELS[other.type] || other.type}${other.seq ? ` #${other.seq}` : ""}`,
      /* 悬停往右展开这一层的完整菜单（只是看）；点这一行才算选中，菜单收起 */
      onClick: () => select(other.id),
      children: withSelect(itemMenuEntries(other, x, y, depth + 1), other),
    })),
  };
}

/* 悬停只在看，选中得等真的动了里面的设置：
   给每个能落地的动作包一层，先选中这块再执行原来的动作。
   颜色/滑杆只包 onChange——只悬停看一眼色板、没动，不算选中。 */
export function withSelect(entries, target) {
  return entries.map((entry) => {
    if (entry === "-") return entry;
    if (entry.children) {
      const copy = { ...entry, children: withSelect(entry.children, target) };
      if (copy.onClick) {
        const run = copy.onClick;
        copy.onClick = () => {
          select(target.id);
          run();
        };
      }
      return copy;
    }
    if (entry.colorPicker) {
      const cfg = entry.colorPicker;
      return {
        ...entry,
        colorPicker: {
          ...cfg,
          onChange: (value) => {
            select(target.id);
            cfg.onChange?.(value);
          },
        },
      };
    }
    if (entry.slider) {
      const cfg = entry.slider;
      return {
        ...entry,
        slider: {
          ...cfg,
          onChange: (value) => {
            select(target.id);
            cfg.onChange?.(value);
          },
        },
      };
    }
    if (entry.onClick) {
      const run = entry.onClick;
      return {
        ...entry,
        onClick: () => {
          select(target.id);
          run();
        },
      };
    }
    return entry;
  });
}

export function openItemMenu(item, x, y) {
  /* 头部按块类型显示，容器单独叫「容器」；统一菜单语言里这是唯一标题 */
  /* 生成面板按具体模式叫：文生图 / 图生图 / 参考图编辑 / 局部重绘；
     面板树已经维护了这套映射，这里复用，去掉前面的编号即可。 */
  const label = item.type === "rect" && isContainer(item)
    ? "容器"
    : item.type === "gen"
      ? panelTreeLabel(item).replace(/^#\d+\s*/, "")
      : PROP_KIND[item.type]?.name || "面板";
  openMenu(x, y, itemMenuEntries(item, x, y), { label, kind: "panel" });
}

/* 图片块和有图的生图面板：另存一份到用户自己的目录，只复制、不挪动画布里那份 */
export async function saveImageAs(item) {
  if (!current || !item.src) {
    showToast("这块还没有图");
    return;
  }
  const canvasId = current.meta.id;
  try {
    const target = await store.saveCanvasImageAs(canvasId, item.id);
    if (!target) return;
    if (!current || current.meta.id !== canvasId) return;
    showToast(`已另存到 ${target}`);
  } catch (error) {
    showError(error);
  }
}

export function imageSaveAsEntry(item) {
  if (!((item.type === "image" || item.type === "gen") && item.src)) return null;
  return { label: "另存为…", onClick: () => void saveImageAs(item) };
}

/* 选中里恰好有两张能看的图（图片块或有图的生图面板）时，菜单才出现「对比」：
   临时叠图看差异，不落画布。选中里顺带带了文字块/连线也不影响。 */
export function compareImagesEntry(item) {
  const images = [...selectedIds]
    .map((id) => findItem(id))
    .filter((block) => block && (block.type === "image" || block.type === "gen") && block.src);
  if (images.length !== 2) return null;
  if (!images.includes(item)) return null;
  return { label: "对比", onClick: () => void openCompareFor(images) };
}

export async function openCompareFor(pair) {
  if (!current) return;
  const canvasId = current.meta.id;
  try {
    const urls = await Promise.all(
      pair.map(async (block) => {
        const cached = imageCache.get(block.src);
        if (cached) return cached;
        const url = await store
          .imageUrl(canvasId, block.src, Boolean(block.linked))
          .catch(() => "");
        if (url) imageCache.set(block.src, url);
        return url;
      }),
    );
    if (!current || current.meta.id !== canvasId) return;
    if (urls.some((url) => !url)) throw new Error("图片读不出来，可能文件已经不在画布里了");
    openImageCompare({ a: urls[0], b: urls[1] });
  } catch (error) {
    showError(error);
  }
}

/* 阅读类面板的「查看」入口：锁住也能读，所以锁定分支里也放一份。
   「查看」= 整屏阅读，文件/EPUB 块上只有一张书封，双击或点这里进阅读层。
   公众号文章是独立的 wxarticle 块，canRead() 不认它，走自己的全屏层（阅读态=公众号预览）。 */
function readerEntry(item) {
  if (item.type === "wxarticle") {
    return {
      label: "查看",
      onClick: () => {
        const el = itemEls.get(item.id);
        openWxArticle(item, el);
      },
    };
  }
  if (item.type === "ttarticle") {
    return {
      label: "查看",
      onClick: () => {
        const el = itemEls.get(item.id);
        openTtArticle(item, el);
      },
    };
  }
  if (item.type === "file" && isDbFile(item)) {
    return {
      label: "查看",
      onClick: () => {
        void openDbWorkbench(item);
      },
    };
  }
  if (!canRead(item)) return null;
  return {
    label: "查看",
    onClick: () => {
      const el = itemEls.get(item.id);
      if (el) openReader(item, el);
    },
  };
}

/* 复制图片到系统剪贴板：抓这块的屏幕区域转 PNG。
   直接 fetch 原图会踩资源协议的跨域（画布被污染后取不到像素），
   走抓屏这一条最稳。 */
async function copyImageToClipboard(item) {
  if (!current) return;
  try {
    const shot = await exporter.snapshot({
      region: { x: item.x, y: item.y, w: item.w, h: item.h },
      only: item.id,
      maxSide: 2048,
    });
    const bin = await (await fetch("data:image/png;base64," + shot.data)).blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": bin })]);
    showToast("图片已复制，可以直接粘贴到别处");
  } catch (error) {
    showError(new Error("复制图片失败：" + (error && error.message ? error.message : error)));
  }
}

/* 视频等媒体卡片的显示名称：预填当前实际显示的名字，用户多半只想改几个字 */
async function promptVideoName(item) {
  const shown = String(item.title || "").trim()
    || String(item.name || "").replace(/\.[^.]+$/, "");
  const next = await promptDialog({
    title: "设置名称",
    label: "留空就用文件名显示",
    value: shown,
    okText: "确定",
    dismissible: false,
  });
  if (next === null) return;
  item.title = String(next).trim();
  refreshFileBlock(item);
  scheduleItemsSave();
}

/* 视频缩略图卡的两项：封面和名称。
   它们只作用在缩略图态——摊开成播放器时卡片上没有这两处 */
function mediaCoverEntries(item) {
  /* 视频的封面同样走二级画廊：默认封面是自动抽帧，选预设/自定义另行覆盖 */
  const list = coverImageEntries(item);
  list.push({
    label: "设置名称…",
    onClick: () => promptVideoName(item),
  });
  return list;
}

/* 设置封面：二级画廊 —— 按文件类别给一套预制封面，最后是自定义封面入口。
   点某张封面立即应用并重画卡片；「默认封面」恢复按规则生成的那张
   （PDF 首页 / EPUB 原封面 / 视频抽帧 / 新版设计封面）。 */
function coverGalleryEntry(item) {
  return {
    label: "设置封面",
    meta: cover.coverStateOf(item).name,
    coverGallery: {
      info: cover.coverGalleryInfo(item),
      getThumb: (presetId) => cover.coverGalleryThumb(current?.meta?.id, item, presetId),
      getCustomThumb: () => cover.coverGalleryCustomThumb(current?.meta?.id, item),
      onPick: async (presetId) => {
        if (!current) return false;
        try {
          cover.applyPresetCover(current.meta.id, item, presetId);
          refreshFileBlock(item);
          const state = cover.coverStateOf(item);
          showToast(`封面已更新：${state.name}`);
          return true;
        } catch (error) {
          showError(error);
          return false;
        }
      },
      onCustom: async () => {
        if (!current) return false;
        /* 这里要的是路径字符串，得用图片选择器：
           pickCanvasFile 返回的是 FileInfo 对象，直接丢给后端会变成 "[object Object]" */
        const path = await store.pickCanvasImage().catch(() => null);
        if (!path || !current) return false;
        try {
          await cover.applyCustomCover(current.meta.id, item, path);
          refreshFileBlock(item);
          showToast("封面已更新：自定义");
          return true;
        } catch (error) {
          showError(error);
          return false;
        }
      },
    },
  };
}

/* 文件 / 电子书 / 视频共用：右键里的「设置封面」一行（二级是封面画廊） */
function coverImageEntries(item) {
  return [coverGalleryEntry(item)];
}

/* 书名 / 作者：手填的存进块，留空就回落到自动规则
   （EPUB 元数据 → 文件名里的《书名》作者 → 文件名本身） */
function coverLabelEntry(item, field) {
  if (item.type !== "file" && item.type !== "ebook") return null;
  const isTitle = field === "title";
  return {
    label: isTitle ? "修改书名…" : "修改作者…",
    onClick: async () => {
      const labels = coverLabels(item);
      const next = await promptDialog({
        title: isTitle ? "修改书名" : "修改作者",
        label: "留空就按文件名和书里的信息自动显示",
        value: isTitle ? labels.title : labels.author,
        okText: "确定",
        dismissible: false,
        validate: (text) => (isTitle && !text ? "名字不能为空" : null),
      });
      if (next === null) return;
      item[field] = String(next).trim();
      /* 字换了，文字封面也得换一张：清掉 key，重建卡片时按新名字重新画 */
      item.coverKey = "";
      refreshFileBlock(item);
      scheduleItemsSave();
    },
  };
}

/* 通用「修改名称…」：只改面板/封面上显示的显示名（item.title），不改磁盘文件名。
   所有文本文件面板共用这一个命名入口，不再区分 txt 的书名/作者/文件名三件套。
   留空回落到文件名；字换了封面要重画，清掉 coverKey。 */
function setNameEntry(item) {
  return {
    label: "修改名称…",
    onClick: async () => {
      const shown = String(item.title || "").trim()
        || String(item.name || "").replace(/\.[^.]+$/, "");
      const next = await promptDialog({
        title: "修改名称",
        label: "面板和封面上显示的名字，留空就用文件名",
        value: shown,
        okText: "确定",
        dismissible: false,
      });
      if (next === null) return;
      item.title = String(next).trim();
      item.coverKey = "";
      refreshFileBlock(item);
      scheduleItemsSave();
    },
  };
}

/* 一块的右键菜单内容。单独拆出来是为了「选择下层」：
   鼠标停在某一层上时，直接把这一层的菜单当子菜单挂出去。 */
/* 「类型」子菜单：矩形 / 容器并排成两张 SVG 示意卡片（双击工具条「类型」也弹这个）。
   当前那档打勾；点另一档就切过去。 */
const TYPE_CARD_ART = {
  rect:
    '<svg viewBox="0 0 50 40" aria-hidden="true"><rect x="8.5" y="7.5" width="33" height="25" rx="6" fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-width="2"/></svg>',
  container:
    '<svg viewBox="0 0 50 40" aria-hidden="true"><rect x="5.5" y="5.5" width="39" height="29" rx="7" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4.2 3.2"/><rect x="11" y="11" width="11" height="18" rx="3" fill="currentColor" fill-opacity=".32"/><rect x="25" y="11" width="14" height="8" rx="3" fill="currentColor" fill-opacity=".55"/><rect x="25" y="22" width="9" height="7" rx="2.5" fill="currentColor" fill-opacity=".38"/></svg>',
  line:
    '<svg viewBox="0 0 50 40" aria-hidden="true"><path d="M8 30 42 10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  arrow:
    '<svg viewBox="0 0 50 40" aria-hidden="true"><path d="M8 30 40 11" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M40 11 33 11.6M40 11 37.2 17.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};
export function typeCardsEntry(item) {
  const asContainer = isContainer(item);
  const setType = (wantContainer) => {
    if (isContainer(item) === wantContainer) return;
    toggleContainer(item);
    /* 容器状态影响块行为和菜单项，重算一次选中态让工具条跟上 */
    updateSelection();
  };
  return {
    cards: [
      {
        label: "矩形",
        desc: "普通面板",
        art: TYPE_CARD_ART.rect,
        active: !asContainer,
        onClick: () => setType(false),
      },
      {
        label: "容器",
        desc: "框住内部成员一起移动",
        art: TYPE_CARD_ART.container,
        active: asContainer,
        onClick: () => setType(true),
      },
    ],
  };
}

/* 直线 / 箭头「类型」卡片：两份 SVG 示意并排，当前档打勾；点另一档原地互转，
   端点、颜色、层级、锁定和备注都保留。 */
export function lineTypeCardsEntry(item) {
  const setType = (nextType) => {
    if (item.type === nextType) return;
    setLineType(item, nextType);
    updateSelection();
  };
  return {
    cards: [
      {
        label: "直线",
        desc: "普通线段，不带头部箭头",
        art: TYPE_CARD_ART.line,
        active: item.type === "line",
        onClick: () => setType("line"),
      },
      {
        label: "箭头",
        desc: "终点带方向箭头",
        art: TYPE_CARD_ART.arrow,
        active: item.type === "arrow",
        onClick: () => setType("arrow"),
      },
    ],
  };
}

export function itemMenuEntries(item, x, y, depth = 0) {
    const entries = [];
  const read = readerEntry(item);
  if (read) entries.push(read, "-");
  const isShape = item.type === "rect" || item.type === "ellipse";
  if (isShape) {
    /* 顶部色卡：底色 + 边框一键套用，和文字块同一套交互；圆形用专属的圆形预设 */
    entries.push(themeGrid(item, item.type === "ellipse" ? ELLIPSE_THEME_PRESETS : SHAPE_THEME_PRESETS, false));
    entries.push("-");
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
  }
  if (item.type === "rect") {
    /* 「编为容器」只能单向走，取消又藏在另一个状态里。改成「类型」子菜单，
       矩形 / 容器两张 SVG 示意卡片并排，当前那档打勾，点另一档就切过去。 */
    entries.push({ label: "类型", children: [typeCardsEntry(item)] });
    entries.push({ label: "落图", onClick: () => void dropRegionImage(item.id) });
  } else if (item.type === "line" || item.type === "arrow") {
    entries.push({ label: "类型", children: [lineTypeCardsEntry(item)] });
    entries.push({ ...colorEntry(item, "borderColor", { allowGradient: true }), label: "线条颜色" });
    entries.push({
      label: "线宽",
      children: [1, 2, 3, 4, 6, 8, 10, 12].map((width) => ({
        label: `${width}px`,
        checked: (Number.isFinite(item.lineWidth) ? item.lineWidth : LINE_WIDTH_DEFAULT) === width,
        onClick: () => {
          setLineWidthLive(item, width);
          scheduleItemsSave();
        },
      })),
    });
    if (item.type === "arrow") {
      entries.push({
        label: "箭头大小",
        children: [8, 12, 16, 20, 24, 30].map((size) => ({
          label: `${size}px`,
          checked: (Number.isFinite(item.arrowSize) ? item.arrowSize : ARROW_SIZE_DEFAULT) === size,
          onClick: () => {
            setArrowSizeLive(item, size);
            scheduleItemsSave();
          },
        })),
      });
    }
  } else if (item.type === "text") {
    /* 顶部色卡：常用配色一键套用，放在「文字」标题之后、各子菜单之前 */
    entries.push(themeGrid(item, TEXT_THEME_PRESETS, true));
    entries.push("-");
    entries.push({
      label: "文字",
      children: [colorEntry(item, "color"), { label: "字号", children: fontSizeMenuItems(item) }],
    });
    entries.push({
      label: "格式",
      children: [
        { label: "粗体", checked: item.bold === true, onClick: () => setTextFlag(item, "bold") },
        { label: "斜体", checked: item.italic === true, onClick: () => setTextFlag(item, "italic") },
        { label: "下划线", checked: item.underline === true, onClick: () => setTextFlag(item, "underline") },
        { label: "删除线", checked: item.strike === true, onClick: () => setTextFlag(item, "strike") },
      ],
    });
    entries.push({
      label: "行高",
      children: TEXT_LINE_HEIGHTS.map((value) => ({
        label: `${value.toFixed(1)} 倍`,
        checked: Number(item.lineHeight || TEXT_LINE_HEIGHT_DEFAULT) === value,
        onClick: () => setTextLineHeight(item, value),
      })),
    });
    entries.push({
      label: "对齐",
      children: [
        {
          label: "水平",
          children: TEXT_ALIGN_H.map(([value, label]) => ({
          label,
          checked: item.align === value,
          onClick: () => setTextAlign(item, "align", value),
          })),
        },
        {
          label: "垂直",
          children: TEXT_ALIGN_V.map(([value, label]) => ({
          label,
          checked: item.vAlign === value,
          onClick: () => setTextAlign(item, "vAlign", value),
          })),
        },
      ],
    });
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
  } else if (item.type === "connector") {
    entries.push({ ...colorEntry(item, "color", { allowGradient: true }), label: "线条颜色" });
    entries.push({
      label: "线型",
      children: CONNECTOR_SHAPES.map(([value, label]) => ({
        label,
        checked: item.shape === value,
        onClick: () => setConnectorProp(item, "shape", value),
      })),
    });
    entries.push({
      label: "箭头",
      children: CONNECTOR_ARROWS.map(([value, label]) => ({
        label,
        checked: item.arrow === value,
        onClick: () => setConnectorProp(item, "arrow", value),
      })),
    });
    entries.push({
      label: item.bend ? "关闭折点" : "打开折点",
      onClick: () => setConnectorBend(item, !item.bend),
    });
  } else if (item.type === "picture") {
    entries.push(...pictureMenuEntries(item));
    entries.push({ label: "落图", onClick: () => void exportPictureImage(item.id) });
  } else if (item.type === "image") {
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
  } else if (item.type === "video") {
    /* 视频只剩缩略图卡一种形态：播放和音乐面板一样交给独立窗口，
       所以这一支只剩「播放」、边框和封面/片名 */
    entries.push({
      label: "播放",
      onClick: () => {
        if (!item.src || !current) return;
        void openVideoWindow(item, current.meta.id);
      },
    });
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
    entries.push(...mediaCoverEntries(item));
  } else if (item.type === "chart") {
    /* 当前用的是哪套配色、哪张模板：菜单里要勾出来，父行也顺手报一下名字 */
    const styleId = item.chartStyle || "follow";
    const styleName = CHART_STYLES.find(([id]) => id === styleId)?.[1] || "跟随主题";
    const sourceNow = String(item.source || "").trim();
    const templateNow = CHART_TEMPLATES.find((t) => t.source.trim() === sourceNow);
    entries.push({ label: "编辑源码", onClick: () => startChartEdit(item.id) });
    /* 图落成图片块：面板继续改，图片块拿去排版/导出 */
    entries.push({ label: "落图", onClick: () => void placeChartImage(item.id) });
    entries.push({
      label: "配色",
      meta: styleName,
      children: CHART_STYLES.map(([id, label]) => ({
        label,
        swatch: chartStyleSwatchColor(id),
        checked: styleId === id,
        onClick: () => setChartStyle(item, id),
      })),
    });
    entries.push({
      label: "图表类型",
      meta: templateNow?.label || "自定义",
      children: CHART_TEMPLATES.map((t) => ({
        label: t.label,
        checked: Boolean(templateNow) && t.label === templateNow.label,
        onClick: () => applyChartTemplate(item, t.source),
      })),
    });
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
  } else if (item.type === "audio") {
    /* 首位：打开独立播放器窗口（不自动播放） */
    entries.push({
      label: "播放器",
      onClick: () => void store.openMusicPlayer().catch((e) => showToast(String(e?.message || e))),
    });
    for (const [field, label] of AUDIO_FIELDS) {
      entries.push({ label, onClick: () => promptAudioField(item, field) });
    }
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
  } else if (item.type === "ebook") {
    /* 画布上只有书封态：书名作者、封面在这里改；字号等内容设置进阅读层调 */
    entries.push(coverLabelEntry(item, "title"));
    entries.push(coverLabelEntry(item, "author"));
    entries.push(...coverImageEntries(item));
  } else if (item.type === "file") {
    /* 画布上文件块只有封面态；编辑/字号/边框/背景这些内容级设置都移到整屏阅读层里做。
       命名统一收敛成一个「修改名称」：txt 也不再单独暴露书名/作者/文件名。 */
    entries.push(setNameEntry(item));
    entries.push({
      label: "面板风格",
      meta: filePanelStyleOf(item).label,
      children: FILE_PANEL_FAMILIES.map((family) => ({
        label: family.label,
        children: filePanelStylesOfFamily(family.id).map((style) => ({
          label: style.label,
          swatch: style.family === "jelly" ? style.c1 : style.block,
          checked: filePanelStyleOf(item).id === style.id,
          onClick: () => applyFilePanelStyleChoice(item, style.id),
        })),
      })),
    });
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
  } else if (item.type === "wxarticle") {
    /* 公众号文章：真实 .wxarticle 文件 + 封面卡。名称=封面大字(item.title)，
       文章内容/排版进全屏层编辑。封面是专属推文卡，不需要自定义封面。
       层级/复制/在文件夹中显示/解锁/删除/属性都是通用项，后面自动追加。
       正文只归画布内的全屏层管，所以不给「选择其他软件打开」。 */
    entries.push({
      label: "设置名称…",
      onClick: () => promptArticleName(item, renameWxArticle),
    });
    /* 命名收敛成一个「设置名称」：磁盘文件名由内部管理，不给「修改文件名」。 */
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
  } else if (item.type === "ttarticle") {
    /* 头条文章：与公众号同一套「真实 .ttarticle 文件 + 封面卡」。
       名称 = 封面大字(item.title)，标题/扩展链接/排版进全屏层编辑。 */
    entries.push({
      label: "设置名称…",
      onClick: () => promptArticleName(item, renameTtArticle),
    });
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
  } else if (item.type === "link") {
    if (item.targetId) entries.push({ label: "立即跳转", onClick: () => void followLink(item.id) });
    entries.push({ label: "设置跳转目标…", onClick: () => void setLinkTargetFlow(item, x, y) });
    /* 跳转面板不给改边框颜色/宽度，只保留圆角 */
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
    entries.push({
      label: "箭头颜色",
      children: [colorEntry(item, "iconColor")],
    });
  } else if (item.type === "page") {
    entries.push({ label: "重命名页…", onClick: () => renamePageFlow(item) });
    entries.push({
      label: "页面比例",
      children: Object.entries(PAGE_RATIOS).map(([value, preset]) => ({
        label: preset.label,
        checked: item.ratio === value,
        onClick: () => setPageRatio(item, value),
      })),
    });
    entries.push({ label: "设为第几页…", onClick: () => setPageOrderFlow(item) });
  }
  /* 连线不复制：它两头挂着块，粘出去无处可接。
     复制的语义：正文区有文字选区 → 复制纯文字；否则复制整块（面板） */
  if (item.type !== "connector") {
    const below = selectBelowEntry(item, x, y, depth);
    if (below) entries.push(below);
    /* 图片块和生图面板：选中里恰好有两张图时给一个「对比」 */
  const compare = compareImagesEntry(item);
  if (compare) entries.push(compare);
  entries.push({ label: "层级", children: layerMenuItems(item) });
    if (item.type === "image") {
      /* 图片块拆成两条：复制面板是画布内的块（能粘回画布），
         复制图片是把像素放进系统剪贴板（能贴进别的软件） */
      entries.push({ label: "复制面板", onClick: () => copyItems([item.id]) });
      entries.push({ label: "复制图片", onClick: () => void copyImageToClipboard(item) });
    } else {
      entries.push({
        label: "复制",
        onClick: () => {
          const text = bodySelectionText(itemBodyEl(item));
          if (text) copyBodySelectionText(text);
          else copyItems([item.id]);
        },
      });
    }
  }
  /* 画布不替用户开文件，只把他带到那份文件躺着的地方 */
  const reveal = revealTarget(item);
  if (reveal) {
    entries.push({ label: "在文件夹中显示", onClick: () => revealFileBlock(item) });
    /* 文件面板都给一个「用系统别的软件打开」：走系统默认关联程序，
       和画布内的预览/播放器无关；引用块开的是用户自己那份原文件。
       公众号文章例外：正文只在画布内全屏层编辑，用外部软件打开没有意义。 */
    if (reveal.rel && current && item.type !== "wxarticle" && item.type !== "ttarticle") {
      const { rel, linked } = reveal;
      entries.push({
        label: "选择其他软件打开",
        onClick: () => {
          store.openCanvasFile(current.meta.id, rel, linked).catch(showError);
        },
      });
    }
  }
  const saveAs = imageSaveAsEntry(item);
  if (saveAs) entries.push(saveAs);
  if (entries.length) entries.push("-");
  /* 锁定只决定这块能不能被拖动，菜单其余项一视同仁：
     锁着也照样能改颜色、改层级、编辑、删除。所以这里只是文案切换，
     不再像以前那样单独裁一份「锁定专用菜单」出来。 */
  if (item.type !== "connector") {
    entries.push(
      item.locked
        ? { label: "解锁", onClick: () => setLocked(item, false) }
        : { label: "锁定", onClick: () => setLocked(item, true) },
    );
  }
  entries.push({ label: "删除", danger: true, onClick: () => deleteItems([item.id]) });
  /* 属性：每块报类型说明，媒体和文件类另报绝对路径。
     位置固定在最后一行，和系统右键一致，也不打断上面那串操作。 */
  if (PROP_KIND[item.type]) {
    entries.push({ label: "属性", onClick: () => openItemProps(item) });
  }
  return entries;
}

/* ---------- 单选浮动工具条：从右键菜单里挑出来的常用动作 ----------
 * 每个面板一套，按组排（组间画细竖线）；「更多」打开这一块的完整右键菜单。
 * 动作全部对应右键菜单里真实存在的项，点完仍走原来那一套函数。 */
/* 悬浮条按钮底到弹层顶：按钮下方还有内边距+边框 5px；再留 8px 空隙，
   弹层整个落在悬浮条下面、不贴着也不显得空。 */
const TOOLBAR_MENU_GAP = 8;

function toolbarMenuTop(anchor) {
  return Math.round(anchor.bottom + 5 + TOOLBAR_MENU_GAP);
}

function toolbarAnchorMenu(anchor, items, options = {}) {
  /* 纯文字/选项菜单按内容自适应宽度，设一个最小宽度兜底；配色色卡这类网格菜单保持固定宽 */
  const hasGrid = items.some((entry) => entry?.grid);
  /* 卡片弹层（类型：矩形/容器）比文字菜单宽，按按钮中心对中摆，别沿用左偏 48px */
  const hasCards = items.some((entry) => entry?.cards);
  openMenu(
    Math.round(anchor.left + anchor.width / 2 - (hasCards ? 0 : 48)),
    toolbarMenuTop(anchor),
    items,
    { autoWidth: !hasGrid, ...(hasCards ? { center: true } : {}), ...options },
  );
}

function toolbarColorPicker(anchor, config) {
  let touched = false;
  openColorPicker({
    /* 色盘落在悬浮条下面（与菜单同一条基线），不往上顶去盖住工具条 */
    x: anchor.left + anchor.width / 2 - 104,
    y: toolbarMenuTop(anchor),
    value: config.value ?? "",
    seed: config.seed || "#9a9a9a",
    presets: config.presets || PRESETS,
    allowAlpha: config.allowAlpha !== false,
    allowGradient: Boolean(config.allowGradient),
    onChange: (color) => {
      touched = true;
      config.onChange?.(color);
    },
    onDone: (color) => {
      if (!touched) return;
      if (typeof config.onDone === "function") config.onDone(color);
      else scheduleItemsSave();
    },
    /* 色盘关了要让浮条上的按钮收回「已打开」悬浮态 */
    onClose: () => {
      document.dispatchEvent(new CustomEvent("inspace:single-toolbar-popup-closed"));
    },
  });
}

function toolbarColor(item, prop, anchor, { allowGradient = false } = {}) {
  toolbarColorPicker(anchor, colorEntry(item, prop, { allowGradient }).colorPicker);
}

/* ---------- 工具条数值滑条（边框宽度 / 圆角） ----------
 * 和音量条一样拖动调值，不再弹输入框；浮在工具条下面、与菜单同一条基线。
 * 拖动实时改面板样式，松手后等关闭时再落库；Esc 取消并退回打开时的值。 */
const TOOLBAR_RADIUS_MAX = 100;
let toolbarSlider = null;

function closeToolbarSlider(commit = true) {
  if (!toolbarSlider) return;
  const active = toolbarSlider;
  toolbarSlider = null;
  document.removeEventListener("pointerdown", active.onDocDown, true);
  document.removeEventListener("keydown", active.onKeyDown, true);
  active.el.remove();
  if (commit) {
    if (active.touched) active.onDone?.();
  } else if (active.touched) {
    active.revert?.();
  }
  document.dispatchEvent(new CustomEvent("inspace:single-toolbar-popup-closed"));
}

function openToolbarSlider(
  anchor,
  { label, value, min, max, step = 1, unit = "px", onChange, onDone },
) {
  closeToolbarSlider(true);
  const snap = (raw) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return min;
    const clamped = Math.min(max, Math.max(min, n));
    const steps = Math.round(clamped / step);
    /* 小步进（比如行高 0.1）直接相乘会冒出 1.7000000000000002，统一收成干净小数 */
    return Number(Math.min(max, Math.max(min, steps * step)).toFixed(3));
  };
  const initial = snap(value);
  let current = initial;
  let touched = false;

  const el = document.createElement("div");
  el.className = "canvas-single-slider";
  el.innerHTML = `
    <div class="canvas-single-slider-head">
      <span class="canvas-single-slider-label"></span>
      <span class="canvas-single-slider-value"></span>
    </div>
    <div class="canvas-single-slider-track" role="slider" tabindex="0">
      <span class="canvas-single-slider-rail" aria-hidden="true"></span>
      <span class="canvas-single-slider-fill" aria-hidden="true"></span>
      <span class="canvas-single-slider-knob" aria-hidden="true"></span>
    </div>`;
  el.querySelector(".canvas-single-slider-label").textContent = label;
  const valueEl = el.querySelector(".canvas-single-slider-value");
  const track = el.querySelector(".canvas-single-slider-track");
  const fill = el.querySelector(".canvas-single-slider-fill");
  const knob = el.querySelector(".canvas-single-slider-knob");
  track.setAttribute("aria-label", label);
  track.setAttribute("aria-valuemin", String(min));
  track.setAttribute("aria-valuemax", String(max));

  const render = () => {
    const ratio = max > min ? (current - min) / (max - min) : 0;
    const percent = Math.max(0, Math.min(100, ratio * 100));
    fill.style.width = `${percent}%`;
    knob.style.left = `${percent}%`;
    valueEl.textContent = `${current}${unit}`;
    track.setAttribute("aria-valuenow", String(current));
    track.setAttribute("aria-valuetext", `${current}${unit}`);
  };
  const applyValue = (next) => {
    current = next;
    render();
    onChange?.(current);
  };
  const moveTo = (raw) => {
    const next = snap(raw);
    if (next === current) return;
    touched = true;
    applyValue(next);
  };
  const seek = (clientX) => {
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    moveTo(min + ratio * (max - min));
  };

  track.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    seek(event.clientX);
    const move = (ev) => seek(ev.clientX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });

  track.addEventListener("keydown", (event) => {
    let next = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = current - step;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = current + step;
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    moveTo(next);
  });

  const onDocDown = (event) => {
    if (event.composedPath().includes(el)) return;
    closeToolbarSlider(true);
  };
  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeToolbarSlider(false);
  };

  document.body.append(el);
  const rect = el.getBoundingClientRect();
  const left = Math.round(anchor.left + anchor.width / 2 - rect.width / 2);
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - rect.width - 8, left))}px`;
  el.style.top = `${Math.max(8, Math.min(window.innerHeight - rect.height - 8, toolbarMenuTop(anchor)))}px`;

  render();
  track.focus({ preventScroll: true });
  document.addEventListener("pointerdown", onDocDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  toolbarSlider = {
    el,
    onDone,
    onDocDown,
    onKeyDown,
    get touched() {
      return touched;
    },
    revert: () => {
      touched = false;
      applyValue(initial);
    },
  };
}

function openToolbarBorderWidthSlider(item, anchor) {
  openToolbarSlider(anchor, {
    label: "边框宽度",
    value: Number.isFinite(item.borderWidth) ? item.borderWidth : BORDER_DEFAULT_WIDTH,
    min: 0,
    max: BORDER_MAX_WIDTH,
    step: 1,
    unit: "px",
    onChange: (value) => {
      item.borderWidth = value;
      if (value > 0) ensureBorderVisible(item);
      const el = itemEls.get(item.id);
      if (el) syncItemElement(el, item);
    },
    onDone: scheduleItemsSave,
  });
}

function openToolbarRadiusSlider(item, anchor) {
  openToolbarSlider(anchor, {
    label: "圆角",
    value: Number.isFinite(item.radius) ? item.radius : 0,
    min: 0,
    max: TOOLBAR_RADIUS_MAX,
    step: 1,
    unit: "px",
    onChange: (value) => {
      item.radius = value;
      const el = itemEls.get(item.id);
      if (el) syncItemElement(el, item);
    },
    onDone: scheduleItemsSave,
  });
}

/* 字号：和边框宽度/圆角同一根滑条。范围 12–200px，
   块本身字号超出范围时把端点扩到当前值，免得一打开就被吃掉。
   拖动时实时改字并量高度，松手后再刷新选中框/工具条并落库。 */
function openToolbarFontSizeSlider(item, anchor) {
  const current = Number.isFinite(item.fontSize) ? item.fontSize : 14;
  const min = Math.min(FONT_SIZES[0], Math.floor(current));
  const max = Math.max(FONT_SIZES[FONT_SIZES.length - 1], Math.ceil(current));
  openToolbarSlider(anchor, {
    label: "字号",
    value: current,
    min,
    max,
    step: 1,
    unit: "px",
    onChange: (value) => {
      item.fontSize = value;
      const el = itemEls.get(item.id);
      if (el) {
        syncItemElement(el, item);
        item.h = el.offsetHeight;
      }
    },
    onDone: () => {
      updateSelection();
      scheduleItemsSave();
    },
  });
}

/* 文字块的字体开关：粗体 / 斜体 / 下划线 / 删除线，立即刷新到面板并让浮条按钮切到选中态。 */
export function setTextFlag(item, prop, value) {
  if (!item || item.type !== "text") return;
  item[prop] = value === undefined ? !item[prop] : Boolean(value);
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
  updateSelection();
  scheduleItemsSave();
}

/* 行高：倍数 1.0–3.0，步进 0.1；拖动实时更新，松手后刷新选中框并落库。 */
function openToolbarLineHeightSlider(item, anchor) {
  const raw = Number(item.lineHeight);
  const current = Number.isFinite(raw) && raw > 0 ? raw : TEXT_LINE_HEIGHT_DEFAULT;
  openToolbarSlider(anchor, {
    label: "行高",
    value: current,
    min: TEXT_LINE_HEIGHT_MIN,
    max: TEXT_LINE_HEIGHT_MAX,
    step: TEXT_LINE_HEIGHT_STEP,
    unit: "",
    onChange: (value) => {
      item.lineHeight = Number(Number(value).toFixed(1));
      const el = itemEls.get(item.id);
      if (el) {
        syncItemElement(el, item);
        item.h = el.offsetHeight;
      }
    },
    onDone: () => {
      updateSelection();
      scheduleItemsSave();
    },
  });
}

export function setTextLineHeight(item, value) {
  if (!item || item.type !== "text") return;
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  item.lineHeight = Number(
    Math.min(TEXT_LINE_HEIGHT_MAX, Math.max(TEXT_LINE_HEIGHT_MIN, Math.round(n / TEXT_LINE_HEIGHT_STEP) * TEXT_LINE_HEIGHT_STEP)).toFixed(1),
  );
  const el = itemEls.get(item.id);
  if (el) {
    syncItemElement(el, item);
    item.h = el.offsetHeight;
  }
  updateSelection();
  scheduleItemsSave();
}


function setLineWidthLive(item, value) {
  item.lineWidth = Math.min(LINE_WIDTH_MAX, Math.max(LINE_WIDTH_MIN, Math.round(Number(value) || LINE_WIDTH_DEFAULT)));
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
}

function setArrowSizeLive(item, value) {
  item.arrowSize = Math.min(ARROW_SIZE_MAX, Math.max(ARROW_SIZE_MIN, Math.round(Number(value) || ARROW_SIZE_DEFAULT)));
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
}

function openToolbarLineWidthSlider(item, anchor) {
  openToolbarSlider(anchor, {
    label: "线宽",
    value: Number.isFinite(item.lineWidth) ? item.lineWidth : LINE_WIDTH_DEFAULT,
    min: LINE_WIDTH_MIN,
    max: LINE_WIDTH_MAX,
    step: 1,
    unit: "px",
    onChange: (value) => setLineWidthLive(item, value),
    onDone: scheduleItemsSave,
  });
}

function openToolbarArrowSizeSlider(item, anchor) {
  openToolbarSlider(anchor, {
    label: "箭头大小",
    value: Number.isFinite(item.arrowSize) ? item.arrowSize : ARROW_SIZE_DEFAULT,
    min: ARROW_SIZE_MIN,
    max: ARROW_SIZE_MAX,
    step: 1,
    unit: "px",
    onChange: (value) => setArrowSizeLive(item, value),
    onDone: scheduleItemsSave,
  });
}

/* 工具条「属性」：不弹全屏模态框，在悬浮条正下方弹一张小卡，点外面 / Esc / 再点按钮收起。
   内容口径和右键菜单的属性卡一致：类型说明、编号、坐标宽高、文字字数、磁盘路径。 */
let toolbarProps = null;

function closeToolbarProps() {
  if (!toolbarProps) return;
  const active = toolbarProps;
  toolbarProps = null;
  document.removeEventListener("pointerdown", active.onDocDown, true);
  document.removeEventListener("keydown", active.onKeyDown, true);
  document.removeEventListener("keydown", active.onDocKeyDown, true);
  document.removeEventListener("inspace:items-removed", active.onItemsRemoved);
  active.el.remove();
  document.dispatchEvent(new CustomEvent("inspace:single-toolbar-popup-closed"));
  active.resolve();
}

function openToolbarProps(item, anchor) {
  closeToolbarProps();
  return new Promise((resolve) => {
    const kind = PROP_KIND[item.type];
    const el = document.createElement("div");
    el.className = "canvas-single-props";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "属性");
    el.innerHTML = `
      <div class="canvas-single-props-head">
        <span class="canvas-single-props-title">属性</span>
      </div>
      <div class="canvas-single-props-kind">
        <span class="canvas-single-props-name"></span>
      </div>
      <div class="canvas-single-props-meta"></div>
      <div class="canvas-single-props-path" hidden></div>
      <div class="canvas-single-props-remark-row">
        <label class="canvas-single-props-remark-label">备注</label>
        <textarea class="canvas-single-props-remark" rows="2" maxlength="500" placeholder="添加备注…"></textarea>
      </div>`;
    el.querySelector(".canvas-single-props-name").textContent = kind?.name || item.type;
    const metaEl = el.querySelector(".canvas-single-props-meta");
    const liveItem = () => findItem(item.id);
    const addLine = (text) => {
      const line = document.createElement("div");
      line.textContent = text;
      metaEl.append(line);
    };
    if (Number.isFinite(item.seq) && item.seq > 0) addLine(`编号：#${item.seq}`);

    /* 坐标 / 宽高：数字双击原地变成输入框，输入合法数值立刻生效；Enter/失焦提交，Esc 还原 */
    const geoVals = {};
    const refreshGeometry = () => {
      if (!geoVals.x) return;
      const live = liveItem();
      if (!live) return;
      const liveEl = itemEls.get(live.id);
      if (!liveEl) return;
      const b = itemBounds(live, liveEl);
      geoVals.x.textContent = String(Math.round(b.x));
      geoVals.y.textContent = String(Math.round(b.y));
      geoVals.w.textContent = String(Math.round(b.w));
      geoVals.h.textContent = String(Math.round(b.h));
    };
    const applyGeo = (key, rawValue) => {
      const live = liveItem();
      if (!live) {
        closeToolbarProps();
        return;
      }
      if (live.type === "connector") return;
      const value = Math.round(Number(rawValue));
      if (!Number.isFinite(value)) return;
      if (live.locked) {
        showToast("这块已锁定，先解锁再挪位置");
        refreshGeometry();
        return;
      }
      let patch = null;
      if (live.type === "line" || live.type === "arrow") {
        const left = Math.min(live.x, live.x2);
        const top = Math.min(live.y, live.y2);
        if (key === "x") {
          const d = value - left;
          patch = { x: live.x + d, y: live.y, x2: live.x2 + d, y2: live.y2 };
        } else if (key === "y") {
          const d = value - top;
          patch = { x: live.x, y: live.y + d, x2: live.x2, y2: live.y2 + d };
        } else if (key === "w") {
          const w = Math.max(0, value);
          patch = { x2: live.x2 >= live.x ? live.x + w : live.x - w, y2: live.y2 };
        } else if (key === "h") {
          const h = Math.max(0, value);
          patch = { x2: live.x2, y2: live.y2 >= live.y ? live.y + h : live.y - h };
        }
      } else if (key === "x") {
        patch = { x: value };
      } else if (key === "y") {
        patch = { y: value };
      } else if (key === "w") {
        patch = { w: Math.max(1, value) };
      } else if (key === "h") {
        patch = { h: Math.max(1, value) };
      }
      if (!patch) return;
      Promise.resolve(agentUpdateBlock(live.id, patch))
        .then(() => refreshGeometry())
        .catch((err) => {
          showToast(String(err?.message || err));
          refreshGeometry();
        });
    };
    let editing = null;
    const startGeoEdit = (span, key) => {
      if (!liveItem()) {
        closeToolbarProps();
        return;
      }
      if (editing) editing.finish(true);
      const originalText = span.textContent;
      const input = document.createElement("input");
      input.type = "text";
      input.inputMode = "decimal";
      input.className = "canvas-props-input";
      input.value = originalText;
      input.setAttribute("aria-label", "编辑数值");
      span.style.display = "none";
      span.after(input);
      input.focus();
      input.select();
      const session = {
        input,
        span,
        done: false,
        finish(commit) {
          if (session.done) return;
          session.done = true;
          if (editing === session) editing = null;
          const text = input.value.trim();
          if (commit) {
            if (/^-?\d+(?:\.\d+)?$/.test(text)) applyGeo(key, text);
          } else if (/^-?\d+(?:\.\d+)?$/.test(originalText)) {
            applyGeo(key, originalText);
          }
          input.remove();
          span.style.display = "";
          refreshGeometry();
        },
      };
      editing = session;
      input.addEventListener("input", () => {
        const text = input.value.trim();
        if (/^-?\d+$/.test(text)) applyGeo(key, Number(text));
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          session.finish(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          session.finish(false);
        } else if (event.key === "Tab") {
          event.preventDefault();
          event.stopPropagation();
          session.finish(true);
        }
      });
      input.addEventListener("blur", () => session.finish(true));
    };
    if (item.type !== "connector") {
      const makeVal = (key) => {
        const span = document.createElement("span");
        span.className = "canvas-props-val";
        span.dataset.edit = key;
        span.title = "双击编辑";
        return span;
      };
      const posRow = document.createElement("div");
      posRow.className = "canvas-props-row";
      posRow.append("坐标：(");
      geoVals.x = makeVal("x");
      posRow.append(geoVals.x, ", ");
      geoVals.y = makeVal("y");
      posRow.append(geoVals.y, ")");
      metaEl.append(posRow);

      const sizeRow = document.createElement("div");
      sizeRow.className = "canvas-props-row";
      sizeRow.append("宽高：");
      geoVals.w = makeVal("w");
      sizeRow.append(geoVals.w, " × ");
      geoVals.h = makeVal("h");
      sizeRow.append(geoVals.h);
      metaEl.append(sizeRow);

      refreshGeometry();
      metaEl.querySelectorAll(".canvas-props-val").forEach((span) => {
        /* 拦掉双击的原生文本选中和悬停菜单，只走我们自己的原地编辑 */
        span.addEventListener("mousedown", (event) => event.preventDefault());
        span.addEventListener("selectstart", (event) => event.preventDefault());
        span.addEventListener("dblclick", (event) => {
          event.preventDefault();
          event.stopPropagation();
          startGeoEdit(span, span.dataset.edit);
        });
      });
    }
    if (item.type === "text") {
      const plain = String(item.text || "").replace(/\s+/g, "");
      addLine(`字数：${[...plain].length}`);
    }
    if (!metaEl.children.length) metaEl.hidden = true;
    const path = PROP_PATH_TYPES.has(item.type)
      ? absolutePathOf(item, current?.meta.path || "")
      : "";
    if (path) {
      const pathEl = el.querySelector(".canvas-single-props-path");
      pathEl.textContent = path;
      pathEl.hidden = false;
    }
    /* 备注：随输随存，失焦时去掉首尾空白 */
    const remark = el.querySelector(".canvas-single-props-remark");
    remark.value = item.remark || "";
    /* 备注框定高起步，内容多了往下长，到上限后内部滚动；不开放手动拖拽改高 */
    const REMARK_MAX_HEIGHT = 160;
    const fitRemark = () => {
      remark.style.height = "auto";
      const next = Math.min(remark.scrollHeight + 2, REMARK_MAX_HEIGHT);
      remark.style.height = `${next}px`;
      remark.style.overflowY = remark.scrollHeight + 2 > REMARK_MAX_HEIGHT ? "auto" : "hidden";
    };
    const saveRemark = (raw) => {
      const live = liveItem();
      if (!live) {
        closeToolbarProps();
        return;
      }
      if (String(raw).trim()) live.remark = String(raw).slice(0, 500);
      else delete live.remark;
      scheduleItemsSave();
    };
    remark.addEventListener("input", () => {
      fitRemark();
      saveRemark(remark.value);
    });
    remark.addEventListener("blur", () => {
      const trimmed = remark.value.trim();
      if (trimmed !== remark.value) {
        remark.value = trimmed;
        saveRemark(trimmed);
      }
      fitRemark();
    });
    remark.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        remark.blur();
      }
    });
    const onDocDown = (event) => {
      if (event.composedPath().includes(el)) return;
      closeToolbarProps();
    };
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      /* 正在输入框/备注里按 Esc 交给字段自己处理（数值还原、备注失焦），不关整个弹层 */
      if (event.target?.closest?.(".canvas-single-props") && event.target.matches?.("input, textarea")) return;
      event.preventDefault();
      event.stopPropagation();
      closeToolbarProps();
    };
    const onItemsRemoved = (event) => {
      const ids = event.detail?.ids;
      if (Array.isArray(ids) && ids.includes(item.id)) closeToolbarProps();
    };
    const onDocKeyDown = (event) => {
      /* 弹框开着时按 Delete/Backspace 要去删这块了（可能先弹确认框）：先把弹框收起 */
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (event.target?.matches?.("input, textarea")) return;
      closeToolbarProps();
    };
    document.body.append(el);
    fitRemark();
    const rect = el.getBoundingClientRect();
    const left = Math.round(anchor.left + anchor.width / 2 - rect.width / 2);
    el.style.left = `${Math.max(8, Math.min(window.innerWidth - rect.width - 8, left))}px`;
    el.style.top = `${Math.max(8, Math.min(window.innerHeight - rect.height - 8, toolbarMenuTop(anchor)))}px`;
    document.addEventListener("pointerdown", onDocDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keydown", onDocKeyDown, true);
    document.addEventListener("inspace:items-removed", onItemsRemoved);
    toolbarProps = { el, onDocDown, onKeyDown, onDocKeyDown, onItemsRemoved, resolve };
  });
}

/* 工具条「对齐」：单层双行卡片弹层（水平一排 / 垂直一排，各 3 张 SVG 示意小卡）。
   和类型/层级卡片同一套视觉；点某个选项立即生效，但弹层不自动收起——
   对齐经常要连续调水平和垂直两轴，点外面 / Esc / 再点按钮才收起。 */
let toolbarAlign = null;
let toolbarAlignItem = null;

function closeToolbarAlign() {
  if (!toolbarAlign) return;
  const active = toolbarAlign;
  toolbarAlign = null;
  toolbarAlignItem = null;
  document.removeEventListener("pointerdown", active.onDocDown, true);
  document.removeEventListener("keydown", active.onKeyDown, true);
  active.el.remove();
  document.dispatchEvent(new CustomEvent("inspace:single-toolbar-popup-closed"));
}

/* 对齐示意 SVG：一个小圆角框 + 两行文字，按水平/垂直位置摆放（32×28 画布） */
function textAlignArt(h, v) {
  const lineH = 2.4;
  const gap = 2.4;
  const totalH = lineH * 2 + gap;
  const x = h === "left" ? 7 : h === "center" ? 10 : 13;
  const y = v === "top" ? 6 : v === "middle" ? (28 - totalH) / 2 : 26 - 4 - totalH;
  return (
    '<svg viewBox="0 0 32 28" aria-hidden="true">' +
    '<rect x="3" y="2" width="26" height="24" rx="4.5" fill="none" stroke="currentColor" stroke-width="1.4" opacity=".45"/>' +
    `<rect x="${x}" y="${y}" width="12" height="${lineH}" rx="1.2" fill="currentColor"/>` +
    `<rect x="${x}" y="${y + lineH + gap}" width="12" height="${lineH}" rx="1.2" fill="currentColor"/>` +
    "</svg>"
  );
}

const ALIGN_CHECK_SVG =
  '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2.6 6.2 2.2 2.2 4.6-4.8"/></svg>';

function syncToolbarAlign() {
  if (!toolbarAlign || !toolbarAlignItem) return;
  const h = toolbarAlignItem.align || "left";
  const v = toolbarAlignItem.vAlign || "top";
  for (const btn of toolbarAlign.el.querySelectorAll(".canvas-single-align-card")) {
    const axis = btn.dataset.axis;
    const value = btn.dataset.value;
    const on = axis === "h" ? value === h : value === v;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-pressed", String(on));
  }
}

function openToolbarAlignMenu(item, anchor) {
  closeToolbarAlign();
  const el = document.createElement("div");
  el.className = "canvas-single-align";
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", "对齐");
  const row = (axis, axisLabel, list, artOf) =>
    `<div class="canvas-single-align-row">` +
    `<span class="canvas-single-align-axis">${axisLabel}</span>` +
    `<div class="canvas-single-align-cards">` +
    list
      .map(
        ([value, label]) =>
          `<button type="button" class="canvas-single-align-card" data-axis="${axis}" data-value="${value}" aria-pressed="false">` +
          `${artOf(value)}` +
          `<span class="canvas-single-align-name">${label}</span>` +
          `<span class="canvas-single-align-check" aria-hidden="true">${ALIGN_CHECK_SVG}</span>` +
          `</button>`,
      )
      .join("") +
    `</div></div>`;
  el.innerHTML =
    row("h", "水平", TEXT_ALIGN_H, (v) => textAlignArt(v, "middle")) +
    row("v", "垂直", TEXT_ALIGN_V, (v) => textAlignArt("center", v));

  for (const btn of el.querySelectorAll(".canvas-single-align-card")) {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      const axis = btn.dataset.axis;
      const value = btn.dataset.value;
      setTextAlign(item, axis === "h" ? "align" : "vAlign", value);
      /* 点完不收起：更新选中态即可，方便紧接着调另一轴 */
      syncToolbarAlign();
    });
  }

  const onDocDown = (event) => {
    if (event.composedPath().includes(el)) return;
    closeToolbarAlign();
  };
  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeToolbarAlign();
  };

  document.body.append(el);
  toolbarAlign = { el, onDocDown, onKeyDown };
  toolbarAlignItem = item;
  syncToolbarAlign();
  const rect = el.getBoundingClientRect();
  const left = Math.round(anchor.left + anchor.width / 2 - rect.width / 2);
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - rect.width - 8, left))}px`;
  el.style.top = `${Math.max(8, Math.min(window.innerHeight - rect.height - 8, toolbarMenuTop(anchor)))}px`;
  document.addEventListener("pointerdown", onDocDown, true);
  document.addEventListener("keydown", onKeyDown, true);
}


/* 音乐面板的三个文字字段：右键菜单和单选工具条共用同一套弹框与落库 */
const AUDIO_FIELDS = [
  ["title", "修改歌名…"],
  ["artist", "修改歌手…"],
  ["category", "修改分类…"],
];

async function promptAudioField(item, field) {
  const prompts = {
    title: ["歌名", "留空就用文件名"],
    artist: ["歌手", "填歌手或表演者"],
    category: ["音乐分类", "例如 古典 / 电子 / 工作"],
  };
  const [title, hint] = prompts[field] || prompts.title;
  const next = await promptDialog({
    title,
    label: hint,
    value: String(item[field] || ""),
    okText: "确定",
    dismissible: false,
  });
  if (next === null) return;
  if (field === "title" && String(next).trim()) item.title = String(next).trim();
  else if (field === "title") delete item.title;
  else item[field] = String(next).trim();
  refreshFileBlock(item);
  scheduleItemsSave();
}

/* 公众号 / 头条文章：显示名 = 封面大字 */
async function promptArticleName(item, rename) {
  const shown = String(item.title || "").trim()
    || String(item.name || "").replace(/\.[^.]+$/, "");
  const next = await promptDialog({
    title: "设置名称",
    label: "文章封面上显示的名字，留空就用文件名",
    value: shown,
    okText: "确定",
    dismissible: false,
  });
  if (next === null) return;
  void rename(item, String(next).trim());
}

/* 图标表达「当前状态」（和多选条同一口径）：未锁显示打开的锁、已锁显示合上的锁；
   悬停提示说「点了会做什么」——未锁提示锁定、已锁提示解锁。 */
function singleLockAction(item) {
  return item.locked
    ? { id: "unlock", label: "解锁", icon: "lock", run: () => setLocked(item, false) }
    : { id: "lock", label: "锁定", icon: "unlock", run: () => setLocked(item, true) };
}

function singleLayerAction(item) {
  return {
    id: "layer",
    label: "层级",
    icon: "layers",
    popup: true,
    run: (anchor) => toolbarAnchorMenu(anchor, layerMenuItems(item)),
  };
}

function singleDeleteAction(item) {
  return {
    id: "delete",
    label: "删除",
    icon: "trash",
    danger: true,
    popup: true,
    /* 返回 Promise：确认框开着的这段时间按钮保持「已打开」悬浮态，确认/取消后自动收回 */
    run: () => deleteItems([item.id]),
  };
}

/* ---------- 工具条封面画廊（文件 / 电子书 / 视频 的「设置封面」） ----------
   复用右键「设置封面」的同一块面板，点按钮就弹在浮条下面，点外面 / Esc 收起。 */
let toolbarCover = null;

function closeToolbarCover() {
  if (!toolbarCover) return;
  const active = toolbarCover;
  toolbarCover = null;
  document.removeEventListener("pointerdown", active.onDocDown, true);
  document.removeEventListener("keydown", active.onKeyDown, true);
  active.el.remove();
  document.dispatchEvent(new CustomEvent("inspace:single-toolbar-popup-closed"));
}

function openToolbarCover(item, anchor) {
  closeToolbarCover();
  const gallery = coverGalleryEntry(item)?.coverGallery;
  if (!gallery) return;
  const el = document.createElement("div");
  el.className = "ctx-menu ctx-tools canvas-single-cover";
  el.append(createCoverPanel({ ...gallery, onChange: () => {} }).el);
  document.body.append(el);
  const rect = el.getBoundingClientRect();
  const left = Math.round(anchor.left + anchor.width / 2 - rect.width / 2);
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - rect.width - 8, left))}px`;
  el.style.top = `${Math.max(8, Math.min(window.innerHeight - rect.height - 8, toolbarMenuTop(anchor)))}px`;
  const onDocDown = (event) => {
    if (event.composedPath().includes(el)) return;
    closeToolbarCover();
  };
  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeToolbarCover();
  };
  document.addEventListener("pointerdown", onDocDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  toolbarCover = { el, onDocDown, onKeyDown };
}

/* ---------- 文件面板风格（果冻便签 4 款 + 编辑杂志 4 款） ----------
   单选浮条、右键菜单、多选样式共用同一个目录；这里只负责单块浮条下的选款弹层，
   点缩略图立刻换风格、圆角一起套用，弹层保持打开方便连续比对。 */
let toolbarFileStyle = null;

function applyFilePanelStyleChoice(item, styleId) {
  const live = findItem(item.id) || item;
  setFilePanelStyle(live, styleId);
  const el = itemEls.get(live.id);
  if (el) syncItemElement(el, live);
  scheduleItemsSave();
  updateSelection();
}

function closeToolbarFileStyle() {
  if (!toolbarFileStyle) return;
  const active = toolbarFileStyle;
  toolbarFileStyle = null;
  document.removeEventListener("pointerdown", active.onDocDown, true);
  document.removeEventListener("keydown", active.onKeyDown, true);
  active.el.remove();
  document.dispatchEvent(new CustomEvent("inspace:single-toolbar-popup-closed"));
}

function filePanelStylePopupHtml(item) {
  const current = filePanelStyleOf(item);
  const groups = FILE_PANEL_FAMILIES.map((family) => {
    const cards = filePanelStylesOfFamily(family.id).map((style) => {
      const on = current.id === style.id;
      return `<button type="button" class="fp-sp-card${on ? " is-active" : ""}" data-fp-style="${style.id}" aria-pressed="${on}" title="${style.label} · ${style.hint}">
        <span class="fp-sp-thumb-wrap">${filePanelStyleThumbHtml(style)}</span>
        <span class="fp-sp-name">${style.label}</span>
      </button>`;
    }).join("");
    return `<section class="fp-sp-group">
      <div class="fp-sp-title"><b>${family.label}</b><span>${family.hint}</span></div>
      <div class="fp-sp-grid">${cards}</div>
    </section>`;
  }).join("");
  return `<div class="fp-sp-head"><b>面板风格</b><span>当前：<em data-fp-style-now>${current.label}</em></span></div>${groups}`;
}

function openToolbarFileStyle(item, anchor) {
  closeToolbarFileStyle();
  const live = findItem(item.id) || item;
  const el = document.createElement("div");
  el.className = "ctx-menu ctx-tools canvas-fp-style-pop";
  el.innerHTML = filePanelStylePopupHtml(live);
  document.body.append(el);
  const rect = el.getBoundingClientRect();
  const left = Math.round(anchor.left + anchor.width / 2 - rect.width / 2);
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - rect.width - 8, left))}px`;
  el.style.top = `${Math.max(8, Math.min(window.innerHeight - rect.height - 8, toolbarMenuTop(anchor)))}px`;
  el.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-fp-style]");
    if (!button) return;
    const styleId = button.dataset.fpStyle;
    applyFilePanelStyleChoice(item, styleId);
    for (const card of el.querySelectorAll("[data-fp-style]")) {
      const on = card.dataset.fpStyle === styleId;
      card.classList.toggle("is-active", on);
      card.setAttribute("aria-pressed", String(on));
    }
    const style = FILE_PANEL_STYLES.find((entry) => entry.id === styleId);
    const now = el.querySelector("[data-fp-style-now]");
    if (now && style) now.textContent = style.label;
  });
  const onDocDown = (event) => {
    if (event.composedPath().includes(el)) return;
    closeToolbarFileStyle();
  };
  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeToolbarFileStyle();
  };
  document.addEventListener("pointerdown", onDocDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  toolbarFileStyle = { el, onDocDown, onKeyDown };
}

/* ---------- 单选工具条动作构件：把各类型右键菜单里的功能翻成圆钮 ---------- */

/* 工具条按钮的弹层（菜单 / 取色盘 / 滑条 / 属性卡 / 封面画廊）有哪个开着就收起哪个。
   同一个按钮再点一下时用它收掉功能框，不再重新打开。 */
export function closeSingleToolbarPopup() {
  let closed = false;
  if (isMenuOpen()) {
    closeMenu();
    closed = true;
  }
  if (document.querySelector(".color-pop")) {
    closeColorPicker(true);
    closed = true;
  }
  if (toolbarSlider) {
    closeToolbarSlider(true);
    closed = true;
  }
  if (toolbarProps) {
    closeToolbarProps();
    closed = true;
  }
  if (toolbarAlign) {
    closeToolbarAlign();
    closed = true;
  }
  if (toolbarCover) {
    closeToolbarCover();
    closed = true;
  }
  if (toolbarFileStyle) {
    closeToolbarFileStyle();
    closed = true;
  }
  return closed;
}

function singleCopyAction(item) {
  return {
    id: "copy",
    label: "复制",
    icon: "copy",
    /* 与右键「复制」同一口径：正文有选区就复制文字，否则复制整块 */
    run: () => {
      const text = bodySelectionText(itemBodyEl(item));
      if (text) copyBodySelectionText(text);
      else copyItems([item.id]);
    },
  };
}

function singlePropsAction(item) {
  if (!PROP_KIND[item.type]) return null;
  return {
    id: "props",
    label: "属性",
    icon: "info",
    popup: true,
    /* 小卡弹在悬浮条下面，关闭时 Promise 结束并收回按钮的已打开态 */
    run: (anchor) => openToolbarProps(item, anchor),
  };
}

function singleViewAction(item) {
  const read = readerEntry(item);
  return read ? { id: "view", label: read.label, icon: "eye", run: read.onClick } : null;
}

function singlePresetAction(item, presets, withInk) {
  return {
    id: "presetStyles",
    label: "预制样式",
    icon: "presets",
    popup: true,
    run: (anchor) =>
      toolbarAnchorMenu(anchor, [themeGrid(item, presets, withInk)], { label: "预制样式" }),
  };
}

function singleBackgroundAction(item) {
  return {
    id: "backgroundColor",
    label: "背景",
    icon: "background",
    popup: true,
    run: (anchor) => toolbarColor(item, "fillColor", anchor, { allowGradient: true }),
  };
}

function singleBorderColorAction(item) {
  return {
    id: "borderColor",
    label: "边框颜色",
    icon: "borderColor",
    popup: true,
    run: (anchor) => toolbarColor(item, "borderColor", anchor, { allowGradient: true }),
  };
}

function singleBorderWidthAction(item) {
  return {
    id: "borderWidth",
    label: "边框宽度",
    icon: "borderWidth",
    popup: true,
    run: (anchor) => openToolbarBorderWidthSlider(item, anchor),
  };
}

function singleRadiusAction(item) {
  return {
    id: "radius",
    label: "圆角",
    icon: "radius",
    popup: true,
    run: (anchor) => openToolbarRadiusSlider(item, anchor),
  };
}

function singleSaveAsAction(item) {
  const save = imageSaveAsEntry(item);
  if (!save) return null;
  return { id: "saveAs", label: save.label, icon: "download", run: save.onClick };
}

/* 在文件夹中显示 / 选择其他软件打开：和右键菜单同一套 revealTarget 条件 */
function singleRevealActions(item) {
  const actions = [];
  const reveal = revealTarget(item);
  if (!reveal) return actions;
  actions.push({
    id: "reveal",
    label: "在文件夹中显示",
    icon: "folder",
    run: () => revealFileBlock(item),
  });
  if (reveal.rel && current && item.type !== "wxarticle" && item.type !== "ttarticle") {
    const { rel, linked } = reveal;
    actions.push({
      id: "openWith",
      label: "选择其他软件打开",
      icon: "openApp",
      run: () => {
        store.openCanvasFile(current.meta.id, rel, linked).catch(showError);
      },
    });
  }
  return actions;
}

function singleFileStyleAction(item) {
  return {
    id: "panelStyle",
    label: "面板风格",
    icon: "presets",
    popup: true,
    run: (anchor) => openToolbarFileStyle(item, anchor),
  };
}

function singleCoverAction(item) {
  return {
    id: "cover",
    label: "设置封面",
    icon: "cover",
    popup: true,
    run: (anchor) => openToolbarCover(item, anchor),
  };
}

function singleCoverLabelAction(item, field) {
  const entry = coverLabelEntry(item, field);
  if (!entry) return null;
  return {
    id: field === "title" ? "editTitle" : "editAuthor",
    label: entry.label,
    icon: "pencil",
    popup: true,
    run: () => entry.onClick(),
  };
}

function singleSetNameAction(item) {
  const entry = setNameEntry(item);
  return {
    id: "setName",
    label: entry.label,
    icon: "pencil",
    popup: true,
    run: () => entry.onClick(),
  };
}

/* 通用尾组：复制 / 层级 / 锁定 / 更多 / 属性 */
function singleCommonGroup(item, { copy = true } = {}) {
  const group = [];
  if (copy) group.push(singleCopyAction(item));
  group.push(singleLayerAction(item), singleLockAction(item));
  const props = singlePropsAction(item);
  if (props) group.push(props);
  return group;
}

/* 拼装：专属动作 → 额外分组（如样式）→ 文件入口 → 通用组 → 删除 */
function finishToolbar(item, specific, { copy = true, access = true, extra = [] } = {}) {
  const groups = [];
  if (specific.length) groups.push(specific);
  for (const group of extra) {
    if (group.length) groups.push(group);
  }
  if (access) {
    const reveal = singleRevealActions(item);
    if (reveal.length) groups.push(reveal);
  }
  const common = singleCommonGroup(item, { copy });
  if (common.length) groups.push(common);
  groups.push([singleDeleteAction(item)]);
  return groups;
}

/* 连线：线色 / 线型 / 箭头 / 折点 + 更多 / 属性 + 删除（与右键连线菜单同功能） */
function connectorToolbarGroups(item) {
  const style = [
    {
      id: "lineColor",
      label: "线条颜色",
      icon: "palette",
      popup: true,
      run: (anchor) => toolbarColor(item, "color", anchor, { allowGradient: true }),
    },
    {
      id: "lineShape",
      label: "线型",
      icon: "lineShape",
      popup: true,
      run: (anchor) =>
        toolbarAnchorMenu(
          anchor,
          CONNECTOR_SHAPES.map(([value, label]) => ({
            label,
            checked: item.shape === value,
            onClick: () => setConnectorProp(item, "shape", value),
          })),
          { label: "线型" },
        ),
    },
    {
      id: "lineArrow",
      label: "箭头",
      icon: "arrowHead",
      popup: true,
      run: (anchor) =>
        toolbarAnchorMenu(
          anchor,
          CONNECTOR_ARROWS.map(([value, label]) => ({
            label,
            checked: item.arrow === value,
            onClick: () => setConnectorProp(item, "arrow", value),
          })),
          { label: "箭头" },
        ),
    },
    {
      id: "bend",
      label: item.bend ? "关闭折点" : "打开折点",
      icon: "bend",
      run: () => setConnectorBend(item, !item.bend),
    },
  ];
  const common = [];
  const props = singlePropsAction(item);
  if (props) common.push(props);
  return [style, common, [singleDeleteAction(item)]];
}

/* 矩形 / 椭圆：右键菜单里的样式与结构项尽量全放到工具条上：
   样式（预制样式 / 边框颜色 / 边框宽度 / 圆角 / 背景）→ 结构（类型 / 落图 / 层级）
   → 常用（复制 / 锁定 / 更多 / 属性）→ 删除。 */
function shapeToolbarGroups(item) {
  const isRect = item.type === "rect";
  const styleGroup = [
    {
      id: "presetStyles",
      label: "预制样式",
      icon: "presets",
      popup: true,
      run: (anchor) =>
        toolbarAnchorMenu(anchor, [themeGrid(item, isRect ? SHAPE_THEME_PRESETS : ELLIPSE_THEME_PRESETS, false)], {
          label: "预制样式",
        }),
    },
    {
      id: "borderColor",
      label: "边框颜色",
      icon: "borderColor",
      popup: true,
      run: (anchor) => toolbarColor(item, "borderColor", anchor, { allowGradient: true }),
    },
    {
      id: "borderWidth",
      label: "边框宽度",
      icon: "borderWidth",
      popup: true,
      run: (anchor) => openToolbarBorderWidthSlider(item, anchor),
    },
  ];
  if (isRect) {
    styleGroup.push({
      id: "radius",
      label: "圆角",
      icon: "radius",
      popup: true,
      run: (anchor) => openToolbarRadiusSlider(item, anchor),
    });
  }
  styleGroup.push({
    id: "backgroundColor",
    label: "背景",
    icon: "background",
    popup: true,
    run: (anchor) => toolbarColor(item, "fillColor", anchor, { allowGradient: true }),
  });

  const structureGroup = [];
  if (isRect) {
    structureGroup.push(
      {
        id: "type",
        label: "类型",
        icon: "type",
        popup: true,
        run: (anchor) => toolbarAnchorMenu(anchor, [typeCardsEntry(item)]),
      },
      {
        id: "dropImage",
        label: "落图",
        icon: "dropImage",
        run: () => void dropRegionImage(item.id),
      },
    );
  }
  structureGroup.push(singleLayerAction(item));

  return [
    styleGroup,
    structureGroup,
    [
      { id: "copy", label: "复制", icon: "copy", run: () => copyItems([item.id]) },
      singleLockAction(item),
      {
        id: "props",
        label: "属性",
        icon: "info",
        popup: true,
        /* 小卡弹在悬浮条下面，关闭时 Promise 结束并收回按钮的已打开态 */
        run: (anchor) => openToolbarProps(item, anchor),
      },
    ],
    [singleDeleteAction(item)],
  ];
}

export function singleToolbarGroups(item) {
  if (!item) return [];
  if (item.type === "rect" || item.type === "ellipse") return shapeToolbarGroups(item);
  if (item.type === "connector") return connectorToolbarGroups(item);
  const specific = [];
  const view = singleViewAction(item);
  if (view) specific.push(view);
  switch (item.type) {
    case "text": {
      /* 第一组：文字本身的样式（预设、颜色、字号、字形、行高、对齐）；
         第二组：文字块的外框（底色、边框色、边框宽度、圆角）。 */
      const textStyle = [
        singlePresetAction(item, TEXT_THEME_PRESETS, true),
        {
          id: "textColor",
          label: "文字颜色",
          icon: "palette",
          popup: true,
          run: (anchor) => toolbarColor(item, "color", anchor),
        },
        {
          id: "fontSize",
          label: "字号",
          icon: "fontSize",
          popup: true,
          run: (anchor) => openToolbarFontSizeSlider(item, anchor),
        },
        {
          id: "bold",
          label: "粗体",
          icon: "bold",
          active: item.bold === true,
          run: () => setTextFlag(item, "bold"),
        },
        {
          id: "italic",
          label: "斜体",
          icon: "italic",
          active: item.italic === true,
          run: () => setTextFlag(item, "italic"),
        },
        {
          id: "underline",
          label: "下划线",
          icon: "underline",
          active: item.underline === true,
          run: () => setTextFlag(item, "underline"),
        },
        {
          id: "strike",
          label: "删除线",
          icon: "strike",
          active: item.strike === true,
          run: () => setTextFlag(item, "strike"),
        },
        {
          id: "lineHeight",
          label: "行高",
          icon: "lineHeight",
          popup: true,
          run: (anchor) => openToolbarLineHeightSlider(item, anchor),
        },
        {
          id: "align",
          label: "对齐",
          icon: "align",
          popup: true,
          run: (anchor) => openToolbarAlignMenu(item, anchor),
        },
      ];
      const textBox = [
        singleBackgroundAction(item),
        singleBorderColorAction(item),
        singleBorderWidthAction(item),
        singleRadiusAction(item),
      ];
      return finishToolbar(item, textStyle, { extra: [textBox] });
    }

    case "image": {
      specific.push(
        {
          id: "copyImage",
          label: "复制图片",
          icon: "copyImage",
          run: () => void copyImageToClipboard(item),
        },
        {
          id: "copyPanel",
          label: "复制面板",
          icon: "copy",
          run: () => copyItems([item.id]),
        },
      );
      const save = singleSaveAsAction(item);
      if (save) specific.push(save);
      return finishToolbar(item, specific, {
        copy: false,
        extra: [
          [singleBorderColorAction(item), singleBorderWidthAction(item), singleRadiusAction(item)],
        ],
      });
    }

    case "audio":
      specific.push(
        {
          id: "player",
          label: "播放器",
          icon: "play",
          run: () => {
            void store.openMusicPlayer().catch((e) => showToast(String(e?.message || e)));
          },
        },
        {
          id: "renameTitle",
          label: "修改歌名…",
          icon: "pencil",
          popup: true,
          run: () => promptAudioField(item, "title"),
        },
        {
          id: "editArtist",
          label: "修改歌手…",
          icon: "pencil",
          popup: true,
          run: () => promptAudioField(item, "artist"),
        },
        {
          id: "editCategory",
          label: "修改分类…",
          icon: "pencil",
          popup: true,
          run: () => promptAudioField(item, "category"),
        },
        singleRadiusAction(item),
        singleBackgroundAction(item),
      );
      return finishToolbar(item, specific);

    case "video":
      specific.push(
        {
          id: "play",
          label: "播放",
          icon: "play",
          run: () => {
            if (!item.src || !current) return;
            void openVideoWindow(item, current.meta.id);
          },
        },
        singleRadiusAction(item),
        singleCoverAction(item),
        {
          id: "setName",
          label: "设置名称…",
          icon: "pencil",
          popup: true,
          run: () => promptVideoName(item),
        },
      );
      return finishToolbar(item, specific);

    case "line":
    case "arrow": {
      specific.push(
        {
          id: "lineType",
          label: "类型",
          icon: "type",
          popup: true,
          run: (anchor) => toolbarAnchorMenu(anchor, [lineTypeCardsEntry(item)]),
        },
        {
          id: "lineColor",
          label: "线条颜色",
          icon: "palette",
          popup: true,
          run: (anchor) => toolbarColor(item, "borderColor", anchor, { allowGradient: true }),
        },
        {
          id: "lineWidth",
          label: "线宽",
          icon: "lineWidth",
          popup: true,
          run: (anchor) => openToolbarLineWidthSlider(item, anchor),
        },
      );
      if (item.type === "arrow") {
        specific.push({
          id: "arrowSize",
          label: "箭头大小",
          icon: "arrowSize",
          popup: true,
          run: (anchor) => openToolbarArrowSizeSlider(item, anchor),
        });
      }
      return finishToolbar(item, specific, { access: false });
    }

    case "chart":
      specific.push(
        {
          id: "editSource",
          label: "编辑源码",
          icon: "pencil",
          run: () => startChartEdit(item.id),
        },
        {
          id: "dropImage",
          label: "落图",
          icon: "dropImage",
          run: () => void placeChartImage(item.id),
        },
        {
          id: "chartStyle",
          label: "配色",
          icon: "palette",
          popup: true,
          run: (anchor) =>
            toolbarAnchorMenu(
              anchor,
              CHART_STYLES.map(([id, label]) => ({
                label,
                swatch: chartStyleSwatchColor(id),
                checked: (item.chartStyle || "follow") === id,
                onClick: () => setChartStyle(item, id),
              })),
              { label: "配色" },
            ),
        },
        {
          id: "chartType",
          label: "图表类型",
          icon: "chart",
          popup: true,
          run: (anchor) => {
            const sourceNow = String(item.source || "").trim();
            const templateNow = CHART_TEMPLATES.find((t) => t.source.trim() === sourceNow);
            toolbarAnchorMenu(
              anchor,
              CHART_TEMPLATES.map((t) => ({
                label: t.label,
                checked: Boolean(templateNow) && t.label === templateNow.label,
                onClick: () => applyChartTemplate(item, t.source),
              })),
              { label: "图表类型" },
            );
          },
        },
        singleBorderColorAction(item),
        singleBorderWidthAction(item),
        singleRadiusAction(item),
        singleBackgroundAction(item),
      );
      return finishToolbar(item, specific, { access: false });

    case "picture": {
      const editor = pictureEditorOf(item.id);
      specific.push(
        {
          id: "pictureEdit",
          label: "编辑",
          icon: "pencil",
          run: () => setPictureEditing(item.id, !pictureEditorOf(item.id).editing),
        },
        {
          id: "picturePen",
          label: "画笔",
          icon: "brush",
          popup: true,
          run: (anchor) => {
            const currentTool = pictureEditorOf(item.id).tool;
            toolbarAnchorMenu(
              anchor,
              Object.entries(PICTURE_PEN_LABELS).map(([value, label]) => ({
                label,
                checked: currentTool === value,
                onClick: () => setPictureTool(item.id, value),
              })),
              { label: "画笔" },
            );
          },
        },
        {
          id: "pictureWidth",
          label: "笔宽",
          icon: "brushWidth",
          popup: true,
          run: (anchor) => {
            const currentSize = pictureEditorOf(item.id).size;
            toolbarAnchorMenu(
              anchor,
              PICTURE_WIDTH_STEPS.map((size) => ({
                label: `${size}`,
                checked: currentSize === size,
                trailing: `<svg viewBox="0 0 20 14" width="20" height="14" aria-hidden="true"><path d="M3 7h14" stroke="currentColor" stroke-width="${Math.min(size, 12)}" stroke-linecap="round"/></svg>`,
                onClick: () => {
                  pictureEditorOf(item.id).size = size;
                },
              })),
              { label: "笔宽" },
            );
          },
        },
        {
          id: "pictureEraser",
          label: "橡皮",
          icon: "eraser",
          run: () => setPictureTool(item.id, "eraser"),
        },
        {
          id: "inkColor",
          label: "墨色",
          icon: "palette",
          popup: true,
          run: (anchor) =>
            toolbarColorPicker(anchor, {
              value: pictureEditorOf(item.id).color,
              seed: PICTURE_INK_COLORS[0],
              presets: PICTURE_INK_COLORS,
              allowAlpha: false,
              allowGradient: false,
              onChange: (color) => {
                if (color) pictureEditorOf(item.id).color = color;
              },
              onDone: () => {},
            }),
        },
        {
          id: "paperColor",
          label: "纸色",
          icon: "background",
          popup: true,
          run: (anchor) =>
            toolbarColorPicker(anchor, {
              value: findItem(item.id)?.paperColor || "",
              seed: "#ffffff",
              presets: PRESETS,
              allowAlpha: true,
              allowGradient: false,
              onChange: (color) => applyPicturePaper(item.id, color),
              onDone: () => {},
            }),
        },
        {
          id: "pictureUndo",
          label: "撤销笔画",
          icon: "undoStroke",
          disabled: !editor.undo.length,
          run: () => pictureStepMove(item.id, "undo"),
        },
        {
          id: "pictureRedo",
          label: "重做笔画",
          icon: "redoStroke",
          disabled: !editor.redo.length,
          run: () => pictureStepMove(item.id, "redo"),
        },
        {
          id: "dropImage",
          label: "落图",
          icon: "dropImage",
          run: () => void exportPictureImage(item.id),
        },
      );
      return finishToolbar(item, specific, { access: false });
    }

    case "file": {
      specific.push(singleSetNameAction(item), singleFileStyleAction(item), singleRadiusAction(item));
      return finishToolbar(item, specific);
    }

    case "ebook":
      specific.push(
        ...[singleCoverLabelAction(item, "title"), singleCoverLabelAction(item, "author")].filter(Boolean),
        singleCoverAction(item),
        singleRadiusAction(item),
      );
      return finishToolbar(item, specific);

    case "wxarticle":
    case "ttarticle":
      specific.push(
        {
          id: "setName",
          label: "设置名称…",
          icon: "pencil",
          popup: true,
          run: () =>
            promptArticleName(item, item.type === "wxarticle" ? renameWxArticle : renameTtArticle),
        },
        singleRadiusAction(item),
      );
      return finishToolbar(item, specific);

    case "link":
      if (item.targetId) {
        specific.push({
          id: "follow",
          label: "立即跳转",
          icon: "jump",
          run: () => {
            void followLink(item.id);
          },
        });
      }
      specific.push(
        {
          id: "linkTarget",
          label: "设置跳转目标…",
          icon: "target",
          popup: true,
          run: (anchor) => {
            const x = Math.round(anchor.left + anchor.width / 2 - 140);
            void setLinkTargetFlow(item, x, toolbarMenuTop(anchor));
          },
        },
        singleRadiusAction(item),
        singleBackgroundAction(item),
        {
          id: "iconColor",
          label: "箭头颜色",
          icon: "palette",
          popup: true,
          run: (anchor) => toolbarColor(item, "iconColor", anchor),
        },
      );
      return finishToolbar(item, specific, { access: false });

    case "page":
      specific.push(
        {
          id: "renamePage",
          label: "重命名页…",
          icon: "pencil",
          popup: true,
          run: () => renamePageFlow(item),
        },
        {
          id: "pageRatio",
          label: "页面比例",
          icon: "ratio",
          popup: true,
          run: (anchor) =>
            toolbarAnchorMenu(
              anchor,
              Object.entries(PAGE_RATIOS).map(([value, preset]) => ({
                label: preset.label,
                checked: item.ratio === value,
                onClick: () => setPageRatio(item, value),
              })),
              { label: "页面比例" },
            ),
        },
        {
          id: "pageOrder",
          label: "设为第几页…",
          icon: "order",
          popup: true,
          run: () => setPageOrderFlow(item),
        },
      );
      return finishToolbar(item, specific, { access: false });

    case "gen": {
      const save = singleSaveAsAction(item);
      if (save) specific.push(save);
      return finishToolbar(item, specific, { access: false });
    }

    case "genvideo":
      return finishToolbar(item, specific, { access: false });

    default:
      return finishToolbar(item, specific);
  }
}

/* 属性卡：每块都能说清自己是什么、怎么用；落在磁盘上的那种再报绝对路径。
   路径整段可选中、长路径换行显示，不拿省略号把中间藏掉。 */
export const PROP_KIND = {
  text: { name: "文字", hint: "画布上的文字，双击就地编辑，可调字号、对齐与边框。" },
  rect: { name: "矩形", hint: "可设边框和底色的矩形，也能编成容器框住一组内容。" },
  ellipse: { name: "椭圆", hint: "可设边框和底色的椭圆。" },
  line: { name: "直线", hint: "按住 Shift 拖端点会吸到 45° 倍数。" },
  arrow: { name: "箭头", hint: "带箭头的线，按住 Shift 拖端点会吸到 45° 倍数。" },
  connector: { name: "连线", hint: "连接两块面板的线，可改线型、箭头和折点。" },
  picture: { name: "画面（矢量）", hint: "矢量画面：绘制指令、素材和手绘笔画都在这块里。" },
  chart: { name: "图表", hint: "用源码渲染的图表，可改配色、图表类型，也能落图成图片。" },
  gen: { name: "文生图", hint: "提示词 + 开始，出图参数也可以由 agent 设置。" },
  genvideo: { name: "文生视频", hint: "提示词 + 时长画幅 + 开始，出片后落图成视频块。" },
  page: { name: "提案页", hint: "提案页框：按页导出客户版 PDF / 网页。" },
  image: { name: "图片", hint: "静态图片，可双击看大图。" },
  audio: { name: "音乐", hint: "点击播放会加入独立播放器窗口的播放列表。" },
  video: { name: "视频", hint: "视频面板，可播放和全屏。" },
  file: { name: "文件", hint: "支持的面板双击查看，其他文件双击选择打开方式。" },
  ebook: { name: "电子书", hint: "分章阅读的电子书面板。" },
  wxarticle: { name: "公众号文章", hint: "一篇公众号文章，双击进全屏层阅读和编辑，阅读态即公众号预览。" },
  ttarticle: { name: "头条文章", hint: "一篇头条文章，双击进全屏层阅读和编辑，阅读态即头条移动端预览。" },
};

/* 真正落在磁盘上的面板才报路径：文字、图形、卡片这些没有自己的文件 */
export const PROP_PATH_TYPES = new Set(["image", "audio", "video", "file", "ebook", "wxarticle", "ttarticle"]);

export async function openItemProps(item) {
  if (!current || !PROP_KIND[item.type]) return;
  setModalOpen(true);
  await showPropsCard(item);
  setModalOpen(false);
}

export function showPropsCard(item) {
  const kind = PROP_KIND[item.type];
  const path = PROP_PATH_TYPES.has(item.type) ? absolutePathOf(item, current?.meta.path || "") : "";
  return new Promise((resolve) => {
    const mask = document.createElement("div");
    mask.className = "dialog-mask";
    mask.innerHTML = `
      <div class="dialog dialog-props" role="dialog" aria-modal="true">
        <p class="dialog-title">属性</p>
        <button class="dialog-close" type="button" aria-label="关闭">${CLOSE_X_SVG}</button>
        <p class="dialog-message props-kind"></p>
        <p class="dialog-message props-seq"></p>
        <p class="dialog-message props-geometry"></p>
        <p class="dialog-message props-count" hidden></p>
        <p class="dialog-message props-path" hidden></p>
      </div>
    `;
    const dialog = mask.querySelector(".dialog");
    const kindEl = mask.querySelector(".props-kind");
    const seqEl = mask.querySelector(".props-seq");
    const geometryEl = mask.querySelector(".props-geometry");
    const countEl = mask.querySelector(".props-count");
    const pathEl = mask.querySelector(".props-path");
    const closeBtn = mask.querySelector(".dialog-close");
    /* 类型名和这句说明排在同一行：名字加粗，说明用小一号的灰字 */
    const nameSpan = document.createElement("span");
    nameSpan.textContent = kind?.name || item.type;
    kindEl.append(nameSpan);
    if (kind?.hint) {
      const hintSpan = document.createElement("span");
      hintSpan.className = "props-hint-inline";
      hintSpan.textContent = `　${kind.hint}`;
      kindEl.append(hintSpan);
    }
    if (Number.isFinite(item.seq) && item.seq > 0) {
      seqEl.textContent = `编号：#${item.seq}`;
    } else {
      seqEl.hidden = true;
    }
    /* 坐标和宽高：量画面上的实际尺寸，文字块这类高度由 DOM 定的块也准 */
    if (item.type === "connector") {
      geometryEl.hidden = true;
    } else {
      const el = itemEls.get(item.id);
      const b = el ? itemBounds(item, el) : { x: item.x, y: item.y, w: item.w, h: item.h };
      geometryEl.innerHTML =
        `坐标：(${Math.round(b.x)}, ${Math.round(b.y)})<br>` +
        `宽高：${Math.round(b.w)} × ${Math.round(b.h)}`;
    }
    /* 字数只对文字块有意义：按字符数算，不含空白和换行，
       中文一个字算一个，emoji 这类代理对也当一个 */
    if (item.type === "text") {
      const plain = String(item.text || "").replace(/\s+/g, "");
      countEl.textContent = `字数：${[...plain].length}`;
      countEl.hidden = false;
    } else {
      countEl.hidden = true;
    }
    if (path) {
      pathEl.textContent = path;
      pathEl.hidden = false;
    }
    const finish = () => {
      document.removeEventListener("keydown", onKey, true);
      mask.remove();
      resolve();
    };
    const onKey = (e) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.stopPropagation();
        e.preventDefault();
        finish();
      }
    };
    closeBtn.addEventListener("click", finish);
    mask.addEventListener("pointerdown", (e) => {
      if (!dialog.contains(e.target)) finish();
    });
    document.body.append(mask);
    document.addEventListener("keydown", onKey, true);
    closeBtn.focus({ preventScroll: true });
  });
}

/* 层级动作的示意卡片：一摞错开的层 + 方向箭头，最前一张高亮。
   和「类型」卡片同一套样式，4 张开成 2×2；到顶/到底的方向置灰。 */
const LAYER_STACK_ART =
  '<rect x="5" y="21" width="23" height="11" rx="3" fill="currentColor" fill-opacity=".16"/>' +
  '<rect x="8.5" y="16" width="23" height="11" rx="3" fill="currentColor" fill-opacity=".34"/>' +
  '<rect x="12" y="11" width="23" height="11" rx="3" fill="currentColor" fill-opacity=".62"/>';
const LAYER_CARD_ART = {
  up: `<svg viewBox="0 0 50 40" aria-hidden="true">${LAYER_STACK_ART}<path d="M42.5 28V11M38 15.5L42.5 11L47 15.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  down: `<svg viewBox="0 0 50 40" aria-hidden="true">${LAYER_STACK_ART}<path d="M42.5 12V29M38 24.5L42.5 29L47 24.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  top: `<svg viewBox="0 0 50 40" aria-hidden="true">${LAYER_STACK_ART}<path d="M37.5 7H47.5M42.5 29V12M38 16.5L42.5 12L47 16.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  bottom: `<svg viewBox="0 0 50 40" aria-hidden="true">${LAYER_STACK_ART}<path d="M37.5 33H47.5M42.5 11V27M38 22.5L42.5 27L47 22.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

export function layerMenuItems(item) {
  /* 和 moveLayer 同一口径：按 z 排完看当前位置，到顶/到底的方向置灰点不动 */
  const blocks = current
    ? current.items
        .filter((entry) => entry.type !== "connector")
        .sort((a, b) => (a.z ?? 0) - (b.z ?? 0))
    : [];
  const index = blocks.indexOf(item);
  const atTop = index < 0 || index >= blocks.length - 1;
  const atBottom = index < 0 || index <= 0;
  return [
    {
      cards: [
        {
          label: "上一层",
          desc: "往前挪一层",
          art: LAYER_CARD_ART.up,
          disabled: atTop,
          onClick: () => moveLayer(item, 1),
        },
        {
          label: "下一层",
          desc: "往后挪一层",
          art: LAYER_CARD_ART.down,
          disabled: atBottom,
          onClick: () => moveLayer(item, -1),
        },
        {
          label: "最顶层",
          desc: "直接移到最上面",
          art: LAYER_CARD_ART.top,
          disabled: atTop,
          onClick: () => moveLayer(item, "top"),
        },
        {
          label: "最底层",
          desc: "直接移到最下面",
          art: LAYER_CARD_ART.bottom,
          disabled: atBottom,
          onClick: () => moveLayer(item, "bottom"),
        },
      ],
    },
  ];
}

/* 锁住就是这块先别动：位置、尺寸、正文、删除全挡住，只剩选中、右键和连线 */
export function setLocked(item, locked) {
  setLockedMany([item.id], locked);
}

export function setLockedMany(ids, locked) {
  /* 容器是一组：锁它就把它和框里的块一起锁，解锁同理。
     非容器只锁自己。展开放在这里，单选、多选、Ctrl+L 各条路行为一致。 */
  const all = new Set();
  for (const id of ids) {
    const item = findItem(id);
    if (!item || item.type === "connector") continue;
    all.add(item.id);
    if (isContainer(item)) {
      for (const member of ownedMembers(item, new Set(), true)) all.add(member.id);
    }
  }
  for (const id of all) {
    const item = findItem(id);
    if (!item || item.type === "connector") continue;
    item.locked = locked;
    const el = itemEls.get(item.id);
    if (el) syncItemElement(el, item);
    /* 画面块的锁还要收回十字光标：锁上的画不供笔 */
    if (item.type === "picture") refreshPictureChrome(item.id);
  }
  updateSelection();
  scheduleItemsSave();
}

export function moveLayer(item, dir) {
  if (!current) return;
  const blocks = current.items
    .filter((entry) => entry.type !== "connector")
    .sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
  const index = blocks.indexOf(item);
  if (index < 0) return;
  const target =
    dir === "top"
      ? blocks.length - 1
      : dir === "bottom"
        ? 0
        : Math.min(blocks.length - 1, Math.max(0, index + dir));
  if (target === index) return;
  blocks.splice(index, 1);
  blocks.splice(target, 0, item);
  blocks.forEach((entry, position) => {
    entry.z = position;
    const el = itemEls.get(entry.id);
    if (el) el.style.zIndex = String(position);
  });
  scheduleItemsSave();
}

export function openBlankMenu(x, y) {
  /* 空白处右键和标题栏工具按钮弹同一个工具清单，走同一套紧凑样式 */
  openMenu(x, y, toolMenuEntries(), { kind: "tools" });
}

export const FONT_SIZES = [12, 14, 16, 18, 20, 24, 32, 48, 64, 96, 128, 160, 200];
export const TEXT_LINE_HEIGHTS = [1, 1.2, 1.5, 1.8, 2, 2.5, 3];
export const TEXT_ALIGN_H = [
  ["left", "左对齐"],
  ["center", "居中"],
  ["right", "右对齐"],
];
export const TEXT_ALIGN_V = [
  ["top", "顶端"],
  ["middle", "居中"],
  ["bottom", "底端"],
];

export function fontSizeMenuItems(item, presets = FONT_SIZES) {
  const current = item.fontSize || presets[0];
  const sizes = presets.includes(current)
    ? presets
    : [...presets, current].sort((a, b) => a - b);
  return sizes.map((size) => ({
    label: `${size}px`,
    checked: size === current,
    onClick: () => setFontSize(item, size),
  }));
}

export function setFontSize(item, size) {
  item.fontSize = size;
  const el = itemEls.get(item.id);
  if (el) {
    syncItemElement(el, item);
    item.h = el.offsetHeight;
  }
  updateSelection();
  scheduleItemsSave();
}

export function setTextAlign(item, prop, value) {
  if (item[prop] === value) return;
  item[prop] = value;
  const el = itemEls.get(item.id);
  if (el) {
    syncItemElement(el, item);
    item.h = el.offsetHeight;
  }
  updateSelection();
  scheduleItemsSave();
}

/* 圆角按像素填，0 就是直角；CSS 会把超过半边的值自己收住，不用另外夹 */
export async function openRadiusDialog(item) {
  const value = await promptDialog({
    title: "圆角",
    label: "圆角半径（px，0 为直角）",
    value: String(Number.isFinite(item.radius) ? item.radius : 0),
    okText: "设置",
    validate: (text) => (/^\d{1,4}$/.test(text) ? null : "填 0 到 9999 的整数"),
  });
  if (value === null) return;
  item.radius = Number(value);
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
  scheduleItemsSave();
}

/* 边框宽度按像素填，0 就是不要边框 */
export async function openBorderWidthDialog(item) {
  const value = await promptDialog({
    title: "边框宽度",
    label: "边框宽度（px，0 为无边框）",
    value: String(Number.isFinite(item.borderWidth) ? item.borderWidth : BORDER_DEFAULT_WIDTH),
    okText: "设置",
    validate: (text) =>
      /^\d{1,2}$/.test(text) && Number(text) <= BORDER_MAX_WIDTH
        ? null
        : `填 0 到 ${BORDER_MAX_WIDTH} 的整数`,
  });
  if (value === null) return;
  item.borderWidth = Number(value);
  if (item.borderWidth > 0) ensureBorderVisible(item);
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
  scheduleItemsSave();
}

export const CONNECTOR_SHAPES = [
  ["elbow", "折线"],
  ["curve", "曲线"],
];

export const CONNECTOR_ARROWS = [
  ["none", "无"],
  ["end", "单向"],
  ["both", "双向"],
];

export function setConnectorProp(item, prop, value) {
  item[prop] = value;
  syncConnector(item);
  updateSelection();
  scheduleItemsSave();
}

export function applyColor(item, prop, color) {
  item[prop] = color;
  /* 文字块的边框随颜色开关：选了颜色才显示边框，选「透明」就去掉 */
  if (item.type === "text" && prop === "borderColor") {
    item.bordered = Boolean(color);
  }
  if (item.type === "connector") {
    syncConnector(item);
    return;
  }
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
}

/* ---------- 文字块配色预设（右键菜单顶部色卡，一键套用整套配色） ----------
   空串 = 跟随主题前景 / 透明底 / 无边框。字色、底色、边框一次设齐，
   比分别进三个子菜单调色快得多。 */
const TEXT_THEME_PRESETS = [
  { label: "全透明", color: "", fill: "", border: "" },
  { label: "黑字白底", color: "#1a1a1a", fill: "#ffffff", border: "" },
  { label: "白字黑底", color: "#ffffff", fill: "#1a1a1a", border: "" },
  { label: "黄便签", color: "#3a2f00", fill: "#fff4c2", border: "" },
  { label: "蓝底白字", color: "#ffffff", fill: "#2563eb", border: "" },
  { label: "红线稿", color: "#d92d20", fill: "", border: "" },
  { label: "绿便签", color: "#1a3a1a", fill: "#e3f5e1", border: "" },
  { label: "描边卡", color: "", fill: "", border: "#9a9a9a" },
];

/* 矩形/椭圆配色预设（没有字色，只有底色 + 边框 + 圆角）
   A 方案加渐变与圆角：八个概念按存在感递进——透明 → 白卡 → 雾面 →
   浅灰 → 暖黄 → 浅绿 → 墨黑 → 重点框。swatch 只影响色卡画法，不写进块数据；
   fill 直接写规范渐变串（和取色盘产出一致），radius 会随预设一起落到块上。 */
const SHAPE_THEME_PRESETS = [
  { label: "透明", color: "", fill: "", border: "", radius: 12, swatch: "transparent" },
  { label: "白卡", color: "", fill: "linear-gradient(135deg, #ffffff, #eef2f7)", border: "#d7dbe3", radius: 14, swatch: "soft" },
  { label: "雾面", color: "", fill: "linear-gradient(135deg, #f5f8fc, #e4eaf4)", border: "", radius: 16, swatch: "soft" },
  { label: "浅灰", color: "", fill: "linear-gradient(135deg, #f2f3f5, #dfe2e8)", border: "", radius: 16, swatch: "soft" },
  { label: "暖黄", color: "", fill: "linear-gradient(135deg, #fff9e0, #ffe6a3)", border: "", radius: 18, swatch: "soft" },
  { label: "浅绿", color: "", fill: "linear-gradient(135deg, #eef9ee, #cbe9cf)", border: "", radius: 18, swatch: "soft" },
  { label: "墨黑", color: "", fill: "linear-gradient(135deg, #2b303b, #13161d)", border: "", radius: 14, swatch: "soft" },
  { label: "重点框", color: "", fill: "linear-gradient(135deg, #ffffff, #fff0f0)", border: "#e5484d", radius: 20, swatch: "focus" },
];

/* 椭圆/圆形专属预设：不带圆角（圆形由 border-radius:50% 决定），
   配色思路跟矩形一脉相承，但色卡和实际形状都按圆形呈现。 */
const ELLIPSE_THEME_PRESETS = [
  { label: "透明", color: "", fill: "", border: "", swatch: "transparent" },
  { label: "白圆", color: "", fill: "linear-gradient(135deg, #ffffff, #eef2f7)", border: "#d7dbe3", swatch: "soft" },
  { label: "雾面", color: "", fill: "linear-gradient(135deg, #f5f8fc, #e4eaf4)", border: "", swatch: "soft" },
  { label: "浅灰", color: "", fill: "linear-gradient(135deg, #f2f3f5, #dfe2e8)", border: "", swatch: "soft" },
  { label: "暖黄", color: "", fill: "linear-gradient(135deg, #fff9e0, #ffe6a3)", border: "", swatch: "soft" },
  { label: "浅绿", color: "", fill: "linear-gradient(135deg, #eef9ee, #cbe9cf)", border: "", swatch: "soft" },
  { label: "墨黑", color: "", fill: "linear-gradient(135deg, #2b303b, #13161d)", border: "", swatch: "soft" },
  { label: "重点圈", color: "", fill: "linear-gradient(135deg, #ffffff, #fff0f0)", border: "#e5484d", swatch: "focus" },
];

/* 色卡缩略图：大方块 + 可选 Aa（文字块才有）+ 可选边框。
   空底画棋盘格示意「透明」，一眼可辨；白底补一圈淡描边，免得在浅色菜单里融掉。
   uid 保证棋盘 pattern 的 id 唯一——一张菜单里有多张透明色卡，id 撞了会串色。 */
let swatchSeq = 0;
function themeSwatch(preset, withInk, shape = "rect") {
  const ink = preset.color || "var(--fg)";
  const stroke = preset.border;
  const isEllipse = !withInk && shape === "ellipse";
  /* 色卡圆角按块上的 radius 缩到 48×36 里；渐变不能直接写进 SVG 的 fill，
     要换成 <linearGradient> + url(#id)，角度换算和 CSS 一致（0° 向上）。 */
  const rx = preset.radius ? Math.min(11, 3 + preset.radius / 3) : 4;
  /* 圆形预设用居中的圆来画缩略图，别让圆形面板的色卡看起来还是圆角矩形 */
  const surfaceEl = (attrs) =>
    isEllipse
      ? `<circle cx="24" cy="18" r="15" ${attrs}/>`
      : `<rect x="2" y="2" width="44" height="32" rx="${rx}" ${attrs}/>`;
  const grad = preset.fill ? parseGradient(preset.fill) : null;
  let gradDefs = "";
  let fill = preset.fill || "";
  if (grad) {
    const gid = `swatch-grad-${++swatchSeq}`;
    const rad = (grad.angle * Math.PI) / 180;
    const vx = Math.sin(rad);
    const vy = -Math.cos(rad);
    const x1 = 50 - vx * 50;
    const y1 = 50 - vy * 50;
    const x2 = 50 + vx * 50;
    const y2 = 50 + vy * 50;
    gradDefs =
      `<defs><linearGradient id="${gid}" gradientUnits="objectBoundingBox" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">` +
      `<stop offset="0%" stop-color="${grad.from}"/>` +
      `<stop offset="100%" stop-color="${grad.to}"/>` +
      `</linearGradient></defs>`;
    fill = `url(#${gid})`;
  }
  let surface;
  if (!preset.fill) {
    const pid = `swatch-checker-${++swatchSeq}`;
    /* 「透明」这张用虚线空框，和文字色卡的全透明区分开 */
    const dashed = preset.swatch === "transparent";
    const edge = dashed ? "#c7ccd6" : stroke || "var(--muted-foreground)";
    const width = dashed ? 1.2 : stroke ? 2 : 0.8;
    const dash = dashed ? ' stroke-dasharray="3 2"' : "";
    surface =
      `<defs><pattern id="${pid}" width="8" height="8" patternUnits="userSpaceOnUse">` +
      '<rect width="8" height="8" fill="var(--surface)"/>' +
      '<rect width="4" height="4" fill="color-mix(in srgb, var(--fg) 14%, transparent)"/>' +
      '<rect x="4" y="4" width="4" height="4" fill="color-mix(in srgb, var(--fg) 14%, transparent)"/>' +
      `</pattern></defs>` +
      surfaceEl(`fill="url(#${pid})" stroke="${edge}" stroke-width="${width}"${dash}`);
  } else if (preset.swatch === "focus") {
    const outer = isEllipse
      ? '<circle cx="24" cy="18" r="15.5" fill="none" stroke="#e5484d" stroke-opacity="0.18" stroke-width="4"/>'
      : `<rect x="1" y="1" width="46" height="34" rx="${rx + 1}" fill="none" stroke="#e5484d" stroke-opacity="0.18" stroke-width="5"/>`;
    const inner = isEllipse
      ? '<circle cx="24" cy="18" r="14" fill="' + fill + '" stroke="#e5484d" stroke-width="3"/>'
      : `<rect x="2" y="2" width="44" height="32" rx="${rx}" fill="${fill}" stroke="#e5484d" stroke-width="3"/>`;
    surface = outer + inner;
  } else if (preset.swatch === "soft") {
    /* A 方案：扁平色块，只有一圈极淡描边避免白卡融进菜单 */
    surface = surfaceEl(`fill="${fill}" stroke="color-mix(in srgb, var(--fg) 14%, transparent)" stroke-width="0.8"`);
  } else if (stroke) {
    surface = surfaceEl(`fill="${fill}" stroke="${stroke}" stroke-width="2"`);
  } else {
    surface = surfaceEl(`fill="${fill}" stroke="color-mix(in srgb, var(--fg) 16%, transparent)" stroke-width="0.8"`);
  }
  const label = withInk
    ? `<text x="24" y="24" text-anchor="middle" font-size="18" font-weight="700" fill="${ink}">Aa</text>`
    : "";
  return `<svg class="theme-swatch" viewBox="0 0 48 36" width="48" height="36" aria-hidden="true">${gradDefs}${surface}${label}</svg>`;
}

function applyTheme(item, preset, withInk) {
  if (withInk) item.color = preset.color;
  item.fillColor = preset.fill;
  item.borderColor = preset.border;
  /* 圆角跟着预设走；文字块的预设不带 radius，保持原来的高度/尺寸逻辑 */
  if (!withInk && Number.isFinite(preset.radius)) item.radius = preset.radius;
  /* 文字块边框随颜色开关；矩形/椭圆本来就用 borderColor 有无决定边框 */
  if (withInk || item.type === "rect" || item.type === "ellipse") {
    item.bordered = Boolean(preset.border);
  }
  const el = itemEls.get(item.id);
  if (el) syncItemElement(el, item);
  scheduleItemsSave();
  updateSelection();
}

function themeGrid(item, presets, withInk) {
  const shape = !withInk && item.type === "ellipse" ? "ellipse" : "rect";
  return {
    grid: presets.map((preset) => ({
      label: preset.label,
      icon: themeSwatch(preset, withInk, shape),
      active:
        (!withInk || (item.color || "") === preset.color) &&
        (item.fillColor || "") === preset.fill &&
        (item.borderColor || "") === preset.border &&
        (!Number.isFinite(preset.radius) || (item.radius || 0) === preset.radius),
      onClick: () => applyTheme(item, preset, withInk),
    })),
  };
}

export async function deleteItems(ids, options = {}) {
  if (!current || !ids.length) return;
  /* 锁定只锁坐标，不拦删除：锁着的块照样能删 */
  const doomed = new Set(ids.filter((id) => Boolean(findItem(id))));
  if (!doomed.size) return;
  /* 删容器连带框里的块：容器是一组东西的框，框没了，里面的面板也不该留着。
     锁定的子块同样带走——锁不是删除的保护伞。 */
  for (const id of [...doomed]) {
    const container = findItem(id);
    if (!container || !isContainer(container)) continue;
    for (const kid of ownedMembers(container, doomed, true)) doomed.add(kid.id);
  }
  /* 删块时，挂在它身上的连线一起删，不留悬空线 */
  for (const item of current.items) {
    if (item.type === "connector" && (doomed.has(item.from.item) || doomed.has(item.to.item))) {
      doomed.add(item.id);
    }
  }
  /* 删之前问一句：误按 Delete 或点错菜单不该直接把面板清掉。
     confirmDialog 打开时焦点就在确认键上，Enter 确认、Esc 取消。 */
  /* 正在全屏层里编辑的文章被删掉：先关层，否则退出时 persistArticle 会往
     已经进回收站的 .wxarticle 再写一遍，甚至把 wx-assets 目录重新建出来。 */
  if (wxArticleActive?.() && doomed.has(wxArticleHostId?.())) {
    closeWxArticle?.();
  }
  if (ttArticleActive?.() && doomed.has(ttArticleHostId?.())) {
    closeTtArticle?.();
  }
  if (!options.skipConfirm) {
    const panels = [...doomed].filter((id) => findItem(id)?.type !== "connector");
    const only = panels.length === 1 ? findItem(panels[0]) : null;
    const ok = await confirmDialog({
      title: "删除面板",
      message:
        panels.length > 1
          ? `确认删除这 ${panels.length} 个面板？删掉的内容不能恢复。`
          : `确认删除「${only ? panelTreeLabel(only) : "这个面板"}」？删掉的内容不能恢复。`,
      okText: "删除",
      danger: true,
    });
    /* 等确认的这段时间里画布可能被切走了，对着旧画布继续删会写坏数据 */
    if (!ok || !current) return;
  }
  for (const removeId of doomed) {
    const index = current.items.findIndex((item) => item.id === removeId);
    if (index < 0) continue;
    const [item] = current.items.splice(index, 1);
    if (editingId === removeId) setEditingId(null);
    const el = itemEls.get(removeId);
    el?.querySelector("audio")?.pause();
    el?.querySelector("video")?.pause();
    removeItemFromDom(removeId);
    /* 块一删，画布里那份副本当场进回收站（引入的原图是用户自己的，不碰）。
       别的块还指着同一个文件就先留着，等最后一块也删了再收。 */
    const canvasId = current.meta.id;
    const usedBy = (type, src) =>
      current.items.some((other) => other.type === type && other.src === src);
    if (item.type === "image" && item.src && !item.linked) {
      const { src } = item;
      if (!srcInUse(src)) void store.deleteCanvasImage(canvasId, src, false).catch(() => {});
    }
    if (item.type === "audio") {
      /* 队列和所有歌单里的这一条一起清掉，不然歌单里会留一份点不开的歌 */
      void store.forgetMusicPanel(canvasId, item.id).catch(() => {});
      void store.deleteCanvasAudioLyrics(canvasId, item.id).catch(() => {});
      if (item.src && !item.linked && !usedBy("audio", item.src)) {
        void store.deleteCanvasAudio(canvasId, item.src, false).catch(() => {});
      }
    }
    if (item.type === "video" && item.src && !item.linked) {
      const { src, audioRel } = item;
      if (!usedBy("video", src)) void store.deleteCanvasVideo(canvasId, src, false, audioRel).catch(() => {});
    }
    if (item.type === "picture") {
      clearTimeout(pictureTimers.get(item.id));
      pictureTimers.delete(item.id);
      /* 块没了，那一套笔和笔画栈也跟着清空：块 id 不会复用，留着只是漏 */
      pictureEditors.delete(item.id);
      void store.deletePicture(canvasId, item.id).catch(() => {});
      /* 垫的位图：拷贝进画布的那份跟着块一起回收（引入的原图是用户自己的，不碰） */
      for (const one of collectPictureImageSrcs(item.cmds, item.symbols)) {
        if (one.linked || !one.src) continue;
        if (/^[a-zA-Z]:[\\/]/.test(one.src) || one.src.startsWith("/")) continue;
        if (!srcInUse(one.src)) void store.deleteCanvasImage(canvasId, one.src, false).catch(() => {});
      }
    }
    if (item.type === "gen") {
      clearTimeout(genTimers.get(item.id));
      genTimers.delete(item.id);
      /* 这一轮的运行态（第几步、预览图）跟着块走：不留，否则「一次一张」会被一块已经不存在的图卡住 */
      dropGenRun(item.id);
      /* 正在跑的任务也停掉：块都没了，结果回来只会被丢掉，API 调用别白花钱 */
      void store.genCancel(item.id).catch(() => {});
      void store.deleteGen(canvasId, item.id).catch(() => {});
      /* 出的那张图没人指着才回收：落图落出去的那张图片块还用它 */
      if (item.src && !srcInUse(item.src)) {
        void store.deleteCanvasImage(canvasId, item.src, false).catch(() => {});
      }
    }
    if (item.type === "genvideo") {
      dropVideoRun(item.id);
      void store.genVideoCancel(item.id).catch(() => {});
    }
    /* 拷贝块的副本跟着块一起进回收站；引用块只断链接，原文件在用户手里不动。
       公众号文章是真实 .wxarticle 文件，和普通文件块走同一套清理。 */
    if ((item.type === "file" || item.type === "wxarticle" || item.type === "ttarticle") && item.src) {
      if (fileEditor?.itemId === item.id) flushFileEditor();
      filePreviewCache.delete(previewKey(item));
      /* Markdown 文件块贴图存在 notes/<块id>/，块删了顺带清掉 */
      void store.deleteNoteAssets(canvasId, item.id).catch(() => {});
      if (!item.linked && !usedBy("file", item.src)) {
        void store.deleteCanvasFile(canvasId, item.src, false).catch(() => {});
      }
      /* 文章正文图片外置在 wx-assets / tt-assets/<块id>/，块删了这些图也要跟着进回收站 */
      if (item.type === "wxarticle" && !item.linked) {
        void store.wxArticleDeleteAssets(canvasId, item.id).catch(() => {});
      }
      if (item.type === "ttarticle" && !item.linked) {
        void store.ttArticleDeleteAssets(canvasId, item.id).catch(() => {});
      }
    }
    if (item.type === "ebook" && item.src) {
      ebookTocCache.delete(ebookKey(current.meta.id, item));
      if (!item.linked && !usedBy("ebook", item.src)) {
        void store.deleteCanvasFile(canvasId, item.src, false).catch(() => {});
      }
    }
    /* 自定义封面当初拷进 images/ 的那张原图：块没了就没人再用，收回回收站 */
    if (["file", "ebook", "video", "wxarticle", "ttarticle"].includes(item.type) && item.coverSrc && !srcInUse(item.coverSrc)) {
      void store.deleteCanvasImage(canvasId, item.coverSrc, false).catch(() => {});
    }
    /* 正在这个独立窗口里放着的块被删了，窗口跟着收掉，别留在那儿放空气 */
    if (item.type === "video") void closeVideoWindowFor(item.id);
  }
  for (const removeId of doomed) selectedIds.delete(removeId);
  document.dispatchEvent(new CustomEvent("inspace:items-removed", { detail: { ids: [...doomed] } }));
  updateSelection();
  scheduleItemsSave();
}

export function removeItemFromDom(id) {
  const el = itemEls.get(id);
  /* 删块也一样：先把懒挂的文件正文卸掉（释放 pdf.js 文档），再摘元素 */
  el?.__unmountBody?.();
  if (el) el.remove();
  itemEls.delete(id);
}

/* 文本文件块改名：只改复制进画布的那份（files/ 下），扩展名保持不变。
   引用态没有这一项——改的就是用户磁盘上的原文件了。 */
async function renameFileBlock(item) {
  if (!current || item.linked) return;
  const { invoke } = window.__TAURI__?.core || {};
  if (typeof invoke !== "function") return;
  const ext = String(item.ext || "").toLowerCase();
  const oldName = String(item.name || "");
  const base =
    ext && oldName.toLowerCase().endsWith(`.${ext}`) ? oldName.slice(0, -(ext.length + 1)) : oldName;
  const next = await promptDialog({
    title: "修改文件名",
    label: ext ? `扩展名 .${ext} 保持不变` : "",
    value: base,
    okText: "改名",
  });
  if (!next || next === base) return;
  try {
    const res = await invoke("canvas_rename_file", {
      id: current.meta.id,
      itemId: item.id,
      name: next,
    });
    const same = findItem(item.id);
    if (!same) return;
    same.name = res.name;
    same.src = res.src;
    scheduleItemsSave();
    refreshFileBlock(same);
  } catch (error) {
    showError(error);
  }
}
