/* Markdown 代码块（方案 B · 悬浮胶囊）：
 *   - 只渲染结构：语言胶囊 / 行数 + 右上角「换行显示」「复制」胶囊 + 带行号的逐行内容；
 *   - 交互交给 bindMarkdownCodeBlocks 做事件委托，正文重渲染后不用重新绑定；
 *   - 换行状态按「容器 + 第几个代码块」记在 WeakMap 里：编辑态预览每敲一下都会重渲染整篇，
 *     刚点开的换行不能跟着丢；阅读层勾选任务重渲染时同理；
 *   - 复制永远拼「原始代码行」，不把行号带进剪贴板。 */

const ICON_WRAP =
  '<svg viewBox="0 0 16 16" class="ic ic-wrap" aria-hidden="true">' +
    '<path d="M2.5 4h7.6a2.6 2.6 0 0 1 0 5.2H5.9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
    '<path d="M7.9 6.8 5.5 9.2l2.4 2.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M2.5 11.7h2.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
  '</svg>';

const ICON_COPY =
  '<svg viewBox="0 0 16 16" class="ic ic-copy" aria-hidden="true">' +
    '<rect x="5.3" y="5.3" width="7.8" height="7.8" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
    '<path d="M3.4 10.6V4.5c0-1 .7-1.8 1.7-1.8h5.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' +
  '</svg>';

const ICON_CHECK =
  '<svg viewBox="0 0 16 16" class="ic ic-check" aria-hidden="true">' +
    '<path d="m3.2 8.4 3.1 3.1 6.6-7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';

const ZERO_WIDTH = "\u200B";

/* 常见围栏语言别名 → 展示名；不在表里的就照原样显示（不认识的代码块不至于被吞掉名字） */
const LANG_LABELS = {
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  mjs: "JavaScript",
  cjs: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  sh: "Bash",
  bash: "Bash",
  shell: "Shell",
  zsh: "Zsh",
  powershell: "PowerShell",
  ps1: "PowerShell",
  pwsh: "PowerShell",
  json: "JSON",
  jsonc: "JSON",
  json5: "JSON5",
  html: "HTML",
  htm: "HTML",
  xml: "XML",
  svg: "SVG",
  css: "CSS",
  scss: "SCSS",
  sass: "Sass",
  less: "Less",
  md: "Markdown",
  markdown: "Markdown",
  py: "Python",
  python: "Python",
  java: "Java",
  kotlin: "Kotlin",
  kt: "Kotlin",
  scala: "Scala",
  c: "C",
  h: "C",
  cpp: "C++",
  "c++": "C++",
  cc: "C++",
  cxx: "C++",
  csharp: "C#",
  cs: "C#",
  go: "Go",
  golang: "Go",
  rust: "Rust",
  rs: "Rust",
  swift: "Swift",
  objc: "Objective-C",
  php: "PHP",
  ruby: "Ruby",
  rb: "Ruby",
  lua: "Lua",
  dart: "Dart",
  sql: "SQL",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  ini: "INI",
  conf: "Config",
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
  makefile: "Makefile",
  make: "Makefile",
  diff: "Diff",
  patch: "Diff",
  graphql: "GraphQL",
  vue: "Vue",
  svelte: "Svelte",
  nginx: "Nginx",
  http: "HTTP",
  text: "纯文本",
  txt: "纯文本",
  plaintext: "纯文本",
  plain: "纯文本",
};

function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

export function languageLabel(lang) {
  const raw = String(lang || "").trim();
  if (!raw) return "代码";
  return LANG_LABELS[raw.toLowerCase()] || raw;
}

function wrapTitle(on) {
  return on ? "关闭自动换行，恢复横向滚动" : "开启自动换行";
}

/* 把一段围栏代码渲染成方案 B 的 DOM 字符串。
   text 是 marked 给的原始代码文本（末尾通常带一个换行，去掉它再逐行拆）。 */
export function renderCodeBlockHtml(lang, text) {
  const langKey = String(lang || "").trim().toLowerCase();
  const label = languageLabel(lang);
  const raw = String(text ?? "").replace(/\n$/, "");
  const lines = raw.split("\n");
  const count = lines.length;
  const digits = Math.max(2, String(count).length);
  const langAttr = langKey ? ` data-md-code-lang="${escapeHtml(langKey)}"` : "";

  const rows = lines.map((line, index) => {
    const shown = line === "" ? ZERO_WIDTH : escapeHtml(line);
    return (
      '<div class="md-code-row">' +
        `<span class="md-code-num" aria-hidden="true">${index + 1}</span>` +
        `<code class="md-code-line">${shown}</code>` +
      '</div>'
    );
  }).join("");

  const countText = `${count} 行`;
  return (
    `<div class="md-code"${langAttr} style="--ln-digits:${digits}">` +
      '<div class="md-code-head">' +
        '<div class="md-code-info">' +
          `<span class="md-code-tag">${escapeHtml(label)}</span>` +
          `<span class="md-code-meta">${countText}</span>` +
        '</div>' +
        '<div class="md-code-actions">' +
          `<button type="button" class="code-btn code-btn-wrap" data-md-code-act="wrap" aria-pressed="false" aria-label="换行显示" title="${wrapTitle(false)}">` +
            `${ICON_WRAP}<span class="btn-label">换行显示</span>` +
          '</button>' +
          `<button type="button" class="code-btn code-btn-copy" data-md-code-act="copy" aria-label="复制代码" title="复制代码">` +
            `${ICON_COPY}${ICON_CHECK}<span class="btn-label">复制</span>` +
          '</button>' +
        '</div>' +
      '</div>' +
      `<div class="md-code-scroll" role="region" aria-label="${escapeHtml(label)} 代码块，共 ${count} 行">` +
        `<div class="md-code-lines">${rows}</div>` +
      '</div>' +
    '</div>'
  );
}

/* ---------- 交互与状态 ---------- */

/* container -> Map<文档 key, Set<代码块序号>>：开启了自动换行的块。
   容器可能被同一份阅读层的不同文档复用（关闭再打开另一份文件），所以再按文档 key 分开记。 */
const wrapState = new WeakMap();
const activeStateKey = new WeakMap();
const boundContainers = new WeakSet();
let toastTimer = 0;

function wrapSetFor(container, key) {
  let map = wrapState.get(container);
  if (!map) {
    map = new Map();
    wrapState.set(container, map);
  }
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  return set;
}

function setWrap(box, on) {
  box.classList.toggle("is-wrap", on);
  const btn = box.querySelector('[data-md-code-act="wrap"]');
  if (!btn) return;
  const text = on ? "取消换行" : "换行显示";
  btn.setAttribute("aria-pressed", String(on));
  btn.title = wrapTitle(on);
  btn.setAttribute("aria-label", text);
  const label = btn.querySelector(".btn-label");
  if (label) label.textContent = text;
  if (on) {
    const sc = box.querySelector(".md-code-scroll");
    if (sc) sc.scrollLeft = 0;
  }
}

function restoreWrap(container, key) {
  const set = wrapState.get(container)?.get(key);
  if (!set) return;
  const boxes = [...container.querySelectorAll(".md-code")];
  boxes.forEach((box, index) => setWrap(box, set.has(index)));
}

/* 从逐行 DOM 还原原始代码（空行占位符还原成空串），复制不带行号 */
function rawCodeOf(box) {
  return [...box.querySelectorAll(".md-code-line")]
    .map((line) => {
      const text = line.textContent || "";
      return text === ZERO_WIDTH ? "" : text;
    })
    .join("\n");
}

function legacyCopy(value) {
  try {
    const box = document.createElement("textarea");
    box.value = value;
    box.setAttribute("readonly", "");
    box.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.append(box);
    box.select();
    const ok = document.execCommand("copy");
    box.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      /* WebView 偶尔拿不到焦点，退回 execCommand */
    }
  }
  return legacyCopy(value);
}

/* 和画布导出共用的 .canvas-toast 样式；不 import export.js，避免 dom-files → markdown →
   markdown-code → export → canvas 的循环依赖 */
function notify(text) {
  const host = document.body.classList.contains("is-reading")
    ? document.getElementById("reader-root") || document.getElementById("canvas-stage")
    : document.getElementById("canvas-stage");
  if (!host) return;
  let el = host.querySelector(".canvas-toast");
  if (!el) {
    el = document.createElement("p");
    el.className = "canvas-toast";
    host.append(el);
  }
  el.textContent = text;
  el.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("is-on"), 1800);
}

async function copyBlock(box, btn) {
  const text = rawCodeOf(box);
  const count = box.querySelectorAll(".md-code-row").length;
  const ok = await copyText(text);
  if (!ok) {
    notify("复制失败，请手动选择代码");
    return;
  }
  const label = btn.querySelector(".btn-label");
  btn.classList.add("is-done");
  if (label) label.textContent = "已复制";
  btn.title = "已复制到剪贴板";
  btn.setAttribute("aria-label", "已复制");
  notify(`已复制 ${count} 行代码`);
  clearTimeout(btn._mdCodeDoneTimer);
  btn._mdCodeDoneTimer = window.setTimeout(() => {
    btn.classList.remove("is-done");
    if (label) label.textContent = "复制";
    btn.title = "复制代码";
    btn.setAttribute("aria-label", "复制代码");
  }, 1700);
}

function onCodeClick(container, event) {
  const btn = event.target.closest?.("[data-md-code-act]");
  if (!btn) return;
  const box = btn.closest(".md-code");
  if (!box || !container.contains(box)) return;
  event.preventDefault();
  event.stopPropagation();

  if (btn.dataset.mdCodeAct === "wrap") {
    const on = !box.classList.contains("is-wrap");
    const index = [...container.querySelectorAll(".md-code")].indexOf(box);
    const set = wrapSetFor(container, activeStateKey.get(container) || "default");
    if (index >= 0) {
      if (on) set.add(index);
      else set.delete(index);
    }
    setWrap(box, on);
    return;
  }
  if (btn.dataset.mdCodeAct === "copy") {
    void copyBlock(box, btn);
  }
}

/* 正文 innerHTML 换完就调一次：恢复换行状态；首次遇到容器时挂上委托监听。
   按钮上的 pointerdown / dblclick 不往画布冒泡——在画布文件卡里点按钮不该选中、拖走或双击编辑卡片。 */
export function bindMarkdownCodeBlocks(container, stateKey = "default") {
  if (!container || !container.querySelector(".md-code")) return;
  activeStateKey.set(container, String(stateKey || "default"));
  restoreWrap(container, activeStateKey.get(container));
  if (boundContainers.has(container)) return;
  boundContainers.add(container);

  container.addEventListener("click", (event) => onCodeClick(container, event));
  const stopActionEvents = (event) => {
    if (event.target.closest?.(".md-code-actions")) event.stopPropagation();
  };
  container.addEventListener("pointerdown", stopActionEvents);
  container.addEventListener("dblclick", stopActionEvents);
}