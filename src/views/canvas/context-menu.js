/* 从 canvas.js 拆出：context-menu */

import { canRead, followLink, openReader, openTtArticle, openWxArticle, openDbWorkbench, isDbFile, renameTtArticle, renameWxArticle, setLinkTargetFlow, ttArticleActive, ttArticleHostId, closeTtArticle, wxArticleActive, wxArticleHostId, closeWxArticle } from "../canvas.js";
import { openImageExportDialog, runExport } from "../canvas/export.js";
import { isMarkdownExt } from "../canvas-items/dom-files.js";
import { CHART_STYLES, chartStyleSwatchColor } from "../canvas-items/mermaid-render.js";
import { CHART_TEMPLATES, applyChartTemplate, setChartStyle, startChartEdit } from "./chart.js";
import * as cover from "./cover.js";
import { closeVideoWindowFor, openVideoWindow } from "../video-window.js";
import { coverLabels } from "./cover.js";
import { parseGradient } from "../color-picker.js";
import { BORDER_DEFAULT_WIDTH, BORDER_MAX_WIDTH, CLOSE_X_SVG, confirmDialog, PAGE_RATIOS, PRESETS, absolutePathOf, cancelPlanCalibration, changeProductImage, clientToWorld, collectPictureImageSrcs, copyItems, current, dropGenRun, dropRegionImage, dropVideoRun, ebookKey, ebookTocCache, editingId, exporter, exportPictureImage, exportQuote, fileEditor, filePreviewCache, findItem, flushFileEditor, genTimers, imageCache, importCsvFromQuote, isContainer, itemBounds, itemEls, modalOpen, noteEditor, noteTimers, openImageCompare, openMenu, ownedMembers, panelTreeLabel, pictureEditors, pictureMenuEntries, pictureTimers, placeProductOnPlanFlow, planCalibration, previewKey, promptDialog, refreshFileBlock, refreshPictureChrome, refreshQuotes, renamePageFlow, revealFileBlock, revealTarget, scheduleItemsSave, select, selectedIds, setConnectorBend, setEditingId, setModalOpen, setNoteEditor, setPageOrderFlow, setPageRatio, showError, showToast, srcInUse, startNoteEdit, startTextEdit, startPlanCalibration, store, syncConnector, syncItemElement, toggleContainer, toolMenuEntries, updateSelection } from "../canvas.js";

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
  note: "笔记卡",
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

/* 视频缩略图卡的两项：封面和名称。
   它们只作用在缩略图态——摊开成播放器时卡片上没有这两处 */
function mediaCoverEntries(item) {
  /* 视频的封面同样走二级画廊：默认封面是自动抽帧，选预设/自定义另行覆盖 */
  const list = coverImageEntries(item);
  list.push({
    label: "设置名称…",
    onClick: async () => {
      /* 预填当前实际显示的名字：用户多半只想改几个字，不想重打一遍 */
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
    },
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

/* 通用「设置名称…」：只改面板/封面上显示的显示名（item.title），不改磁盘文件名。
   给 txt、电子书以外那些只有封面态的文件面板用——它们不需要「修改书名/作者/文件名」
   这一套，命名收敛成一个入口。留空回落到文件名；字换了封面要重画，清掉 coverKey。 */
function setNameEntry(item) {
  return {
    label: "设置名称…",
    onClick: async () => {
      const shown = String(item.title || "").trim()
        || String(item.name || "").replace(/\.[^.]+$/, "");
      const next = await promptDialog({
        title: "设置名称",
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
export function itemMenuEntries(item, x, y, depth = 0) {
    const entries = [];
  const read = readerEntry(item);
  if (read) entries.push(read, "-");
  const isShape = item.type === "rect" || item.type === "ellipse";
  if (isShape) {
    /* 顶部色卡：底色 + 边框一键套用，和文字块同一套交互 */
    entries.push(themeGrid(item, SHAPE_THEME_PRESETS, false));
    entries.push("-");
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
  }
  if (item.type === "rect") {
    /* 「编为容器」只能单向走，取消又藏在另一个状态里。改成「类型」子菜单，
       矩形 / 容器并排放，当前那档打勾，点另一档就切过去。 */
    const asContainer = isContainer(item);
    const setType = (wantContainer) => {
      if (isContainer(item) === wantContainer) return;
      toggleContainer(item);
    };
    entries.push({
      label: "类型",
      children: [
        { label: "矩形", checked: !asContainer, onClick: () => setType(false) },
        { label: "容器", checked: asContainer, onClick: () => setType(true) },
      ],
    });
    entries.push({ label: "落图", onClick: () => void dropRegionImage(item.id) });
    /* 导出原来只在顶栏那颗下载图标里；入口挪到容器自己的菜单上，
       范围也收成容器这一块矩形：框本身不进图，只留框里的内容。 */
    if (asContainer) {
      const el = itemEls.get(item.id);
      const box = el ? itemBounds(item, el) : null;
      const opts = box
        ? { region: box, stripIds: [item.id], name: panelTreeLabel(item) }
        : {};
      entries.push({
        label: "导出",
        children: [
          { label: "图片", onClick: () => void openImageExportDialog(opts) },
          { label: "PDF", onClick: () => void runExport("pdf", opts) },
          { label: "网页", onClick: () => void runExport("html", opts) },
        ],
      });
    }
  } else if (item.type === "line" || item.type === "arrow") {
    entries.push({ ...colorEntry(item, "borderColor", { allowGradient: true }), label: "线条颜色" });
  } else if (item.type === "text") {
    /* 顶部色卡：常用配色一键套用，放在「文字」标题之后、各子菜单之前 */
    entries.push(themeGrid(item, TEXT_THEME_PRESETS, true));
    entries.push("-");
    entries.push({
      label: "文字",
      children: [colorEntry(item, "color"), { label: "字号", children: fontSizeMenuItems(item) }],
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
  } else if (item.type === "note") {
    entries.push({ label: "编辑", onClick: () => startNoteEdit(item.id) });
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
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
    const fields = [
      ["title", "修改歌名…", "歌名", "留空就用文件名"],
      ["artist", "修改歌手…", "歌手", "填歌手或表演者"],
      ["category", "修改分类…", "音乐分类", "例如 古典 / 电子 / 工作"],
    ];
    for (const [field, label, title, hint] of fields) {
      entries.push({
        label,
        onClick: async () => {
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
        },
      });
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
       命名分档：txt 是纯文本，保留「修改书名/作者/文件名」这一套；
       其它只有封面态的文件（pdf/docx/xlsx/md/图片…）命名收敛成一个「设置名称」，
       封面/圆角这些非命名项照常保留。 */
    const isTxt = String(item.ext || "").toLowerCase() === "txt";
    if (isTxt) {
      entries.push(coverLabelEntry(item, "title"));
      entries.push(coverLabelEntry(item, "author"));
    } else {
      entries.push(setNameEntry(item));
    }
    entries.push(...coverImageEntries(item));
    if (isTxt && item.text && !item.linked) {
      entries.push({ label: "修改文件名…", onClick: () => void renameFileBlock(item) });
    }
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
  } else if (item.type === "wxarticle") {
    /* 公众号文章：真实 .wxarticle 文件 + 封面卡。名称=封面大字(item.title)，
       文章内容/排版进全屏层编辑。封面是专属推文卡，不需要自定义封面。
       层级/复制/在文件夹中显示/解锁/删除/属性都是通用项，后面自动追加。
       正文只归画布内的全屏层管，所以不给「选择其他软件打开」。 */
    entries.push({
      label: "设置名称…",
      onClick: async () => {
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
        void renameWxArticle(item, String(next).trim());
      },
    });
    /* 命名收敛成一个「设置名称」：磁盘文件名由内部管理，不给「修改文件名」。 */
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
  } else if (item.type === "ttarticle") {
    /* 头条文章：与公众号同一套「真实 .ttarticle 文件 + 封面卡」。
       名称 = 封面大字(item.title)，标题/扩展链接/排版进全屏层编辑。 */
    entries.push({
      label: "设置名称…",
      onClick: async () => {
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
        void renameTtArticle(item, String(next).trim());
      },
    });
    entries.push({ label: "圆角", onClick: () => openRadiusDialog(item) });
  } else if (item.type === "product") {
    entries.push({ label: "更换图片…", onClick: () => void changeProductImage(item.id) });
    const plans = current ? current.items.filter((one) => one.type === "plan") : [];
    entries.push({
      label: "放到户型图",
      children: plans.length
        ? plans.map((plan) => ({
            label: `#${plan.seq} 户型图`,
            onClick: () => void placeProductOnPlanFlow(item, plan),
          }))
        : [{ label: "还没有户型图", disabled: true }],
    });
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
  } else if (item.type === "quote") {
    entries.push({
      label: "导出清单",
      children: [
        { label: "Excel 表格（.xlsx）", onClick: () => void exportQuote(item, "xlsx").catch(showError) },
        { label: "CSV 表格（.csv）", onClick: () => void exportQuote(item, "csv").catch(showError) },
      ],
    });
    entries.push({ label: "从 CSV 导入产品…", onClick: () => void importCsvFromQuote(item) });
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
  } else if (item.type === "plan") {
    entries.push({
      label: planCalibration?.itemId === item.id ? "取消定标" : "标定比例…",
      onClick: () => {
        if (planCalibration?.itemId === item.id) cancelPlanCalibration();
        else startPlanCalibration(item);
      },
    });
    if (item.calibration) {
      entries.push({
        label: "清除定标",
        onClick: () => {
          item.calibration = null;
          const el = itemEls.get(item.id);
          if (el) syncItemElement(el, item);
          scheduleItemsSave();
        },
      });
    }
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
    entries.push({
      label: "背景",
      children: [colorEntry(item, "fillColor", { allowGradient: true })],
    });
  } else if (item.type === "link") {
    if (item.targetId) entries.push({ label: "立即跳转", onClick: () => void followLink(item.id) });
    entries.push({ label: "设置跳转目标…", onClick: () => void setLinkTargetFlow(item, x, y) });
    entries.push(borderMenuEntry(item, colorEntry(item, "borderColor", { allowGradient: true })));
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
  /* 属性：笔记报类型，媒体和文件类报绝对路径。文字、图形、连线没有「属性」这一行。
     位置固定在最后一行，和系统右键一致，也不打断上面那串操作。 */
  if (PROP_KIND[item.type]) {
    entries.push({ label: "属性", onClick: () => openItemProps(item) });
  }
  return entries;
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
  note: { name: "笔记", hint: "Markdown 笔记卡，双击进入编辑。" },
  picture: { name: "画面（矢量）", hint: "矢量画面：绘制指令、素材和手绘笔画都在这块里。" },
  gen: { name: "文生图", hint: "提示词 + 开始，出图参数也可以由 agent 设置。" },
  genvideo: { name: "文生视频", hint: "提示词 + 时长画幅 + 开始，出片后落图成视频块。" },
  product: { name: "产品卡", hint: "一件家具 / 材料：名称、价格、数量和真实尺寸。" },
  quote: { name: "清单", hint: "汇总画布内所有产品卡的金额，可导 CSV / XLSX。" },
  plan: { name: "户型图", hint: "两点定标后能量面积、摆家具脚印。" },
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
export const PROP_PATH_TYPES = new Set(["note", "image", "audio", "video", "file", "ebook", "wxarticle", "ttarticle"]);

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

export function layerMenuItems(item) {
  return [
    { label: "上一层", onClick: () => moveLayer(item, 1) },
    { label: "下一层", onClick: () => moveLayer(item, -1) },
    { label: "最顶层", onClick: () => moveLayer(item, "top") },
    { label: "最底层", onClick: () => moveLayer(item, "bottom") },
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

export const FONT_SIZES = [12, 14, 16, 18, 20, 24, 32, 48];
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

/* 色卡缩略图：大方块 + 可选 Aa（文字块才有）+ 可选边框。
   空底画棋盘格示意「透明」，一眼可辨；白底补一圈淡描边，免得在浅色菜单里融掉。
   uid 保证棋盘 pattern 的 id 唯一——一张菜单里有多张透明色卡，id 撞了会串色。 */
let swatchSeq = 0;
function themeSwatch(preset, withInk) {
  const ink = preset.color || "var(--fg)";
  const stroke = preset.border;
  /* 色卡圆角按块上的 radius 缩到 48×36 里；渐变不能直接写进 SVG 的 fill，
     要换成 <linearGradient> + url(#id)，角度换算和 CSS 一致（0° 向上）。 */
  const rx = preset.radius ? Math.min(11, 3 + preset.radius / 3) : 4;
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
      `<rect x="2" y="2" width="44" height="32" rx="${rx}" fill="url(#${pid})" stroke="${edge}" stroke-width="${width}"${dash}/>`;
  } else if (preset.swatch === "focus") {
    surface =
      `<rect x="1" y="1" width="46" height="34" rx="${rx + 1}" fill="none" stroke="#e5484d" stroke-opacity="0.18" stroke-width="5"/>` +
      `<rect x="2" y="2" width="44" height="32" rx="${rx}" fill="${fill}" stroke="#e5484d" stroke-width="3"/>`;
  } else if (preset.swatch === "soft") {
    /* A 方案：扁平色块，只有一圈极淡描边避免白卡融进菜单 */
    surface = `<rect x="2" y="2" width="44" height="32" rx="${rx}" fill="${fill}" stroke="color-mix(in srgb, var(--fg) 14%, transparent)" stroke-width="0.8"/>`;
  } else if (stroke) {
    surface = `<rect x="2" y="2" width="44" height="32" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
  } else {
    surface = `<rect x="2" y="2" width="44" height="32" rx="${rx}" fill="${fill}" stroke="color-mix(in srgb, var(--fg) 16%, transparent)" stroke-width="0.8"/>`;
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
  return {
    grid: presets.map((preset) => ({
      label: preset.label,
      icon: themeSwatch(preset, withInk),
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
    /* 产品卡的产品图也是拷贝进画布的那份，跟着块一起回收 */
    if (item.type === "product" && item.src && !srcInUse(item.src)) {
      void store.deleteCanvasImage(canvasId, item.src, false).catch(() => {});
      imageCache.delete(item.src);
    }
    /* 户型图同理 */
    if (item.type === "plan" && item.src && !srcInUse(item.src)) {
      void store.deleteCanvasImage(canvasId, item.src, false).catch(() => {});
      imageCache.delete(item.src);
    }
    if (planCalibration?.itemId === item.id) cancelPlanCalibration();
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
    if (item.type === "note") {
      if (noteEditor?.itemId === item.id) setNoteEditor(null);
      clearTimeout(noteTimers.get(item.id));
      noteTimers.delete(item.id);
      /* 引用块的原文件不归这里管，删的是画布自己那份 .md */
      if (!item.linked) void store.deleteNote(canvasId, item.id).catch(() => {});
    }
    /* 拷贝块的副本跟着块一起进回收站；引用块只断链接，原文件在用户手里不动。
       公众号文章是真实 .wxarticle 文件，和普通文件块走同一套清理。 */
    if ((item.type === "file" || item.type === "wxarticle" || item.type === "ttarticle") && item.src) {
      if (fileEditor?.itemId === item.id) flushFileEditor();
      filePreviewCache.delete(previewKey(item));
      void store.deleteNote(canvasId, item.id).catch(() => {});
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
  updateSelection();
  refreshQuotes();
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
