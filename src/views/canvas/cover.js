/* 文件类块的脸：封面。
 *
 * 画布上放几百本小说时，一块一本摊开的书既占地方又吃内存（每本都是一个 iframe
 * 或一串 pdf.js 位图）。这里把默认形态改成一张书封：书名、作者、一张图。
 * 真想读的时候双击进「查看」，那里才是整屏正文。
 *
 * 封面从哪来，按能拿到的可靠程度往下退：
 *   EPUB  → OPF 里的 cover-image（后端解包，缩成缩略图存进画布目录）
 *   PDF   → pdf.js 渲第一页（前端画，顺便把总页数带回来）
 *   其余  → 拿书名画一张（文件名的《书名》作者规则 + 按名字固定一个底色）
 *
 * 封面文件落在 <画布>/covers/ 下，跟着 .inspace 一起打包：
 * 换台机器导入进来，书架还是这些封面，不用把每本书重新解一遍。
 */

import { renderPdfPage } from "../canvas-pdf.js";
import { current, scheduleItemsSave } from "../canvas.js";
import * as store from "../canvas-store.js";
import { formatSize } from "../canvas-items/dom-media.js";

/* 缩略图尺寸：2:3 的书封比，二倍图足够卡片放大到 300 宽还清楚 */
const THUMB_W = 400;
const THUMB_H = 560;

const urlCache = new Map();
const inflight = new Map();

/* ---------- 一块只留一张封面 ---------- */

/* 换封面、换书名重画、移除封面，旧的那张都要当场收掉，
   不然 covers/ 里会躺着一堆没人认领的图。 */

function dropCover(canvasId, key) {
  if (!canvasId || !key) return;
  urlCache.delete(`${canvasId}|${key}`);
  void store.coverRemove(canvasId, key).catch(() => {});
}

/* 拷进 images/ 的那张原图：得确认没人再用它（别的块拿同一张当封面也算） */
function coverSrcInUse(src) {
  return Boolean(current) && current.items.some((one) => one.coverSrc === src);
}

function dropCoverSrc(canvasId, src) {
  if (!canvasId || !src) return;
  if (coverSrcInUse(src)) return;
  void store.deleteCanvasImage(canvasId, src, false).catch(() => {});
}

/* 把旧的封面（key + 原图）一起换掉。调用前 item 上的字段应该已经指向新的，
   这样引用检查不会把自己数进去。 */
function dropOldCover(canvasId, oldKey, oldSrc, newKey, newSrc) {
  if (oldKey && oldKey !== newKey) dropCover(canvasId, oldKey);
  if (oldSrc && oldSrc !== newSrc) dropCoverSrc(canvasId, oldSrc);
}


export function stripExt(name) {
  const text = String(name || "");
  const at = text.lastIndexOf(".");
  return at > 0 ? text.slice(0, at) : text;
}

function hashText(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/* 文件名里能挖出来的书名和作者。下载站那套命名花样不少，按可靠程度依次剥：
 *   《书名》作者            → 书名在书名号里，外面剩下的算作者
 *   …… 作者：某某          → 明说了作者
 *   ……(美)某某             → 括号里一两个字多半是国别，后面是作者
 *   ……（校对版全本）       → 纯版本说明，扔掉
 *   001.书名               → 序号前缀，扔掉
 * 都剥不出来就整串当书名，宁可朴素也不要瞎猜。
 */
const NATIONS = new Set(["美", "英", "日", "法", "德", "俄", "加", "澳", "韩", "印", "意", "西", "港", "台", "苏", "瑞士", "瑞典", "加拿大", "美国", "英国", "日本", "德国", "法国", "波兰", "奥地利"]);

function parseName(name) {
  let rest = String(name || "").trim();
  let author = "";

  const byTag = rest.match(/[（(]?作者[：:]\s*([^（()）\s]{1,24})[)）]?\s*$/);
  if (byTag) {
    author = byTag[1].trim();
    rest = rest.slice(0, byTag.index).trim();
  }

  const inBookMark = rest.match(/^《(.+?)》/);
  if (inBookMark) {
    if (!author) {
      const after = rest
        .slice(inBookMark.index + inBookMark[0].length)
        .replace(/[（(][^（()）]*[)）]/g, " ")
        .trim();
      if (after) author = after.split(/\s+/)[0];
    }
    rest = inBookMark[1].trim();
  }

  const nation = rest.match(/[（(]([^（()）]{1,3})[)）]\s*([^（()）]{1,24})$/);
  /* 括号里只有真的国别/地区才算作者前缀；（数学）2000年第2期 这种是期刊期号，不能当作者 */
  if (!author && nation && NATIONS.has(nation[1])) {
    author = nation[2].trim();
    rest = rest.slice(0, nation.index).trim();
  }

  let title = rest
    .replace(/[（(][^（()）]*[)）]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\d{1,4}[.、,，]\s*/, "")
    .trim();
  if (!title) title = String(name || "").trim();
  return { title, author: author.trim() };
}

/* 书名和作者：用户手填的 > 从文件里解析出来的 > 文件名里的规则 */
export function coverLabels(item) {
  const fromName = parseName(stripExt(item?.name));
  const title = String(item?.title || "").trim() || String(item?.metaTitle || "").trim() || fromName.title || "未命名";
  const author = String(item?.author || "").trim() || String(item?.metaAuthor || "").trim() || fromName.author || "";
  return { title, author: author.trim() };
}

/* 卡片副标题：有作者显作者；PDF 没元数据就给「312 页 · 8.4 MB」，不留空白 */
export function coverSub(item) {
  const { author } = coverLabels(item);
  if (author) return author;
  const size = formatSize(item?.size);
  if (String(item?.ext || "").toLowerCase() === "pdf" && Number(item?.pageCount) > 0) {
    return `${item.pageCount} 页 · ${size}`;
  }
  return size;
}

function isPdf(item) {
  return String(item?.ext || "").toLowerCase() === "pdf";
}

/* 这张块"现在应该"是哪张封面。文件名里带书名、作者、大小：
   改了书名、换了文件，key 就对不上，重建卡片时会重画一张。
   EPUB 的封面由后端解包命名（书里的图，跟书名无关），这里给空串表示"不作为期望值"。 */
function expectKey(item) {
  if (!item || item.type === "ebook") return "";
  /* 文件名只允许 ASCII：块 id 里可能有中文（导入时按书名生成的），
     直接拼进文件名会被后端的白名单挡掉，封面就永远画不出来。
     这里统一把 id 也折进 hash，key 就成了一串安全的十六进制。 */
  /* p4 前缀：旧版本把空白衬页/未画完的页面存成了封面，换前缀让这批缓存重画 */
  if (isPdf(item)) return `p4${hashText(`${item.id}|${item.size || 0}`)}.webp`;
  const { title, author } = coverLabels(item);
  /* t2 前缀：封面去掉了书脊，旧图得重画一遍，不然还是那条竖线 */
  return `t2${hashText(`${item.id}|${title}|${author}|${item.size || 0}`)}.webp`;
}

async function urlOf(canvasId, key) {
  if (!canvasId || !key) return null;
  const cacheKey = `${canvasId}|${key}`;
  if (urlCache.has(cacheKey)) return urlCache.get(cacheKey);
  try {
    const url = await store.coverPath(canvasId, key);
    urlCache.set(cacheKey, url);
    return url;
  } catch {
    /* 文件被清掉了（换了画布目录、手工删了 covers/）：当作没有，重画一张 */
    return null;
  }
}

/* 把任意尺寸的画布裁/缩成缩略图。cover 是裁掉多余部分（书封、PDF 首页），
   contain 是整页塞进去留白（PDF 首页用这档，页边距才不会被裁掉） */
function shrink(source, mode = "cover") {
  const out = document.createElement("canvas");
  out.width = THUMB_W;
  out.height = THUMB_H;
  const g = out.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, THUMB_W, THUMB_H);
  const sw = source.width || 1;
  const sh = source.height || 1;
  const scale = mode === "cover" ? Math.max(THUMB_W / sw, THUMB_H / sh) : Math.min(THUMB_W / sw, THUMB_H / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  g.drawImage(source, (THUMB_W - dw) / 2, (THUMB_H - dh) / 2, dw, dh);
  return out.toDataURL("image/webp", 0.86);
}

/* 文字封面：书名大字 + 作者小字，底色按书名散列固定，同一本书永远是同一张脸 */
function paintTextCover(item) {
  const { title, author } = coverLabels(item);
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const g = canvas.getContext("2d");

  const hue = parseInt(hashText(title).slice(0, 4), 16) % 360;
  const grad = g.createLinearGradient(0, 0, THUMB_W, THUMB_H);
  grad.addColorStop(0, `hsl(${hue} 36% 36%)`);
  grad.addColorStop(1, `hsl(${(hue + 32) % 360} 40% 22%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, THUMB_W, THUMB_H);

  /* 这里原来画了两道「书脊」竖条。块一拉宽，缩略图按 cover 拉伸，
     那两道就变成贯穿上下的竖线，看着像布局出错——封面只留渐变和字。 */

  const fontFamily = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  const padX = 44;
  const maxWidth = THUMB_W - padX * 2;
  const size = title.length <= 6 ? 52 : title.length <= 10 ? 42 : title.length <= 16 ? 34 : 28;

  g.font = `500 ${size}px ${fontFamily}`;
  g.fillStyle = "rgba(255,255,255,0.96)";
  g.textBaseline = "top";
  /* 按字宽断行：中文没有词边界，逐字量最省事，也最不会把"《"甩到行尾 */
  const lines = [];
  let line = "";
  for (const ch of title) {
    if (g.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) lines.push(line);
  const maxLines = 4;
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    let last = shown[maxLines - 1];
    while (last && g.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    shown[maxLines - 1] = `${last}…`;
  }

  const lineHeight = Math.round(size * 1.42);
  const blockH = shown.length * lineHeight;
  let y = Math.round((THUMB_H - blockH) / 2);
  for (const text of shown) {
    g.fillText(text, padX, y);
    y += lineHeight;
  }
  /* 这里不画作者：卡片底部已经有书名和作者那一栏了，
     封面上再写一遍就是同一句话出现两次（截图里最刺眼的那条）。 */

  return canvas.toDataURL("image/webp", 0.88);
}

async function buildEbookCover(canvasId, item) {
  const meta = await store.coverEpub(canvasId, item.src, item.linked);
  if (!meta?.key) return null;
  /* 解析出来的书名作者缓存在块上：后面重建卡片、改名回退都不用再解一次书 */
  if (meta.title && !item.metaTitle) item.metaTitle = meta.title;
  if (meta.author && !item.metaAuthor) item.metaAuthor = meta.author;
  const oldKey = item.coverKey;
  item.coverKey = meta.key;
  scheduleItemsSave();
  dropOldCover(canvasId, oldKey, "", meta.key, "");
  return urlOf(canvasId, meta.key);
}

/* 判断渲染出来是不是一张白纸：不少扫描版/排版书的第一页是空白衬页，
   直接拿它当封面就是一片白。缩到 24×24 采样，墨迹少于 2% 视为空白。 */
function looksBlank(canvas) {
  const probe = document.createElement("canvas");
  probe.width = 24;
  probe.height = 24;
  const g = probe.getContext("2d", { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, 24, 24);
  const data = g.getImageData(0, 0, 24, 24).data;
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) {
    /* 透明像素的 r/g/b 全是 0：不跳过的话，一张全透明的空白页会被
       当成"满纸墨迹"，白图就这么混进书架了 */
    if (data[i + 3] < 128) continue;
    if (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235) ink += 1;
  }
  return ink < 24 * 24 * 0.015;
}

/* pdf.js 的 task.finished 对「图片型页面」会提前返回：页面内容是一整张
   XObject 图片时，绘制要等图片解码完才真的落到画布上（实测 finished 那一刻
   0% 像素，1.5 秒后才 100%）。这里盯着有没有像素，等到了再取样，最多 1 秒。 */
async function waitPainted(canvas, timeoutMs = 1000) {
  const probe = document.createElement("canvas");
  probe.width = 32;
  probe.height = 32;
  const g = probe.getContext("2d", { willReadFrequently: true });
  const started = performance.now();
  for (;;) {
    g.clearRect(0, 0, 32, 32);
    g.drawImage(canvas, 0, 0, 32, 32);
    const data = g.getImageData(0, 0, 32, 32).data;
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 16) opaque += 1;
    if (opaque > 32 * 32 * 0.01) return true;
    if (performance.now() - started > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, 90));
  }
}

async function buildPdfCover(canvasId, item) {
  const url = await store.fileUrl(canvasId, item.src, item.linked);
  let page = 1;
  let canvas = null;
  let total = 0;
  /* 最多往前翻 12 页，挑第一张真正有内容的；大多数书第一页就有字，
     不会多花渲染开销。整本前几页都空白就退回文字封面，总比一片白强。 */
  for (; page <= 12; page += 1) {
    const candidate = document.createElement("canvas");
    const slot = {};
    /* 宽度给到 600 再缩：直接按 400 渲出来字会糊，尤其扫描件 */
    const info = await renderPdfPage({ url, page, canvas: candidate, width: 600, slot });
    total = Number(info?.total) || 0;
    /* 等这一页真的画上去再判断，否则图片型页面会被当成空白跳过去 */
    const painted = await waitPainted(candidate);
    if (painted && !looksBlank(candidate)) {
      canvas = candidate;
      break;
    }
    if (total && page >= total) break;
  }
  if (!canvas) throw new Error("前几页都是空白，画一张文字封面");
  if (total > 0 && item.pageCount !== total) {
    item.pageCount = total;
  }
  const key = expectKey(item);
  const data = shrink(canvas, "contain");
  const oldKey = item.coverKey;
  await store.coverPut(canvasId, key, data);
  item.coverKey = key;
  scheduleItemsSave();
  dropOldCover(canvasId, oldKey, "", key, "");
  return urlOf(canvasId, key);
}

async function buildTextCover(canvasId, item) {
  const key = expectKey(item);
  const data = paintTextCover(item);
  const oldKey = item.coverKey;
  await store.coverPut(canvasId, key, data);
  item.coverKey = key;
  scheduleItemsSave();
  dropOldCover(canvasId, oldKey, "", key, "");
  return urlOf(canvasId, key);
}

/* 视频缩略图的封面：没有就请后端用 ffmpeg 从片子里抽一帧，存进 covers/。
 *
 * 为什么不在前端截：视频走 asset 协议，和页面不同源，drawImage 之后
 * canvas 就被污染了，toDataURL 会抛 SecurityError。交给 ffmpeg 反而更省事，
 * 也能处理浏览器解不动的编码。
 *
 * 抽帧是独立进程，几十个视频块一起抽会把机器拖住，所以这里串行排队。
 * 抽不出来（没装 ffmpeg、片子坏了）就返回 null，卡片保持渐变底。 */
let videoCoverQueue = Promise.resolve();

export async function ensureVideoCover(canvasId, item) {
  if (!canvasId || !item) return null;
  /* 用户设过封面，或者点过「移除封面」：都不再自动抽 */
  if (item.coverCustom || item.coverOff) return null;
  if (item.coverKey) {
    const cached = await urlOf(canvasId, item.coverKey);
    if (cached) return cached;
  }
  if (!item.src) return null;

  const job = `video|${canvasId}|${item.id}`;
  const running = inflight.get(job);
  if (running) return running;

  /* 真正干活的这一段放到队尾才跑：几十个视频块一起进来时，
     ffmpeg 是一个一个启动的，不会一瞬间开一堆进程 */
  const run = async () => {
    try {
      const key = `video-${item.id}-${Date.now()}.jpg`;
      const oldKey = item.coverKey;
      await store.videoCover(canvasId, item.src, Boolean(item.linked), key);
      item.coverKey = key;
      item.coverAuto = true;
      scheduleItemsSave();
      dropOldCover(canvasId, oldKey, "", key, "");
      return await urlOf(canvasId, key);
    } catch {
      return null;
    } finally {
      inflight.delete(job);
    }
  };

  const task = videoCoverQueue.then(run, run);
  videoCoverQueue = task.catch(() => {});
  inflight.set(job, task);
  return task;
}

/* 取封面地址；没有就现做一张。同一个块同时只会有一路在画，
   卡片重画、滚动反复进出视野都不会叠着生成 */
export async function ensureCover(canvasId, item) {
  if (!canvasId || !item) return null;
  /* 用户自己设过封面：一直用它，规则生成的 key 不再参与比较 */
  if (item.coverCustom && item.coverKey) {
    const custom = await urlOf(canvasId, item.coverKey);
    if (custom) return custom;
  }
  /* 只有"手里的 key 正好是现在该用的那张"才算命中：
     改了书名、作者，或者解析规则升级过，key 就变了，得重画 */
  const want = expectKey(item);
  if (item.coverKey && (!want || item.coverKey === want)) {
    const cached = await urlOf(canvasId, item.coverKey);
    if (cached) return cached;
  }

  const job = `${canvasId}|${item.id}|${item.coverKey || ""}`;
  const running = inflight.get(job);
  if (running) return running;

  const task = (async () => {
    try {
      if (item.type === "ebook") return await buildEbookCover(canvasId, item);
      if (isPdf(item)) return await buildPdfCover(canvasId, item);
      return await buildTextCover(canvasId, item);
    } catch {
      /* 生成失败不往卡片上写错误：退回文字封面，让人至少认得出是哪本书 */
      try {
        return await buildTextCover(canvasId, item);
      } catch {
        return null;
      }
    } finally {
      inflight.delete(job);
    }
  })();
  inflight.set(job, task);
  return task;
}

/* 只取用户自己设过的封面（文件 / 电子书 / 视频共用）。
   没设过就返回 null —— 视频这类块不该按书名规则硬画一张上去。 */
export async function customCoverUrl(canvasId, item) {
  if (!canvasId || !item?.coverCustom || !item.coverKey) return null;
  try {
    return await urlOf(canvasId, item.coverKey);
  } catch {
    return null;
  }
}

/* 清掉不再被引用的封面文件。只在封面攒够一轮（后端阈值 50 张）时才真扫盘，
   开关画布不会每次都去翻目录 */
export async function pruneCovers(canvasId, items) {
  if (!canvasId) return 0;
  const keep = [];
  for (const item of items || []) {
    if (item?.coverKey) keep.push(item.coverKey);
  }
  try {
    return await store.coverPrune(canvasId, keep);
  } catch {
    return 0;
  }
}

/* 自定义封面：用户挑一张图，先把原图拷进画布 images/，再从这份副本缩出封面。
   covers/ 里存的是缩略图，images/ 里留着原图 —— 导出的 .inspace 整目录打包，
   换台机器打开封面还在，也不依赖当初那张外部文件。 */
export async function applyCustomCover(canvasId, item, path) {
  const oldKey = item.coverKey;
  const oldSrc = item.coverSrc;
  const src = await store.importCanvasImage(canvasId, String(path));
  const key = await store.coverFromImage(canvasId, String(item.id), src);
  item.coverSrc = src;
  item.coverKey = key;
  item.coverCustom = true;
  /* 之前点过"移除封面"的话，这次是用户主动换一张，把那个开关放开 */
  item.coverOff = false;
  scheduleItemsSave();
  /* 一块只留一张：上一张连文件一起收掉 */
  dropOldCover(canvasId, oldKey, oldSrc, key, src);
  return urlOf(canvasId, key);
}

/* 给别的模块用：换封面时把旧的那张文件收掉（video-window 那边设完要回收入口） */
export function dropCoverFile(canvasId, key) {
  dropCover(canvasId, key);
}

/* 恢复默认封面：清掉自定义标记和 key，下次滚动到这块时按规则重画。
   拷进 images/ 的原图不删——它已经是画布自己的素材了，留着还能再用。 */
export function clearCustomCover(item) {
  const canvasId = current?.meta?.id;
  const oldKey = item.coverKey;
  const oldSrc = item.coverSrc;
  item.coverCustom = false;
  item.coverKey = "";
  item.coverSrc = "";
  /* 视频：清掉之后别又立刻自动抽一帧回来，用户点"移除"就是想看干净的渐变底 */
  if (item.type === "video") item.coverOff = true;
  scheduleItemsSave();
  /* 字段已经清空了，这里再回收不会把自己数成"还在用" */
  dropOldCover(canvasId, oldKey, oldSrc, "", "");
}
