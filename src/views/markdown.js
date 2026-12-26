import { renderCodeBlockHtml } from "./markdown-code.js";

/* Markdown 渲染：内嵌 marked（src/vendor/marked.umd.js，MIT），这里只管三件事：
 *
 *   1. 原始 HTML 一律转义 —— .md 是磁盘上的外部文件，不能让里面的 <script>
 *      在 WebView 里跑起来（能拿到 window.__TAURI__）；
 *   2. 链接 / 图片协议白名单，javascript:、data: 之类直接丢掉；
 *   3. 其余语法（标题、表格、任务列表、代码块、删除线…）全部交给 GFM。
 *
 * 渲染结果是纯字符串，调用方塞进容器的 innerHTML。 */

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/* 1×1 透明图：相对路径的图还没解析出来时先顶上，
   免得浏览器给一个空 src 画个碎图图标出来。 */
const BLANK_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

/* 只放行明确的几种协议，锚点放行；其余（含相对路径）一律返回空串 */
function safeUrl(raw) {
  const url = String(raw ?? "").trim();
  if (!url) return "";
  if (/^(https?:|mailto:|tel:)/i.test(url)) return url;
  if (url.startsWith("#")) return url;
  return "";
}

const marked = window.marked;

/* 只放行一种行内 HTML：<span style="color:#rgb"> / <span style="background-color:#rgb">
   以及对应的闭合标签。这是「文字颜色 / 背景色」工具栏写进去的那一种，
   其它任何 HTML 仍然一律转义。 */
const SAFE_SPAN = /^<\/?span(?:\s+style="(?:color|background-color):#[0-9a-fA-F]{3,8}")?>$/;

marked.use({
  gfm: true,
  // 单个换行也渲染成 <br>：编辑器里回车换到第几行，预览里就显示在第几行（所见即所得）。
  breaks: true,
  renderer: {
    // 块级 / 行内 HTML 都走这里：默认整段转义，只有上面那种 span 放行
    html(token) {
      const text = String(token.text ?? "").trim();
      if (SAFE_SPAN.test(text)) return text;
      return escapeHtml(token.text);
    },
    link(token) {
      const text = this.parser.parseInline(token.tokens);
      const href = safeUrl(token.href);
      if (!href) return text;
      const title = token.title ? ` title="${escapeHtml(token.title)}"` : "";
      return `<a href="${escapeHtml(href)}"${title} rel="noreferrer noopener">${text}</a>`;
    },
    image(token) {
      const alt = escapeHtml(token.text);
      const href = String(token.href || "").trim();
      const title = token.title ? ` title="${escapeHtml(token.title)}"` : "";
      if (!href) return `<span class="md-image-missing">[图片：${alt || "未指定"}]</span>`;
      // 网络图片 / 内联图直接给 src
      if (/^(https?:|data:)/i.test(href)) {
        /* 只写了协议没写主机（https://）不是能用的地址：
           让浏览器去撞只会得到一个碎图图标，不如老实说缺了 */
        if (/^https?:\/\/(?:\/|$)/i.test(href)) {
          return `<span class="md-image-missing">[图片：${alt || "地址不完整"}]</span>`;
        }
        return `<img src="${escapeHtml(href)}" alt="${alt}"${title} loading="lazy">`;
      }
      // 其它协议（javascript: 等）一律丢弃
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
        return `<span class="md-image-missing">[图片：${alt || "不支持"}]</span>`;
      }
      /* 相对路径：先给一张 1×1 的透明图占位，别让浏览器空转出一个碎图图标；
         真地址由 markdown-images.js 按文件目录解析后换上去。 */
      return `<img class="md-local-img" data-src="${escapeHtml(href)}" src="${BLANK_PIXEL}" alt="${alt}"${title} loading="lazy">`;
    },
    /* 代码块：```mermaid 的不是代码，是图表。
       先把源码原样留着（图表还没渲出来时至少看得见字），
       markdown-charts.js 再把它换成 SVG。 */
    code(token) {
      const lang = String(token.lang || "").trim().split(/\s+/)[0].toLowerCase();
      const text = String(token.text || "").replace(/\n$/, "");
      if (lang === "mermaid") {
        return `<div class="md-mermaid" data-md-mermaid data-md-src="${escapeHtml(text)}">` +
          `<pre class="md-mermaid-src"><code>${escapeHtml(text)}</code></pre></div>`;
      }
      /* 普通代码块交给 markdown-code.js 出结构（语言胶囊 / 行号 / 换行 / 复制按钮） */
      return renderCodeBlockHtml(lang, token.text);
    },
  },
});

export function renderMarkdown(source) {
  try {
    return marked.parse(String(source ?? ""));
  } catch (err) {
    return `<pre class="md-error">Markdown 渲染失败：${escapeHtml(err?.message || err)}</pre>`;
  }
}
