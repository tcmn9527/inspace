/* article-meta.js —— 从文章 JSON（blocks[].html）里算卡片要用的轻量信息：
   标题、摘要（第一段纯文本）、字数、段数。公众号 / 头条共用；
   块上存这几个字段，画布卡片重开画布时不用读文件就能直接画。
   叶子模块，不 import 任何业务代码。 */

function stripHtml(html) {
  const raw = String(html || "");
  if (!raw) return "";
  if (typeof document === "undefined") return raw.replace(/<[^>]*>/g, " ");
  const box = document.createElement("div");
  box.innerHTML = raw;
  box.querySelectorAll("style, script").forEach((node) => node.remove());
  return (box.textContent || "").replace(/\s+/g, " ").trim();
}

/* 摘要裁到一句话能看完的长度，留着后面补省略号 */
export function clipExcerpt(text, max = 72) {
  const chars = [...String(text || "").trim()];
  if (chars.length <= max) return chars.join("");
  return `${chars.slice(0, max).join("")}…`;
}

/* data: { title, blocks } → { title, excerpt, wordCount, paraCount }
   blocks 里每块一份 html；图片等无文字的块不算段落。 */
export function articleCardMeta(data) {
  const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
  let chars = 0;
  let paras = 0;
  let first = "";
  for (const b of blocks) {
    if (!b) continue;
    const text = stripHtml(b.html ?? b.text ?? "");
    if (!text) continue;
    paras += 1;
    if (!first) first = text;
    chars += [...text.replace(/\s/g, "")].length;
  }
  return {
    title: typeof data?.title === "string" ? data.title.trim() : "",
    excerpt: clipExcerpt(first, 72),
    wordCount: chars,
    paraCount: paras,
  };
}

/* 把算出来的摘要/字数/段数写到块上（不负责落盘，调用方决定何时 scheduleItemsSave） */
export function applyArticleCardMeta(item, data) {
  const meta = articleCardMeta(data);
  if (meta.title && !item.title) item.title = meta.title;
  item.excerpt = meta.excerpt;
  item.wordCount = meta.wordCount;
  item.paraCount = meta.paraCount;
  return meta;
}
