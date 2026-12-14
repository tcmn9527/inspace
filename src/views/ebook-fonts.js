/* EPUB 书页的内置字体。
 *
 * 书页正文跑在 sandbox="allow-scripts" 的 srcdoc iframe 里，是 opaque origin：
 * 它既继承不到主文档的 @font-face，也没法 fetch /fonts/（相对路径会解析到
 * about:srcdoc，绝对路径又过不了 CORS）。所以正文里写 "LXGW WenKai" 找不到字体，
 * 一路回退到微软雅黑 —— 这就是「EPUB 里的霞鹜文楷跟界面不一样」的根因。
 *
 * 解法：把软件界面那套字体的字节读出来，拼成 data: URL 的 @font-face，
 * 作为书页 HTML 的一部分随 srcdoc 一起送进去。字节只从磁盘读一次并缓存；
 * 浏览器按 unicode-range 按需激活分片，真正解码的只是正文用到的那几片。
 * 这条路径不碰 sandbox、不动滚动链，跟主文档用同一份字体文件、同一个字体栈。 */

let fontCssPromise = null;

/* 主文档（dev 是 http://127.0.0.1:1430/，打包后是 asset 协议）下的绝对地址 */
const asset = (p) => new URL(p, document.baseURI).href;

const B64_CHUNK = 0x8000;
function toBase64(buf) {
  const u8 = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < u8.length; i += B64_CHUNK) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + B64_CHUNK));
  }
  return btoa(bin);
}

/* 把一段 CSS 里所有 woff2 的 url() 换成 data: URL。
   replace 回调不能 await，所以先把 url 收集齐、并行取回做成映射，再一次性替换。 */
async function inlineCss(cssText, resolveUrl) {
  const re = /url\(\s*['"]?([^'")]+)['"]?\s*\)/g;
  const found = [...cssText.matchAll(re)].map((m) => m[1]).filter((u) => /\.woff2?($|\?)/i.test(u));
  const map = new Map();
  await Promise.all([...new Set(found)].map(async (u) => {
    const resp = await fetch(resolveUrl(u));
    if (!resp.ok) throw new Error(`字体加载失败: ${u} (${resp.status})`);
    map.set(u, `data:font/woff2;base64,${toBase64(await resp.arrayBuffer())}`);
  }));
  return cssText.replace(re, (full, raw) => (map.has(raw) ? `url("${map.get(raw)}")` : full));
}

/* styles.css 里 Manrope 的两段 @font-face（正文拉丁部分），
   从源码里挑出来，避免和主文档各写一份、将来改了不同步。 */
function latinFaces(appCss) {
  return (appCss.match(/@font-face\s*\{[^}]*font-family:\s*["']Manrope["'][^}]*\}/g) || []).join("\n");
}

async function buildFontCss() {
  const dir = "./fonts/lxgw-wenkai/";
  const [regularSrc, boldSrc, appCss] = await Promise.all([
    fetch(asset(dir + "regular.css")).then((r) => r.text()),
    fetch(asset(dir + "bold.css")).then((r) => r.text()),
    fetch(asset("./styles.css")).then((r) => r.text()),
  ]);
  const inSub = (u) => asset(dir + u.replace(/^\.\//, ""));
  const inRoot = (u) => asset(u.replace(/^\.\//, ""));
  const [regular, bold, manrope] = await Promise.all([
    inlineCss(regularSrc, inSub),
    inlineCss(boldSrc, inSub),
    inlineCss(latinFaces(appCss), inRoot),
  ]);
  return `${regular}\n${bold}\n${manrope}`;
}

/* 生成一次、全程缓存。失败时清空缓存允许重试，并让正文退回系统字体而非卡死。 */
export function ensureEbookFontCss() {
  if (!fontCssPromise) {
    fontCssPromise = buildFontCss().catch((err) => {
      fontCssPromise = null;
      console.warn("[ebook-fonts] 内置字体准备失败，正文回退系统字体", err);
      return "";
    });
  }
  return fontCssPromise;
}

/* 把内联字体样式塞进后端生成的书页 HTML。
   放在 </head> 前，成为文档自己的 @font-face；原本那段正文样式不用动。 */
export function withEbookFonts(html, css) {
  if (!css || !html) return html;
  const style = `<style data-ebook-fonts>${css}</style>`;
  return html.includes("</head>") ? html.replace("</head>", `${style}</head>`) : style + html;
}

/* 主题首帧种子：把阅读层此刻生效的颜色/字体/字号直接写进书页 HTML，
   让新文档第一帧就是正确样式，不必等 iframe load 后 postMessage 再改一遍。
   postMessage 仍保留（换主题/字号即时生效），这里只消除建文档那一帧的闪烁。
   传进来的值来自 getComputedStyle，是 CSS 颜色/字体栈字面量；仍按属性白名单过滤，
   只接受 --reader-* 变量，避免把任何外来文本拼进 style。 */
const SEED_KEYS = {
  bg: "--reader-bg",
  fg: "--reader-fg",
  quote: "--reader-quote",
  link: "--reader-link",
  line: "--reader-line",
  family: "--reader-font-family",
};
export function withEbookSeed(html, seed) {
  if (!html || !seed) return html;
  const vars = [];
  for (const [key, name] of Object.entries(SEED_KEYS)) {
    const value = seed[key];
    if (typeof value === "string" && value && value.length < 400 && !/[{}<>]/.test(value)) {
      vars.push(`${name}:${value}`);
    }
  }
  const px = Number(seed.px);
  const size = px >= 12 && px <= 40 ? `font-size:${px}px;` : "";
  if (!vars.length && !size) return html;
  const style = `<style data-ebook-seed>:root{${vars.join(";")}${vars.length && size ? ";" : ""}}${size ? `:root body{${size}}` : ""}</style>`;
  return html.includes("</head>") ? html.replace("</head>", `${style}</head>`) : style + html;
}
