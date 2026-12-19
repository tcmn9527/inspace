/* 空画布引导页 demo 的公共交互
 * - 按模板创建：确认清单 → 模拟创建 5 个分组/画布 → 默认打开「项目部\新项目」
 * - 创建空画布：命名输入框 → 模拟创建并打开
 * - 导入画布 / 导入文件：轻提示说明将调起系统文件选择器
 */

const I = {
  chev: '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  folder: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3 5.5h5l1.6 2H17v8H3z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  canvas: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3.2" y="3.2" width="13.6" height="13.6" rx="1.6" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="7" cy="7" r="1.05" fill="currentColor"/><circle cx="13" cy="7" r="1.05" fill="currentColor"/><circle cx="7" cy="13" r="1.05" fill="currentColor"/><circle cx="13" cy="13" r="1.05" fill="currentColor"/></svg>',
  book: '<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><path d="M3 4.2c2.2-.6 4.1-.4 6 .7 1.9-1.1 3.8-1.3 6-.7v9.4c-2.2-.5-4.1-.3-6 .8-1.9-1.1-3.8-1.3-6-.8Z" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M9 4.9v9.4" stroke="currentColor" stroke-width="1.25"/></svg>',
  music: '<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><path d="M7.2 13.6V4.6l6.2-1.3v8.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><circle cx="5.6" cy="13.7" r="1.7" fill="none" stroke="currentColor" stroke-width="1.25"/><circle cx="11.8" cy="12.5" r="1.7" fill="none" stroke="currentColor" stroke-width="1.25"/></svg>',
  film: '<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><rect x="2.6" y="4.2" width="12.8" height="9.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.25"/><path d="M2.6 7.4h12.8M2.6 10.6h12.8M5.6 4.2v9.6M12.4 4.2v9.6" stroke="currentColor" stroke-width="1.1"/></svg>',
  image: '<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><rect x="2.6" y="3.6" width="12.8" height="10.8" rx="2" fill="none" stroke="currentColor" stroke-width="1.25"/><circle cx="6.4" cy="7.4" r="1.1" fill="currentColor" stroke="none"/><path d="m4 12.8 3.2-3 2.4 2.2 1.8-1.6 3 2.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/></svg>',
  spark: '<svg viewBox="0 0 20 20" width="22" height="22" aria-hidden="true"><rect x="3.2" y="3.2" width="13.6" height="13.6" rx="3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10 6.6v6.8M6.6 10h6.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
};

/* 按模板创建的分组 → 画布（最后一个是创建后默认打开的） */
const SPACES = [
  { group: "图书馆", canvas: "书库", icon: "book" },
  { group: "音乐厅", canvas: "乐库", icon: "music" },
  { group: "电影院", canvas: "片库", icon: "film" },
  { group: "照相馆", canvas: "图库", icon: "image" },
  { group: "项目部", canvas: "新项目", icon: "folder", open: true },
];

const treeList = document.getElementById("tree-list");
const tbPath = document.getElementById("tb-path");
const tbTools = document.querySelector(".tb-tools");
const stage = document.getElementById("stage");

const initial = {
  tree: treeList ? treeList.innerHTML : "",
  path: tbPath ? tbPath.textContent : "",
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);
}

/* ---------- 轻提示 ---------- */

let toastEl = null;
let toastTimer = 0;

function showToast(message) {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "demo-toast";
    toastEl.setAttribute("role", "status");
    document.body.append(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("is-show"), 2600);
}

/* ---------- 创建后的状态演示 ---------- */

function treeRowsForTemplate() {
  const closed = SPACES.slice(0, -1)
    .map(
      (s) =>
        `<div class="tree-row is-group" style="padding-left:6px"><span class="chev">${I.chev}</span><span class="ico">${I.folder}</span><span class="label">${s.group}</span></div>`,
    )
    .join("");
  const open = SPACES[SPACES.length - 1];
  return (
    closed +
    `<div class="tree-row is-group" style="padding-left:6px"><span class="chev is-open">${I.chev}</span><span class="ico">${I.folder}</span><span class="label">${open.group}</span></div>` +
    `<div class="tree-row is-current" style="padding-left:41px"><span class="ico">${I.canvas}</span><span class="label">${open.canvas}</span></div>`
  );
}

function ensureVeil() {
  let veil = stage.querySelector(".stage-created");
  if (!veil) {
    veil = document.createElement("div");
    veil.className = "stage-created";
    stage.append(veil);
  }
  return veil;
}

function enterCreated(kind, name) {
  document.body.classList.add("is-created");
  if (kind === "template") {
    treeList.innerHTML = treeRowsForTemplate();
    tbPath.textContent = "项目部\\新项目";
  } else {
    treeList.innerHTML = `<div class="tree-row is-current" style="padding-left:27px"><span class="ico">${I.canvas}</span><span class="label">${escapeHtml(name)}</span></div>`;
    tbPath.textContent = name;
  }
  if (tbTools) tbTools.classList.remove("is-dim");

  const veil = ensureVeil();
  const detail =
    kind === "template"
      ? "已按模板创建 5 个分组与 5 张画布，并打开「项目部 \\ 新项目」。"
      : `「${escapeHtml(name)}」已创建并打开，可以开始创作了。`;
  veil.innerHTML = `<span class="created-mark">${I.spark}</span><h2>画布已就绪</h2><p>${detail}</p><button class="created-reset" type="button" data-action="reset">重新查看引导页</button>`;

  showToast(
    kind === "template"
      ? "已创建 5 个分组与 5 张画布 · 已打开「新项目」"
      : `已创建并打开「${name}」`,
  );
}

function resetDemo() {
  document.body.classList.remove("is-created");
  if (treeList) treeList.innerHTML = initial.tree;
  if (tbPath) tbPath.textContent = initial.path;
  if (tbTools) tbTools.classList.add("is-dim");
  stage?.querySelector(".stage-created")?.remove();
  document.querySelectorAll(".demo-mask").forEach((mask) => mask.remove());
  if (toastEl) toastEl.classList.remove("is-show");
  clearTimeout(toastTimer);
}

/* ---------- 按模板创建：确认清单 ---------- */

function openTemplateSheet() {
  const mask = document.createElement("div");
  mask.className = "demo-mask";
  const items = SPACES.map(
    (s) =>
      `<div class="sheet-item${s.open ? " is-open" : ""}">` +
      `<span class="sheet-ico">${I[s.icon]}</span>` +
      `<span class="sheet-group">${s.group}</span>` +
      `<span class="sheet-sep">\\</span>` +
      `<span class="sheet-canvas">${s.canvas}</span>` +
      `${s.open ? '<span class="sheet-tag">自动打开</span>' : ""}` +
      `</div>`,
  ).join("");
  mask.innerHTML = `
    <div class="demo-dialog" role="dialog" aria-modal="true" aria-label="按模板创建">
      <div class="dialog-head">
        <span class="dialog-eyebrow">按模板创建</span>
        <h2 class="dialog-title">一次建好 5 个空间</h2>
        <p class="dialog-desc">将创建 5 个分组与画布，完成后自动打开「新项目」。</p>
      </div>
      <div class="sheet-list">${items}</div>
      <div class="dialog-foot">
        <button class="btn-ghost" type="button" data-sheet-cancel>取消</button>
        <button class="btn-primary" type="button" data-sheet-ok>创建并打开「新项目」</button>
      </div>
    </div>`;
  document.body.append(mask);

  const close = () => mask.remove();
  mask.addEventListener("click", (event) => {
    if (event.target === mask) {
      close();
      return;
    }
    if (event.target.closest("[data-sheet-cancel]")) {
      close();
      return;
    }
    const ok = event.target.closest("[data-sheet-ok]");
    if (ok && !ok.disabled) {
      ok.disabled = true;
      ok.textContent = "正在创建…";
      setTimeout(() => {
        close();
        enterCreated("template");
      }, 700);
    }
  });
}

/* ---------- 创建空画布：命名输入 ---------- */

function openBlankPrompt() {
  const mask = document.createElement("div");
  mask.className = "demo-mask";
  mask.innerHTML = `
    <div class="demo-dialog" role="dialog" aria-modal="true" aria-label="新建画布">
      <div class="dialog-head">
        <span class="dialog-eyebrow">创建空画布</span>
        <h2 class="dialog-title">给画布起个名字</h2>
        <p class="dialog-desc">创建后会立即打开这张画布。</p>
      </div>
      <div class="prompt-body">
        <label class="prompt-label" for="demo-prompt-name">画布名字</label>
        <input class="prompt-input" id="demo-prompt-name" value="新画布" maxlength="40" spellcheck="false" autocomplete="off">
      </div>
      <div class="dialog-foot">
        <button class="btn-ghost" type="button" data-prompt-cancel>取消</button>
        <button class="btn-primary" type="button" data-prompt-ok>创建</button>
      </div>
    </div>`;
  document.body.append(mask);

  const input = mask.querySelector(".prompt-input");
  input.focus();
  input.select();

  const close = () => mask.remove();
  const submit = () => {
    const name = (input.value || "").trim() || "新画布";
    close();
    enterCreated("blank", name);
  };

  mask.addEventListener("click", (event) => {
    if (event.target === mask) {
      close();
      return;
    }
    if (event.target.closest("[data-prompt-cancel]")) {
      close();
      return;
    }
    if (event.target.closest("[data-prompt-ok]")) submit();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  });
}

/* ---------- 统一事件委托 ---------- */

document.addEventListener("click", (event) => {
  const el = event.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  if (action === "blank") openBlankPrompt();
  else if (action === "template") openTemplateSheet();
  else if (action === "import-canvas") {
    showToast("导入画布 · 打开系统文件选择器，选择一个 .inspace 画布包");
  } else if (action === "import-file") {
    showToast("导入文件 · 打开系统文件选择器，选择文档、图片或音视频");
  } else if (action === "reset") resetDemo();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const masks = [...document.querySelectorAll(".demo-mask")];
  masks[masks.length - 1]?.remove();
});
