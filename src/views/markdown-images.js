/* Markdown 正文里的相对路径图片：把 <img class="md-local-img" data-src="…">
 * 换成真能显示的地址。
 *
 * 相对路径的含义随块而变，所以解析放在后端做（那边知道画布目录、块自己的
 * 文件在哪儿、引用态的原文件在哪儿）：
 *   - Markdown 文件块：notes/<块id>/xxx.png
 *   - 画布文件块：images/xxx.png（贴图存的就是画布根下的 images/）
 *   - 引用态的 .md：图片多半就躺在原 .md 旁边
 *
 * 找不到就换成「[图片：说明]」的占位文字，别留一个碎图图标。 */

import * as store from "./canvas-store.js";

export function decodeRel(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/* 块自己的 assets 表记着「正文里写的路径 → 实际存哪」：
 * 复制块时正文里的路径会跟着换，映射表也跟着换，靠它才能对上。 */
export function noteImageRel(item, raw) {
  if (item?.assets && item.assets[raw]) return item.assets[raw];
  return raw;
}

export function replaceMissingNoteImage(img) {
  const missing = document.createElement("span");
  missing.className = "md-image-missing";
  missing.textContent = `[图片：${img.alt || "缺失"}]`;
  img.replaceWith(missing);
}

/* 把容器里所有 md-local-img 的 data-src 换成能显示的地址。
 * canvasId 为空、路径非法、文件不在了 —— 都走占位文字那条路。 */
export async function resolveMarkdownImages(container, canvasId, item) {
  if (!container || !canvasId || !item) return;
  const images = [...container.querySelectorAll("img.md-local-img")];
  for (const img of images) {
    const raw = decodeRel(img.dataset.src || "");
    if (!raw) {
      replaceMissingNoteImage(img);
      continue;
    }
    try {
      const url = await store.markdownImageUrl(
        canvasId,
        item.id,
        noteImageRel(item, raw),
        item.src,
        item.linked,
      );
      if (!img.isConnected) return;
      img.src = url;
      img.classList.remove("md-local-img");
    } catch {
      if (img.isConnected) replaceMissingNoteImage(img);
    }
  }
}
