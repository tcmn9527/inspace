/* Markdown 编辑态「链接」「表格」按钮的填写浮层。
 *
 * 链接：填名称 + URL，支持用选中文字预填名称；回车 / Ctrl+Enter 提交。
 * 表格：10×10 网格里选行数和列数，支持鼠标悬停和方向键，回车插入。
 *
 * 浮层挂到 .reader-root（阅读器里，继承阅读器主题变量）或 body（画布内
 * Markdown 编辑，继承应用主题变量）；样式在 styles/md-insert-popovers.css。 */

const ICONS = {
  link:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8.4 11.6a3.1 3.1 0 004.4 0l2.5-2.5a3.1 3.1 0 00-4.4-4.4l-1.1 1.1"/><path d="M11.6 8.4a3.1 3.1 0 00-4.4 0l-2.5 2.5a3.1 3.1 0 004.4 4.4l1.1-1.1"/></svg>',
  table:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="14" height="12" rx="2.6"/><path d="M3 8h14"/><path d="M3 12h14"/><path d="M8 8v8"/></svg>',
};

const TABLE_MAX_ROWS = 10;
const TABLE_MAX_COLS = 10;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, className = "") {
  const span = el("span", `md-ins-icon ${className}`.trim());
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = ICONS[name] || "";
  return span;
}

let activePop = null;

export function closeInsertPopover() {
  activePop?.close(false);
}

/* 锚在工具栏按钮下方的浮层外壳：定位、外部点击 / Esc 关闭、键盘挡板。
 * render(pop, close) 负责填内容，返回 { focus, onKeyDown } 即可。 */
function mountPopover({ anchor, root, kind, className, ariaLabel, returnFocus = null, render }) {
  if (!anchor || !anchor.isConnected) return;
  /* 再点一次同一个按钮：收起（由工具栏点击事件接着触发） */
  if (activePop && activePop.kind === kind && activePop.anchor === anchor) {
    activePop.close(true);
    return;
  }
  closeInsertPopover();

  const host = root?.isConnected ? root : document.body;
  let closed = false;
  let startTimer = 0;
  let keyHandler = null;

  const pop = el("div", `md-ins-pop ${className}`);
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", ariaLabel);

  const setup = render(pop, close) || {};
  keyHandler = setup.onKeyDown || null;
  host.append(pop);
  position();
  setup.focus?.();

  function position() {
    if (!pop.isConnected) return;
    const ar = anchor.getBoundingClientRect();
    if (!ar.width && !ar.height) {
      close(false);
      return;
    }
    const pr = { width: pop.offsetWidth, height: pop.offsetHeight };
    const margin = 8;
    const left = Math.min(Math.max(margin, ar.left), Math.max(margin, window.innerWidth - pr.width - margin));
    let top = ar.bottom + 8;
    if (top + pr.height > window.innerHeight - margin) {
      top = Math.max(margin, ar.top - pr.height - 8);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function onOutside(e) {
    if (closed) return;
    if (pop.contains(e.target) || anchor.contains(e.target)) return;
    /* pointerdown 在目标拿焦点之前触发：先把焦点还回正文，等这次点击落到
       别处时正文再正常 blur——画布内就地编辑才会按原有逻辑退出编辑。 */
    close(true);
  }

  /* 阅读器的全局吞键挂在 document 捕获阶段；这里挂到 window 捕获，先一步拦住，
     保证输入框能正常打字、Esc 只关浮层不退编辑、画布的方向键不会挪背后选中的面板。 */
  function onWindowKeyDown(e) {
    if (closed) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    keyHandler?.(e);
  }
  function onWindowKeyUp(e) {
    if (!closed) e.stopPropagation();
  }
  function onViewportChange() {
    if (!closed) position();
  }

  function close(refocus = true) {
    if (closed) return;
    closed = true;
    if (activePop && activePop.close === close) activePop = null;
    clearTimeout(startTimer);
    document.removeEventListener("pointerdown", onOutside, true);
    window.removeEventListener("keydown", onWindowKeyDown, true);
    window.removeEventListener("keyup", onWindowKeyUp, true);
    window.removeEventListener("resize", onViewportChange);
    window.removeEventListener("scroll", onViewportChange, true);
    pop.remove();
    if (refocus) returnFocus?.focus?.({ preventScroll: true });
  }
  activePop = { kind, anchor, close };

  /* 冒泡阶段挡掉画布 / 阅读器 / 文档级监听；输入框和按钮自己的事件先执行 */
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "contextmenu", "wheel"]) {
    pop.addEventListener(type, (e) => e.stopPropagation());
  }

  startTimer = window.setTimeout(() => {
    if (closed) return;
    document.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onWindowKeyDown, true);
    window.addEventListener("keyup", onWindowKeyUp, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
  }, 0);
}

function buildHead(iconName, title, desc) {
  const head = el("div", "md-ins-head");
  const badge = el("span", "md-ins-badge");
  badge.append(icon(iconName));
  const titles = el("div", "md-ins-titles");
  titles.append(el("b", "md-ins-title", title), el("small", "md-ins-desc", desc));
  head.append(badge, titles);
  return head;
}

/* ---------- 插入链接 ---------- */

export function openLinkPopover({ anchor, root, target, returnFocus = null, onInsert = null }) {
  const picked = String(target?.text || "").replace(/\s+/g, " ").trim();

  mountPopover({
    anchor,
    root,
    kind: "link",
    className: "md-link-pop",
    ariaLabel: "插入链接",
    returnFocus,
    render(pop, close) {
      pop.append(buildHead("link", "插入链接", "名称是显示文字，URL 是点击后跳转的地址"));

      const nameLabel = el("label", "md-ins-field");
      nameLabel.append(el("span", "md-ins-label", "名称"));
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.className = "md-ins-input md-link-name";
      nameInput.placeholder = "链接名称（留空显示网址）";
      nameInput.maxLength = 200;
      nameInput.autocomplete = "off";
      nameInput.spellcheck = false;
      nameInput.value = picked;
      nameLabel.append(nameInput);

      const urlLabel = el("label", "md-ins-field");
      urlLabel.append(el("span", "md-ins-label", "URL"));
      const urlInput = document.createElement("input");
      urlInput.type = "text";
      urlInput.className = "md-ins-input md-link-url";
      urlInput.placeholder = "https://example.com";
      urlInput.maxLength = 2000;
      urlInput.autocomplete = "off";
      urlInput.spellcheck = false;
      urlLabel.append(urlInput);

      const errorBar = el("div", "md-ins-error");
      errorBar.hidden = true;
      errorBar.setAttribute("role", "alert");

      const actions = el("div", "md-ins-actions");
      const cancelBtn = el("button", "md-ins-btn md-link-cancel", "取消");
      cancelBtn.type = "button";
      const okBtn = el("button", "md-ins-btn is-primary md-link-ok", "插入链接");
      okBtn.type = "button";
      actions.append(cancelBtn, okBtn);

      pop.append(nameLabel, urlLabel, errorBar, actions);

      const fields = [nameInput, urlInput, cancelBtn, okBtn];

      function setError(message) {
        if (message) {
          errorBar.textContent = message;
          errorBar.hidden = false;
          urlInput.setAttribute("aria-invalid", "true");
        } else {
          errorBar.textContent = "";
          errorBar.hidden = true;
          urlInput.removeAttribute("aria-invalid");
        }
      }

      function submit() {
        const url = String(urlInput.value || "").trim();
        const name = String(nameInput.value || "").trim();
        if (!url) {
          setError("请填写链接 URL，例如 https://example.com");
          urlInput.focus({ preventScroll: true });
          return;
        }
        if (/[<>]/.test(url)) {
          setError("链接 URL 不能包含 < 或 >");
          urlInput.focus({ preventScroll: true });
          return;
        }
        if (/^(javascript|vbscript):/i.test(url)) {
          setError("不支持这种链接协议");
          urlInput.focus({ preventScroll: true });
          return;
        }
        setError("");
        close(false);
        onInsert?.({ name, url, target });
      }

      cancelBtn.addEventListener("click", () => close(true));
      okBtn.addEventListener("click", submit);
      urlInput.addEventListener("input", () => setError(""));
      nameInput.addEventListener("input", () => setError(""));

      /* 焦点留在浮层里：Tab 在输入框和按钮之间循环，Esc 由外壳统一处理 */
      function onKeyDown(e) {
        if (e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          const current = fields.indexOf(document.activeElement);
          const next = e.shiftKey
            ? current <= 0
              ? fields.length - 1
              : current - 1
            : current === -1 || current === fields.length - 1
              ? 0
              : current + 1;
          fields[next].focus({ preventScroll: true });
          return;
        }
        if (e.key === "Enter") {
          if (e.isComposing || e.keyCode === 229) {
            e.stopPropagation();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          if (document.activeElement === cancelBtn) {
            close(true);
            return;
          }
          if (document.activeElement === okBtn) {
            submit();
            return;
          }
          /* 名称填完回车、URL 还空着：先跳到 URL，别急着报错 */
          if (document.activeElement === nameInput && !urlInput.value.trim()) {
            urlInput.focus({ preventScroll: true });
            return;
          }
          submit();
          return;
        }
        if (e.key === " " && document.activeElement === okBtn) {
          e.preventDefault();
          e.stopPropagation();
          submit();
          return;
        }
        if (e.key === " " && document.activeElement === cancelBtn) {
          e.preventDefault();
          e.stopPropagation();
          close(true);
          return;
        }
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && ["s", "p", "f"].includes(String(e.key || "").toLowerCase())) {
          e.preventDefault();
        }
      }

      return {
        onKeyDown,
        focus() {
          (picked ? urlInput : nameInput).focus({ preventScroll: true });
        },
      };
    },
  });
}

/* ---------- 插入表格：选几行几列 ---------- */

export function openTablePopover({ anchor, root, returnFocus = null, onPick = null }) {
  mountPopover({
    anchor,
    root,
    kind: "table",
    className: "md-table-pop",
    ariaLabel: "选择表格大小",
    returnFocus,
    render(pop, close) {
      pop.append(buildHead("table", "插入表格", "选几行几列，含 1 行表头"));

      const grid = el("div", "md-table-grid");
      grid.setAttribute("role", "grid");
      grid.setAttribute("aria-label", "表格行列");
      const cells = [];
      for (let r = 1; r <= TABLE_MAX_ROWS; r += 1) {
        for (let c = 1; c <= TABLE_MAX_COLS; c += 1) {
          const cell = el("button", "md-table-cell");
          cell.type = "button";
          cell.tabIndex = -1;
          cell.dataset.row = String(r);
          cell.dataset.col = String(c);
          cell.setAttribute("role", "gridcell");
          cell.setAttribute("aria-label", `${r} 行 ${c} 列`);
          cell.addEventListener("pointerenter", () => setHover(r, c));
          cell.addEventListener("click", () => choose(r, c));
          cells.push(cell);
          grid.append(cell);
        }
      }

      const foot = el("div", "md-ins-foot md-table-foot");
      const count = el("span", "md-table-count", "");
      const hint = el("span", "md-table-hint", "含表头 · 回车插入");
      foot.append(count, hint);
      pop.append(grid, foot);

      let hoverRows = 2;
      let hoverCols = 2;

      function cellAt(r, c) {
        return cells[(r - 1) * TABLE_MAX_COLS + (c - 1)];
      }

      function setHover(r, c) {
        if (choose.done) return;
        hoverRows = Math.min(TABLE_MAX_ROWS, Math.max(1, r));
        hoverCols = Math.min(TABLE_MAX_COLS, Math.max(1, c));
        for (let i = 0; i < cells.length; i += 1) {
          const cell = cells[i];
          const cr = Math.floor(i / TABLE_MAX_COLS) + 1;
          const cc = (i % TABLE_MAX_COLS) + 1;
          const on = cr <= hoverRows && cc <= hoverCols;
          const active = cr === hoverRows && cc === hoverCols;
          cell.classList.toggle("is-on", on);
          cell.classList.toggle("is-active", active);
        }
        count.textContent = `${hoverRows} 行 × ${hoverCols} 列`;
      }

      function choose(r, c) {
        if (choose.done) return;
        choose.done = true;
        close(false);
        onPick?.(Math.min(TABLE_MAX_ROWS, Math.max(1, r)), Math.min(TABLE_MAX_COLS, Math.max(1, c)));
      }
      choose.done = false;

      function onKeyDown(e) {
        const key = e.key;
        if (key.startsWith("Arrow")) {
          e.preventDefault();
          e.stopPropagation();
          const dr = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
          const dc = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
          setHover(hoverRows + dr, hoverCols + dc);
          cellAt(hoverRows, hoverCols).focus({ preventScroll: true });
          return;
        }
        if (key === "Enter" || key === " ") {
          e.preventDefault();
          e.stopPropagation();
          choose(hoverRows, hoverCols);
          return;
        }
        if (key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          close(true);
          return;
        }
        /* 焦点在网格按钮上：把其它按键全拦住，别让 Delete / 方向键落到画布或阅读器 */
        e.preventDefault();
        e.stopPropagation();
      }

      setHover(hoverRows, hoverCols);

      return {
        onKeyDown,
        focus() {
          cellAt(hoverRows, hoverCols).focus({ preventScroll: true });
        },
      };
    },
  });
}