/* 空画布引导页：左侧画布树里连分组带画布都没有时，右侧舞台显示四个入口。
 *   - 创建空画布：命名框 → 建画布 → 打开
 *   - 按模板创建：确认清单 → 建 5 个分组与画布（图书馆\书库 ... 项目部\新项目）→ 默认打开「新项目」
 *   - 导入画布：调起已有 .inspace 导入（落到根，导完自动打开）
 *   - 导入文件：选一个文件 → 以它命名一张新画布 → 走统一的插入流程（拷入/引用由用户选）
 * 是否显示只看「树是否彻底为空」：有任一画布或分组就收起，由 renderTree() 同步。 */

import { importIntoGroup, insertPaths, loadList, promptDialog, showError, showToast, store, switchTo } from "../canvas.js";
import { centerPageInView } from "./page-width.js";

/* 按模板创建的分组 → 画布；最后一项是创建后默认打开并提示的 */
const TEMPLATE_SPACES = [
  { group: "图书馆", canvas: "书库", icon: "book" },
  { group: "音乐厅", canvas: "乐库", icon: "music" },
  { group: "电影院", canvas: "片库", icon: "film" },
  { group: "照相馆", canvas: "图库", icon: "image" },
  { group: "项目部", canvas: "新项目", icon: "folder", open: true },
];

const MINI_FOLDER =
  '<svg viewBox="0 0 20 20" width="11" height="11" aria-hidden="true"><path d="M3 5.5h5l1.6 2H17v8H3z" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round"/></svg>';

const ICONS = {
  chev: '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  folder: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3 5.5h5l1.6 2H17v8H3z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  canvas: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="3.2" y="3.2" width="13.6" height="13.6" rx="1.6" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="7" cy="7" r="1.05" fill="currentColor"/><circle cx="13" cy="7" r="1.05" fill="currentColor"/><circle cx="7" cy="13" r="1.05" fill="currentColor"/><circle cx="13" cy="13" r="1.05" fill="currentColor"/></svg>',
  book: '<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><path d="M3 4.2c2.2-.6 4.1-.4 6 .7 1.9-1.1 3.8-1.3 6-.7v9.4c-2.2-.5-4.1-.3-6 .8-1.9-1.1-3.8-1.3-6-.8Z" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M9 4.9v9.4" stroke="currentColor" stroke-width="1.25"/></svg>',
  music: '<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><path d="M7.2 13.6V4.6l6.2-1.3v8.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><circle cx="5.6" cy="13.7" r="1.7" fill="none" stroke="currentColor" stroke-width="1.25"/><circle cx="11.8" cy="12.5" r="1.7" fill="none" stroke="currentColor" stroke-width="1.25"/></svg>',
  film: '<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><rect x="2.6" y="4.2" width="12.8" height="9.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.25"/><path d="M2.6 7.4h12.8M2.6 10.6h12.8M5.6 4.2v9.6M12.4 4.2v9.6" stroke="currentColor" stroke-width="1.1"/></svg>',
  image: '<svg viewBox="0 0 18 18" width="14" height="14" aria-hidden="true"><rect x="2.6" y="3.6" width="12.8" height="10.8" rx="2" fill="none" stroke="currentColor" stroke-width="1.25"/><circle cx="6.4" cy="7.4" r="1.1" fill="currentColor" stroke="none"/><path d="m4 12.8 3.2-3 2.4 2.2 1.8-1.6 3 2.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/></svg>',
};

/* 四张卡片上半区的插画（与 demo 方案 D 同一套画法） */
const ART = {
  blank: `<svg viewBox="0 0 200 124" width="176" height="109" aria-hidden="true">
    <rect x="44" y="16" width="112" height="80" rx="11" fill="var(--surface)" stroke="var(--line)" stroke-width="1.2"/>
    <rect x="60" y="32" width="80" height="48" rx="6" fill="none" stroke="var(--accent)" stroke-width="1.1" stroke-dasharray="3 3" opacity="0.55"/>
    <circle cx="100" cy="56" r="15" fill="var(--accent)"/>
    <path d="M100 49v14M93 56h14" stroke="var(--accent-fg)" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="44" cy="16" r="2.7" fill="var(--surface)" stroke="var(--line)" stroke-width="1.1"/>
    <circle cx="156" cy="16" r="2.7" fill="var(--surface)" stroke="var(--line)" stroke-width="1.1"/>
    <circle cx="44" cy="96" r="2.7" fill="var(--surface)" stroke="var(--line)" stroke-width="1.1"/>
    <circle cx="156" cy="96" r="2.7" fill="var(--surface)" stroke="var(--line)" stroke-width="1.1"/>
  </svg>`,
  package: `<svg viewBox="0 0 200 124" width="176" height="109" aria-hidden="true">
    <rect x="50" y="54" width="100" height="46" rx="11" fill="var(--surface)" stroke="var(--line)" stroke-width="1.2"/>
    <rect x="78" y="40" width="44" height="16" rx="5" fill="var(--surface-2)" stroke="var(--line)" stroke-width="1.1"/>
    <text x="100" y="50.8" text-anchor="middle" font-family="Manrope, sans-serif" font-size="7.6" font-weight="700" fill="var(--muted)" letter-spacing="0.4">.inspace</text>
    <path d="M100 10v22m0 0-6-6m6 6 6-6" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M68 73h64M68 83h40" stroke="var(--line)" stroke-width="1.1" stroke-linecap="round" opacity="0.5"/>
  </svg>`,
  files: `<svg viewBox="0 0 200 124" width="176" height="109" aria-hidden="true">
    <g transform="rotate(-7 100 64)">
      <rect x="62" y="26" width="66" height="82" rx="8" fill="var(--surface-2)" stroke="var(--line)" stroke-width="1.1"/>
    </g>
    <g transform="rotate(5 100 64)">
      <rect x="72" y="18" width="66" height="82" rx="8" fill="var(--surface)" stroke="var(--line)" stroke-width="1.2"/>
      <path d="M84 38h40M84 46h28M84 54h36" stroke="var(--line)" stroke-width="1.4" stroke-linecap="round"/>
      <rect x="84" y="64" width="42" height="24" rx="5" fill="var(--accent)" opacity="0.14"/>
      <circle cx="93" cy="73" r="2.6" fill="var(--accent)"/>
      <path d="M88 84l9-7 6 5 5-4 12 9" fill="none" stroke="var(--accent)" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/>
    </g>
  </svg>`,
  template: `<span class="eg-mini" aria-hidden="true">
    <span class="eg-mini-row">${MINI_FOLDER}图书馆<i>\\</i>书库</span>
    <span class="eg-mini-row">${MINI_FOLDER}音乐厅<i>\\</i>乐库</span>
    <span class="eg-mini-row">${MINI_FOLDER}电影院<i>\\</i>片库</span>
    <span class="eg-mini-row">${MINI_FOLDER}照相馆<i>\\</i>图库</span>
    <span class="eg-mini-row is-open">${MINI_FOLDER}项目部<i>\\</i><b>新项目</b><em>打开</em></span>
  </span>`,
};

const ARROW = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function guideMarkup() {
  return `
    <div class="eg-head">
      <div>
        <span class="eg-eyebrow">开始</span>
        <h1 class="eg-heading">选择一种方式，打开你的无限画布</h1>
      </div>
    </div>
    <div class="eg-rail">
      <button class="eg-card" type="button" data-eg-action="blank">
        <span class="eg-art">${ART.blank}</span>
        <span class="eg-info">
          <span class="eg-meta"><i>01</i><em>空白</em></span>
          <span class="eg-title">创建空画布</span>
          <span class="eg-desc">一张白纸，无限画布</span>
          <span class="eg-go">开始 <span aria-hidden="true">→</span></span>
        </span>
      </button>
      <button class="eg-card" type="button" data-eg-action="template">
        <span class="eg-art">${ART.template}</span>
        <span class="eg-info">
          <span class="eg-meta"><i>02</i><em>模板</em></span>
          <span class="eg-title">按模板创建</span>
          <span class="eg-desc">5 个分组与画布，默认打开新项目</span>
          <span class="eg-go">选择模板 <span aria-hidden="true">→</span></span>
        </span>
      </button>
      <button class="eg-card" type="button" data-eg-action="import-canvas">
        <span class="eg-art">${ART.package}</span>
        <span class="eg-info">
          <span class="eg-meta"><i>03</i><em>画布包</em></span>
          <span class="eg-title">导入画布</span>
          <span class="eg-desc">打开 .inspace 画布包继续创作</span>
          <span class="eg-go">选择文件 <span aria-hidden="true">→</span></span>
        </span>
      </button>
      <button class="eg-card" type="button" data-eg-action="import-file">
        <span class="eg-art">${ART.files}</span>
        <span class="eg-info">
          <span class="eg-meta"><i>04</i><em>文件</em></span>
          <span class="eg-title">导入文件</span>
          <span class="eg-desc">文档、图片、音视频带进画布</span>
          <span class="eg-go">选择文件 <span aria-hidden="true">→</span></span>
        </span>
      </button>
    </div>`;
}

let guideEl = null;
let busy = false;

function ensureGuide() {
  if (guideEl) return guideEl;
  const stage = document.getElementById("canvas-stage");
  if (!stage) return null;
  guideEl = document.createElement("div");
  guideEl.className = "empty-guide";
  guideEl.id = "canvas-empty-guide";
  guideEl.hidden = true;
  guideEl.innerHTML = guideMarkup();
  guideEl.addEventListener("click", onGuideClick);
  stage.append(guideEl);
  return guideEl;
}

/* 由 renderTree() 在每次树重建后调用：empty = 树里连分组带画布一个都没有 */
export function syncEmptyGuide(empty) {
  const page = document.getElementById("canvas-view");
  if (!empty && !guideEl) {
    page?.classList.remove("is-empty-guide");
    return;
  }
  const el = ensureGuide();
  if (!el) return;
  el.hidden = !empty;
  page?.classList.toggle("is-empty-guide", Boolean(empty));
  if (!empty) {
    busy = false;
    el.classList.remove("is-busy");
  }
}

function onGuideClick(event) {
  const card = event.target.closest?.("[data-eg-action]");
  if (!card || busy) return;
  const action = card.dataset.egAction;
  if (action === "blank") createBlankFlow();
  else if (action === "template") createTemplateFlow();
  else if (action === "import-canvas") void runGuarded(() => importIntoGroup(""));
  else if (action === "import-file") createCanvasFromFileFlow();
}

/* 一次只跑一个动作：期间把卡片压暗、拦住连点；错误统一弹应用自己的提示条 */
async function runGuarded(task) {
  if (busy) return;
  busy = true;
  guideEl?.classList.add("is-busy");
  try {
    await task();
  } catch (error) {
    showError(error);
  } finally {
    busy = false;
    guideEl?.classList.remove("is-busy");
  }
}

/* 创建空画布：和画布树右键的新建同一套命名框与创建流程 */
function createBlankFlow() {
  void runGuarded(async () => {
    const name = await promptDialog({
      title: "新建画布",
      label: "画布名字",
      value: "新画布",
      okText: "创建",
    });
    if (!name) return;
    const data = await store.createCanvas(name, null);
    await loadList();
    await switchTo(data.meta.id);
    centerPageInView();
  });
}

/* 按模板创建：先确认清单，再逐个建分组与画布，最后打开「新项目」 */
function createTemplateFlow() {
  void runGuarded(async () => {
    const ok = await confirmTemplateDialog();
    if (!ok) return;
    let openId = "";
    try {
      for (const space of TEMPLATE_SPACES) {
        const groupId = await store.createGroup(null, space.group);
        const data = await store.createCanvas(space.canvas, groupId);
        if (space.open) openId = data.meta.id;
      }
    } finally {
      /* 中途失败也先把已经建出来的树列出来，别让界面停在空引导页上 */
      await loadList().catch(() => {});
    }
    if (!openId) return;
    await switchTo(openId);
    centerPageInView();
    showToast("已创建 5 个分组与 5 张画布，已打开「新项目」");
  });
}

/* 导入文件：先选文件，再建一张名为「新画布」的画布并打开，随后走统一的插入流程 */
function createCanvasFromFileFlow() {
  void runGuarded(async () => {
    const picked = await store.pickCanvasFile();
    if (!picked?.path) return;
    const data = await store.createCanvas("新画布", null);
    await loadList();
    await switchTo(data.meta.id);
    centerPageInView();
    await insertPaths([picked.path]);
  });
}

/* 按模板创建的确认弹框：沿用 .dialog 一套样式，中间列出即将建立的分组与画布 */
function confirmTemplateDialog() {
  return new Promise((resolve) => {
    const mask = document.createElement("div");
    mask.className = "dialog-mask";
    const rows = TEMPLATE_SPACES.map(
      (s) =>
        `<div class="eg-tpl-item${s.open ? " is-open" : ""}">` +
        `<span class="eg-tpl-ico" aria-hidden="true">${ICONS[s.icon]}</span>` +
        `<span class="eg-tpl-group">${s.group}</span>` +
        `<span class="eg-tpl-sep">\\</span>` +
        `<span class="eg-tpl-canvas">${s.canvas}</span>` +
        `${s.open ? '<span class="eg-tpl-tag">自动打开</span>' : ""}` +
        `</div>`,
    ).join("");
    mask.innerHTML = `
      <div class="dialog eg-template-dialog" role="dialog" aria-modal="true" aria-label="按模板创建">
        <p class="dialog-title">一次建好 5 个空间</p>
        <p class="dialog-message">将创建 5 个分组与画布，完成后自动打开「新项目」。</p>
        <div class="eg-tpl-list">${rows}</div>
        <div class="dialog-actions">
          <button class="dialog-btn eg-tpl-cancel" type="button">取消</button>
          <button class="dialog-btn dialog-ok eg-tpl-ok" type="button">创建并打开「新项目」</button>
        </div>
      </div>`;
    const cancelBtn = mask.querySelector(".eg-tpl-cancel");
    const okBtn = mask.querySelector(".eg-tpl-ok");

    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey, true);
      mask.remove();
      resolve(ok);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        finish(false);
      } else if (e.key === "Enter") {
        /* 焦点在取消上时回车不该当成确认 */
        if (document.activeElement === cancelBtn) return;
        e.stopPropagation();
        e.preventDefault();
        finish(true);
      }
    };

    cancelBtn.addEventListener("click", () => finish(false));
    okBtn.addEventListener("click", () => finish(true));
    mask.addEventListener("pointerdown", (e) => {
      if (e.target === mask) finish(false);
    });
    document.body.append(mask);
    document.addEventListener("keydown", onKey, true);
    okBtn.focus({ preventScroll: true });
  });
}
