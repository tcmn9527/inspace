/* Markdown 编辑态「图片」按钮的来源选择。
 *
 * 点工具栏的「图片」先弹一个小菜单：从画布选择 / 从本地导入。
 *   - 从画布选择：弹层列出所有画布里的图片 / 图表（可搜索、筛选），
 *     选一张后由调用方读图、复制进当前 Markdown 的图床并插入；
 *   - 从本地导入：直接触发调用方准备好的文件选择框。
 *
 * 弹层挂到 .reader-root（阅读器里）或 body（画布内 Markdown 编辑），
 * 颜色全部由主题变量派生，样式在 styles/md-image-picker.css。 */

const ICONS = {
  picture:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="15" height="13" rx="3"/><circle cx="7.1" cy="8" r="1.25"/><path d="M3.6 14.2l3.9-3.5 3.1 2.5 2.4-2 3.4 3"/></svg>',
  upload:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5v8.6"/><path d="M6.6 8.9L10 12.3l3.4-3.4"/><path d="M3.5 13.4v1.8a1.7 1.7 0 001.7 1.7h9.6a1.7 1.7 0 001.7-1.7v-1.8"/></svg>',
  search:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="8.8" cy="8.8" r="5.2"/><path d="M12.8 12.8l4 4"/></svg>',
  chart:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 16.5h13"/><rect x="5" y="9" width="2.6" height="5.5" rx="1"/><rect x="8.7" y="5.5" width="2.6" height="9" rx="1"/><rect x="12.4" y="7.4" width="2.6" height="7.1" rx="1"/></svg>',
};

const FILTERS = [
  { id: "all", label: "全部" },
  { id: "current", label: "当前画布" },
  { id: "image", label: "图片" },
  { id: "chart", label: "图表" },
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, className = "") {
  const span = el("span", `md-img-icon ${className}`.trim());
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = ICONS[name] || "";
  return span;
}

/* ---------- 来源选择小菜单 ---------- */

let activePopClose = null;

export function closeImageSourcePopover() {
  activePopClose?.();
}

export function openImageSourcePopover({
  anchor,
  root,
  onCanvas,
  onLocal,
  returnFocus = null,
  labels = null,
}) {
  closeImageSourcePopover();
  if (!anchor || !anchor.isConnected) return;
  const host = root?.isConnected ? root : document.body;
  let closed = false;
  let startTimer = 0;

  const pop = el("div", "md-img-source-pop");
  pop.setAttribute("role", "menu");
  pop.setAttribute("aria-label", "选择图片来源");

  function addItem(source, iconName, title, desc, disabled, onClick) {
    const btn = el("button", "md-img-source-item");
    btn.type = "button";
    btn.dataset.source = source;
    btn.setAttribute("role", "menuitem");
    const badge = el("span", "md-img-source-icon");
    badge.append(icon(iconName));
    const texts = el("span", "md-img-source-text");
    texts.append(el("b", "", title), el("small", "", desc));
    btn.append(badge, texts);
    if (disabled) {
      btn.disabled = true;
      btn.title = "当前环境读不到画布图片";
    }
    btn.addEventListener("click", () => {
      if (disabled) return;
      close(false);
      onClick?.();
    });
    return btn;
  }

  const canvasCopy = labels?.canvas || {};
  const localCopy = labels?.local || {};
  pop.append(
    addItem(
      "canvas",
      "picture",
      canvasCopy.title || "从画布选择",
      canvasCopy.desc || "挑一张画布里的图片或图表",
      typeof onCanvas !== "function",
      onCanvas,
    ),
    addItem(
      "local",
      "upload",
      localCopy.title || "从本地导入",
      localCopy.desc || "从电脑里选一张图片，复制进画布",
      typeof onLocal !== "function",
      onLocal,
    ),
  );

  function onOutside(e) {
    if (pop.contains(e.target) || anchor.contains(e.target)) return;
    close(false);
  }
  /* 焦点还留在正文 textarea 上：菜单开着时把按键按住，别让字打进正文，
     也挡住阅读器 / 画布的全局快捷键（Esc 只关菜单，不退出编辑）。 */
  function onKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === "Tab") {
      close(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  function onKeyUp(e) {
    if (!closed) e.stopPropagation();
  }
  function onViewportChange(e) {
    if (pop.contains(e.target)) return;
    close(false);
  }

  function close(refocus) {
    if (closed) return;
    closed = true;
    if (activePopClose === close) activePopClose = null;
    clearTimeout(startTimer);
    document.removeEventListener("pointerdown", onOutside, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("resize", onViewportChange);
    window.removeEventListener("scroll", onViewportChange, true);
    pop.remove();
    if (refocus) returnFocus?.focus?.({ preventScroll: true });
  }
  activePopClose = close;

  /* 冒泡阶段挡事件：按钮自己的 click 先跑完，再由这里拦住 document 上的
     关菜单 / 画布拖动 / 快捷键逻辑。 */
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "contextmenu", "wheel"]) {
    pop.addEventListener(type, (e) => e.stopPropagation());
  }

  host.append(pop);
  const ar = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  const margin = 8;
  const left = Math.min(Math.max(margin, ar.left), Math.max(margin, window.innerWidth - pr.width - margin));
  let top = ar.bottom + 8;
  if (top + pr.height > window.innerHeight - margin) {
    top = Math.max(margin, ar.top - pr.height - 8);
  }
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;

  startTimer = window.setTimeout(() => {
    if (closed) return;
    document.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
  }, 0);
}

/* ---------- 画布图片选择弹层 ---------- */

export function openCanvasImagePicker({
  root,
  list,
  thumb = null,
  currentCanvasId = "",
  onPick,
  returnFocus = null,
  title = "从画布选择图片",
  desc = "选一张图片或图表，复制一份插入到当前 Markdown 的光标位置",
  footHint = "点选一张即可插入到光标位置",
  allowCharts = true,
  emptyTitle = "",
  emptyDesc = "",
}) {
  if (typeof list !== "function" || typeof onPick !== "function") return;
  const host = root?.isConnected ? root : document.body;
  const filterList = allowCharts ? FILTERS : FILTERS.filter((item) => item.id !== "chart");
  let closed = false;
  let busy = false;
  let rows = [];
  let query = "";
  let filter = "all";
  let filtered = [];
  let renderGen = 0;
  let thumbQueue = [];
  let activeThumbs = 0;
  let thumbObserver = null;
  let searchTimer = 0;

  const overlay = el("div", "md-img-picker-overlay");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", title);

  const panel = el("div", "md-img-picker-panel");

  /* 头部 */
  const head = el("header", "md-img-picker-head");
  const badge = el("div", "md-img-picker-badge");
  badge.append(icon("picture"));
  const titles = el("div", "md-img-picker-titles");
  titles.append(
    el("h3", "md-img-picker-title", title),
    el("p", "md-img-picker-desc", desc),
  );
  const closeBtn = el("button", "md-img-picker-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "关闭");
  closeBtn.title = "关闭（Esc）";
  head.append(badge, titles, closeBtn);

  /* 搜索 + 筛选 */
  const searchbar = el("div", "md-img-picker-searchbar");
  const searchWrap = el("label", "md-img-picker-search");
  searchWrap.append(icon("search"));
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "搜索图片名称或所在画布…";
  search.autocomplete = "off";
  search.spellcheck = false;
  search.setAttribute("aria-label", "搜索画布图片");
  searchWrap.append(search);
  const filters = el("div", "md-img-picker-filters");
  const filterBtns = new Map();
  for (const item of filterList) {
    const btn = el("button", "md-img-picker-filter", item.label);
    btn.type = "button";
    btn.dataset.filter = item.id;
    btn.setAttribute("aria-pressed", item.id === filter ? "true" : "false");
    btn.classList.toggle("is-on", item.id === filter);
    btn.addEventListener("click", () => setFilter(item.id));
    filterBtns.set(item.id, btn);
    filters.append(btn);
  }
  searchbar.append(searchWrap, filters);

  const errorBar = el("div", "md-img-picker-error");
  errorBar.hidden = true;
  errorBar.setAttribute("role", "alert");

  const grid = el("div", "md-img-picker-grid");
  const foot = el("footer", "md-img-picker-foot");
  const hint = el("span", "md-img-picker-foot-hint", footHint);
  const count = el("span", "md-img-picker-count", "");
  foot.append(hint, count);

  panel.append(head, searchbar, errorBar, grid, foot);
  overlay.append(panel);
  host.append(overlay);

  function isHere(row) {
    if (!currentCanvasId) return false;
    return row.item?.canvasId === currentCanvasId || String(row.id || "").startsWith(`${currentCanvasId}/`);
  }

  function setError(message) {
    if (message) {
      errorBar.textContent = message;
      errorBar.hidden = false;
    } else {
      errorBar.hidden = true;
      errorBar.textContent = "";
    }
  }

  function disconnectObserver() {
    if (thumbObserver) {
      thumbObserver.disconnect();
      thumbObserver = null;
    }
  }

  function setBusy(next, card = null) {
    busy = Boolean(next);
    overlay.classList.toggle("is-busy", busy);
    closeBtn.disabled = busy;
    search.disabled = busy;
    filterBtns.forEach((btn) => {
      btn.disabled = busy;
    });
    if (!busy) {
      grid.querySelectorAll(".md-img-card.is-picking").forEach((node) => node.classList.remove("is-picking"));
    } else if (card) {
      card.classList.add("is-picking");
    }
  }

  function showGridMessage({ spinner = false, iconName = "picture", title, desc = "", actionLabel = "", onAction = null }) {
    disconnectObserver();
    grid.textContent = "";
    const box = el("div", "md-img-picker-empty");
    if (spinner) {
      const sp = el("span", "md-img-picker-spinner");
      sp.setAttribute("aria-hidden", "true");
      box.append(sp);
    } else {
      const ic = el("span", "md-img-picker-empty-icon");
      ic.append(icon(iconName));
      box.append(ic);
    }
    box.append(el("b", "", title));
    if (desc) box.append(el("span", "md-img-picker-empty-desc", desc));
    if (actionLabel && typeof onAction === "function") {
      const btn = el("button", "md-img-picker-retry", actionLabel);
      btn.type = "button";
      btn.addEventListener("click", onAction);
      box.append(btn);
    }
    grid.append(box);
  }

  function requestThumb(card) {
    if (!thumb || !card || !card.isConnected || card._thumbRequested) return;
    card._thumbRequested = true;
    thumbQueue.push({ card, gen: renderGen, row: card._row });
    pumpThumbs();
  }

  function pumpThumbs() {
    while (activeThumbs < 2 && thumbQueue.length) {
      const job = thumbQueue.shift();
      if (!job || job.gen !== renderGen || !job.card.isConnected) continue;
      activeThumbs += 1;
      Promise.resolve()
        .then(() => thumb(job.row.item))
        .then((url) => {
          if (closed || job.gen !== renderGen || !job.card.isConnected) return;
          const img = job.card._img;
          if (!url || !img) return;
          img.onload = () => img.classList.add("is-loaded");
          img.onerror = () => {
            img.removeAttribute("src");
            img.classList.remove("is-loaded");
          };
          img.src = url;
        })
        .catch(() => {})
        .finally(() => {
          activeThumbs -= 1;
          if (!closed) pumpThumbs();
        });
    }
  }

  function buildCard(row) {
    const card = el("button", "md-img-card");
    card.type = "button";
    card.dataset.id = row.id || "";
    const here = isHere(row);
    card.classList.toggle("is-here", here);

    const thumbWrap = el("span", "md-img-card-thumb");
    const ph = el("span", "md-img-card-ph");
    ph.append(icon(row.type === "chart" ? "chart" : "picture"));
    thumbWrap.append(ph);
    const img = document.createElement("img");
    img.alt = "";
    img.draggable = false;
    thumbWrap.append(img);
    thumbWrap.append(el("span", "md-img-card-type", row.type === "chart" ? "图表" : "图片"));
    if (here) thumbWrap.append(el("span", "md-img-card-here", "当前画布"));

    const meta = el("span", "md-img-card-meta");
    const name = el("span", "md-img-card-name", row.label || "图片");
    name.title = row.label || "图片";
    const sub = el("span", "md-img-card-sub", row.sub || "");
    sub.title = row.sub || "";
    meta.append(name, sub);

    const spinner = el("span", "md-img-card-spinner");
    spinner.setAttribute("aria-hidden", "true");
    card.append(thumbWrap, meta, spinner);
    card._row = row;
    card._img = img;
    card.addEventListener("click", () => pick(row, card));
    return card;
  }

  function filteredRows() {
    const tokens = query.split(/\s+/).filter(Boolean);
    return rows.filter((row) => {
      if (filter === "current" && !isHere(row)) return false;
      if (filter === "image" && row.type !== "image") return false;
      if (filter === "chart" && row.type !== "chart") return false;
      if (!tokens.length) return true;
      const hay = row.search || `${row.label || ""} ${row.sub || ""}`.toLowerCase();
      return tokens.every((token) => hay.includes(token));
    });
  }

  function clearFilters() {
    clearTimeout(searchTimer);
    search.value = "";
    query = "";
    filter = "all";
    filterBtns.forEach((btn, key) => {
      btn.classList.toggle("is-on", key === "all");
      btn.setAttribute("aria-pressed", key === "all" ? "true" : "false");
    });
    render();
  }

  function setFilter(id) {
    if (busy || filter === id) return;
    filter = id;
    filterBtns.forEach((btn, key) => {
      btn.classList.toggle("is-on", key === id);
      btn.setAttribute("aria-pressed", key === id ? "true" : "false");
    });
    render();
  }

  function render() {
    if (closed) return;
    renderGen += 1;
    disconnectObserver();
    thumbQueue = [];
    grid.textContent = "";
    grid.scrollTop = 0;
    filtered = filteredRows();
    count.textContent = rows.length ? `${filtered.length} / ${rows.length} 张` : "0 张";

    if (!rows.length) {
      showGridMessage({
        iconName: "picture",
        title: emptyTitle || (allowCharts ? "画布上还没有图片" : "画布上还没有图片面板"),
        desc:
          emptyDesc ||
          (allowCharts
            ? "先在画布上放一张图片或图表，或者关掉这个窗口，从本地导入一张。"
            : "先在画布上放一张图片，或者关掉这个窗口，从本地选一张。"),
        actionLabel: "重新扫描",
        onAction: load,
      });
      count.textContent = "0 张";
      return;
    }
    if (!filtered.length) {
      showGridMessage({
        iconName: "search",
        title: "没有匹配的图片",
        desc:
          filter === "current"
            ? "当前画布没有符合条件的图片，切到「全部」看看其他画布。"
            : "换个关键词，或切换筛选条件试试。",
        actionLabel: "清除筛选",
        onAction: clearFilters,
      });
      return;
    }

    thumbObserver =
      "IntersectionObserver" in window
        ? new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                thumbObserver?.unobserve(entry.target);
                requestThumb(entry.target);
              }
            },
            { root: grid, rootMargin: "180px 0px" },
          )
        : null;

    const cards = filtered.map(buildCard);
    const frag = document.createDocumentFragment();
    for (const card of cards) frag.append(card);
    grid.append(frag);
    for (const card of cards) {
      if (thumbObserver) thumbObserver.observe(card);
      else requestThumb(card);
    }
  }

  async function load() {
    setError("");
    setBusy(false);
    showGridMessage({
      spinner: true,
      title: "正在扫描画布…",
      desc: "把各画布里的图片和图表找出来",
    });
    count.textContent = "扫描中…";
    try {
      const result = await list();
      if (closed) return;
      rows = (Array.isArray(result) ? result : []).filter(
        (row) =>
          row &&
          row.item &&
          (row.type === "image" || (allowCharts && row.type === "chart")),
      );
      rows.sort((a, b) => Number(isHere(b)) - Number(isHere(a)));
      render();
    } catch (err) {
      if (closed) return;
      rows = [];
      showGridMessage({
        iconName: "picture",
        title: "没能读取画布图片",
        desc: String(err?.message || err || "请稍后再试"),
        actionLabel: "重新扫描",
        onAction: load,
      });
      count.textContent = "0 张";
    }
  }

  async function pick(row, card) {
    if (busy || closed) return;
    setError("");
    setBusy(true, card);
    try {
      await onPick(row);
      if (closed) return;
      setBusy(false);
      close(true);
    } catch (err) {
      if (closed) return;
      setBusy(false);
      setError(`图片导入失败：${String(err?.message || err || "未知错误")}`);
    }
  }

  function close(refocus = true) {
    if (closed) return;
    if (busy) return;
    closed = true;
    clearTimeout(searchTimer);
    disconnectObserver();
    thumbQueue = [];
    window.removeEventListener("keydown", onWindowKeyDown, true);
    window.removeEventListener("keyup", onWindowKeyUp, true);
    overlay.remove();
    if (refocus) returnFocus?.focus?.({ preventScroll: true });
  }

  /* 阅读器的全局吞键挂在 document 捕获阶段；这里挂到 window 捕获，先一步拦住，
     保证搜索框还能正常打字、Esc 只关这个弹层、不退出阅读器编辑。 */
  function onWindowKeyDown(e) {
    if (closed) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!busy) close(true);
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = String(e.key || "").toLowerCase();
    if (mod && (key === "s" || key === "f" || key === "p")) e.preventDefault();
    e.stopPropagation();
  }
  function onWindowKeyUp(e) {
    if (!closed) e.stopPropagation();
  }

  /* 冒泡阶段挡掉画布 / 阅读器 / 文档级监听；按钮自己的点击先执行 */
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick", "contextmenu", "wheel"]) {
    overlay.addEventListener(type, (e) => e.stopPropagation());
  }
  overlay.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.target === overlay && !busy) close(true);
  });
  closeBtn.addEventListener("click", () => {
    if (!busy) close(true);
  });

  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      query = String(search.value || "").trim().toLowerCase();
      render();
    }, 100);
  });

  window.addEventListener("keydown", onWindowKeyDown, true);
  window.addEventListener("keyup", onWindowKeyUp, true);

  void load();
  search.focus({ preventScroll: true });
}