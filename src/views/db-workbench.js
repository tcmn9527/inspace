/* 数据库工作台（标签工作台）：把画布上的 .db / .sqlite 文件当 SQLite 打开浏览/编辑。
 *
 * 全屏层，跟阅读层同一挂载点（.canvas-content），z-index 80，盖住画布内容区。
 * 五个标签：概览 / 数据 / 结构 / 关系 / SQL。
 *  - 数据：可编辑（添加行 / 删除行 / 改单元格 / 撤销 / 保存整表）。含 BLOB 或超
 *    行数上限的表后端标 readOnly，这里只读浏览并给提示。
 *  - SQL：只读控制台，执行 SELECT / PRAGMA。
 *
 * 后端命令（src-tauri/src/canvas/sqlite.rs）：
 *   canvas_db_inspect(id, rel, linked) -> DbInfo（只有表清单/结构/行数）
 *   canvas_db_table_rows(id, rel, linked, table, offset, limit) -> DbRowsPage（按表懒加载/分页）
 *   canvas_db_query(id, rel, linked, sql) -> DbQueryResult
 *   canvas_db_save_table(id, rel, linked, table, columns, rows) -> ()
 * 路径只从画布 id + rel + linked 解析，前端开不出画布目录以外的东西。
 */

const { invoke } = window.__TAURI__.core;

/* 和后端 sqlite.rs 的 MAX_ROWS 对齐：≤ 2000 行的表一次整表加载、可编辑；
   超过 2000 行的表只读、按 PAGE_SIZE 分页向后端取 */
const MAX_ROWS = 2000;
const PAGE_SIZE = 200;

let deps = null;        // { canvasIdOf, showToast, showError }
let root = null;        // .db-workbench 全屏层
let ui = null;          // 各子元素引用
let active = false;
let host = null;        // 当前打开的块 item

let info = null;        // DbInfo（后端 inspect 结果：表清单/结构/行数，不含行）
/* 每张表已加载的数据：{ rows, loaded, ready, readOnly, hasBlob, hasLongText, page, hasMore, loading }
   rows 只在选中该表时才向后端取（小表整表取、大表按页取） */
let tableData = new Map();
/* 编辑副本按需创建：只有真正改过某张表才 ensureDirty 深拷贝一份，
   没动过的表不再预先拷一遍，省内存 */
let dirty = new Map();  // table -> { rows: 编辑中的行数组, origin: 原始行数组(JSON) }
let editingCell = null; // { rowIdx, colIdx } 正在编辑的单元格（用于重渲染时保持输入态）

let state = {
  table: null,
  tab: "data",
  filter: "",
  sql: "",
  selectedRows: new Set(),
  lastSql: null,
  /* 每张表拖出来的列宽：{ 表名: { 字段名: px } }，只在本次打开工作台期间记住 */
  colWidths: {},
};

/* 数据视图当前活跃的重渲染回调：startCellEdit 是模块级函数，
   但它要触发的 renderTable / refreshChrome 是 renderDataView 里的闭包，
   这里挂出来给它调。 */
let dataViewRender = null; // { renderTable, refreshChrome }

/* ---------------- 图标 ---------------- */
const ICONS = {
  table: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="3" width="13" height="10" rx="1.6"/><path d="M1.5 6.5h13M5.5 3v10M10.5 3v10"/></svg>',
  db: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><ellipse cx="8" cy="3.4" rx="6" ry="2.4"/><path d="M2 3.4v9.2c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4V3.4"/><path d="M2 8c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4"/></svg>',
  grid: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="1.5" width="13" height="13" rx="2"/><path d="M1.5 6h13M1.5 10h13M6 1.5v13M10 1.5v13"/></svg>',
  struct: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 3.5h3M2 8h3M2 12.5h3M8.5 4l3 2.5-3 2.5"/><path d="M8.5 3.5h5.5M8.5 8h5.5M8.5 12.5h5.5"/></svg>',
  er: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="3" width="5" height="4" rx="1"/><rect x="9.5" y="9" width="5" height="4" rx="1"/><path d="M6.5 5h3v4"/></svg>',
  sql: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 3h8M4 8h8M4 13h5"/><path d="M11.5 10.5v4l1.8-1.2 1.8 1.2v-4z"/></svg>',
  play: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.5 2.8v10.4c0 .7.8 1.2 1.4.8l8-5.2c.5-.3.5-1.1 0-1.4l-8-5.2c-.6-.4-1.4.1-1.4.8z"/></svg>',
  /* 返回画布：和 txt 阅读层（reader.js 的 ICONS.back）同一枚简洁左箭头 */
  back: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4.5m0 0 4.2-4.2M4.5 10l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M10.8 2.6l2.6 2.6-7.6 7.6-3.1.5.5-3.1z"/></svg>',
  trash: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 8.5h6.8l.6-8.5M6.5 7v4M9.5 7v4"/></svg>',
};

/* ---------------- 工具 ---------------- */
function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
function fmtSize(n) {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function cellText(v) {
  if (v == null) return "";
  return String(v);
}
function isNumType(t) {
  return /^(integer|int|real|float|double|numeric|decimal|bigint|smallint|tinyint)$/i.test(String(t || ""));
}

/* 当前表的编辑态：rows 是「工作副本」，origin 是原始行数组的 JSON 快照。
   只有动过某张表才 ensureDirty 建副本（深拷贝），没动过直接用缓存里的行。 */
function workingTable(name) {
  if (!info) return null;
  return info.tables.find((t) => t.name === name) || null;
}
function tableCache(name) {
  return tableData.get(name) || null;
}
function ensureDirty(name) {
  let d = dirty.get(name);
  if (!d) {
    const rows = tableCache(name)?.rows || [];
    d = { rows: rows.map((r) => [...r]), origin: JSON.stringify(rows) };
    dirty.set(name, d);
  }
  return d;
}
function tableDirty(name) {
  const d = dirty.get(name);
  return Boolean(d && JSON.stringify(d.rows) !== d.origin);
}
function dirtyCount() {
  let n = 0;
  for (const [, d] of dirty) if (JSON.stringify(d.rows) !== d.origin) n++;
  return n;
}

/* 当前工作表的数据视图（用于数据页渲染）：列取 schema，行取 dirty 副本（没有编辑过就取已加载的行） */
function tableColumns(name) {
  return (workingTable(name)?.columns) || [];
}
function tableRows(name) {
  const d = dirty.get(name);
  if (d) return d.rows;
  return tableCache(name)?.rows || [];
}
/* 综合判断只读：inspect 标了行数超限，或懒加载时发现 BLOB / 超长文本 / 实际超过 MAX_ROWS */
function tableIsReadOnly(name) {
  const t = workingTable(name);
  if (!t) return true;
  if (t.readOnly) return true;
  return Boolean(tableCache(name)?.readOnly);
}

function resetTableCaches() {
  tableData = new Map();
  dirty = new Map();
  if (!info) return;
  for (const t of info.tables) {
    tableData.set(t.name, {
      rows: [],
      loaded: false,
      ready: false,
      readOnly: Boolean(t.readOnly),
      hasBlob: false,
      hasLongText: false,
      page: 0,
      hasMore: false,
      loading: false,
    });
  }
}

/* 懒加载某张表的行：
   - ≤ MAX_ROWS 的表一次取完整表（最多 2000 行），供编辑/整表保存；
   - 超过 MAX_ROWS 的大表只读，按 PAGE_SIZE 分页取当前页。 */
async function loadTableData(name, page = 0) {
  const t = workingTable(name);
  const cache = tableCache(name);
  if (!t || !cache || !host) return;
  const paged = Boolean(t.readOnly);
  if (!paged) {
    if (cache.loaded) return;
    if ((t.rowCount ?? 0) === 0) {
      cache.rows = [];
      cache.loaded = true;
      cache.ready = true;
      return;
    }
    cache.loading = true;
    try {
      const canvasId = deps.canvasIdOf();
      const res = await deps.dbTableRows(canvasId, host.src, Boolean(host.linked), name, 0, MAX_ROWS);
      if (!host || !active) return;
      cache.rows = res.rows || [];
      cache.loaded = true;
      cache.ready = true;
      cache.page = 0;
      cache.hasMore = false;
      cache.hasBlob = Boolean(res.hasBlob);
      cache.hasLongText = Boolean(res.hasLongText);
      /* 含 BLOB / 超长文本，或实际行数超过上限（外部改过库）：只读 */
      cache.readOnly = Boolean(res.readOnly || res.truncated || cache.hasBlob || cache.hasLongText);
    } finally {
      cache.loading = false;
    }
    return;
  }
  if (cache.ready && cache.page === page) return;
  cache.loading = true;
  try {
    const canvasId = deps.canvasIdOf();
    const res = await deps.dbTableRows(
      canvasId,
      host.src,
      Boolean(host.linked),
      name,
      page * PAGE_SIZE,
      PAGE_SIZE,
    );
    if (!host || !active) return;
    cache.rows = res.rows || [];
    cache.page = page;
    cache.ready = true;
    cache.hasMore = Boolean(res.truncated);
    cache.hasBlob = Boolean(res.hasBlob);
    cache.hasLongText = Boolean(res.hasLongText);
    cache.readOnly = true;
  } finally {
    cache.loading = false;
  }
}

/* ---------------- 全屏层 ---------------- */
function ensureRoot() {
  if (root) return true;
  root = document.createElement("div");
  root.className = "db-workbench";
  root.hidden = true;
  root.innerHTML = `
    <div class="dbw-bar">
      <span class="dbw-bar-ico">${ICONS.db}</span>
      <div class="dbw-bar-title">
        <span class="dbw-bar-name">—</span>
        <span class="dbw-bar-path">—</span>
      </div>
      <span class="dbw-bar-tag">SQLite</span>
      <span class="dbw-bar-spacer"></span>
      <span class="dbw-bar-state is-saved">状态：<b>已保存</b></span>
      <button type="button" class="dbw-exit" data-act="exit" title="返回画布" aria-label="返回画布">${ICONS.back}</button>
    </div>
    <div class="dbw-shell">
      <aside class="dbw-tables">
        <div class="dbw-side-head">
          <span>表</span>
          <button type="button" class="dbw-side-add" data-act="new-table" title="新建数据表" aria-label="新建数据表">＋</button>
        </div>
        <div class="dbw-tlist"></div>
      </aside>
      <main class="dbw-main">
        <nav class="dbw-tabs" role="tablist">
          <button type="button" class="dbw-tab is-on" data-tab="data">${ICONS.grid}数据</button>
          <button type="button" class="dbw-tab" data-tab="struct">${ICONS.struct}结构</button>
          <button type="button" class="dbw-tab" data-tab="er">${ICONS.er}关系</button>
          <button type="button" class="dbw-tab" data-tab="sql">${ICONS.sql}SQL</button>
          <button type="button" class="dbw-tab" data-tab="over">${ICONS.table}概览</button>
        </nav>
        <div class="dbw-view"></div>
      </main>
    </div>`;

  const hostEl = document.querySelector(".canvas-content") || document.querySelector(".canvas-main") || document.body;
  hostEl.append(root);

  ui = {
    barName: root.querySelector(".dbw-bar-name"),
    barPath: root.querySelector(".dbw-bar-path"),
    barState: root.querySelector(".dbw-bar-state"),
    tlist: root.querySelector(".dbw-tlist"),
    view: root.querySelector(".dbw-view"),
    tabs: [...root.querySelectorAll(".dbw-tab")],
    exit: root.querySelector(".dbw-exit"),
  };

  ui.exit.addEventListener("click", closeDb);
  root.querySelector(".dbw-side-add").addEventListener("click", () => void newTableFlow());
  ui.tabs.forEach((b) => b.addEventListener("click", () => {
    state.tab = b.dataset.tab;
    renderAll();
  }));

  /* 键盘：Esc 退出；数据页不吞输入。SQL 页 Ctrl/Cmd+Enter 执行在各自视图里绑。 */
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const inField = e.target.closest && e.target.closest("input, textarea, [contenteditable]");
      if (!inField) {
        e.preventDefault();
        e.stopPropagation();
        closeDb();
      }
    }
  }, true);

  return true;
}

/* ---------------- 打开 / 关闭 ---------------- */
export function dbActive() {
  return active;
}

export async function openDbWorkbench(item) {
  if (active || !item || !ensureRoot()) return false;
  const canvasId = deps?.canvasIdOf?.() || "";
  if (!canvasId) return false;
  if (!item.src) return false;

  host = item;
  active = true;
  root.hidden = false;
  document.body.classList.add("is-reading");

  ui.barName.textContent = item.name || "database.db";
  ui.barPath.textContent = "加载中…";
  ui.view.innerHTML = '<div class="dbw-sql-empty">正在打开数据库…</div>';
  refreshBarState();

  try {
    info = await deps.dbInspect(canvasId, item.src, Boolean(item.linked));
    resetTableCaches();
    state.table = info.tables[0]?.name || null;
    state.filter = "";
    state.selectedRows = new Set();
    state.sql = "";
    state.lastSql = null;
    state.colWidths = {};

    ui.barName.textContent = info.name || item.name || "database.db";
    ui.barPath.textContent = info.path || item.src;
    if (state.table) {
      ui.view.innerHTML = '<div class="dbw-sql-empty">正在读取数据…</div>';
      await loadTableData(state.table);
    }
    if (!active) return true;
    renderAll();
    return true;
  } catch (error) {
    info = null;
    ui.barPath.textContent = item.src;
    ui.view.innerHTML = `<div class="dbw-sql-err">⚠ ${esc(error?.message || String(error))}</div>`;
    return true;
  }
}

export async function closeDb({ force = false } = {}) {
  if (!active) return;
  /* 有未保存改动时先拦一下，避免误触丢失（强制关闭时跳过，比如切画布） */
  if (!force && dirtyCount() > 0) {
    const ask = deps?.confirmDialog
      ? deps.confirmDialog({
          title: "退出数据库工作台",
          message: `有 ${dirtyCount()} 张表还有未保存的改动，退出会丢失这些改动。确定退出吗？`,
          okText: "退出",
          danger: true,
        })
      : Promise.resolve(confirm(`有 ${dirtyCount()} 张表还有未保存的改动，确定要退出吗？`));
    const sure = await ask;
    if (!sure) return;
  }
  active = false;
  host = null;
  info = null;
  tableData = new Map();
  dirty = new Map();
  state = { table: null, tab: "data", filter: "", sql: "", selectedRows: new Set(), lastSql: null, colWidths: {} };
  editingCell = null;
  root.hidden = true;
  document.body.classList.remove("is-reading");
  if (deps?.onClose) deps.onClose();
}

/* ---------------- 状态条 ---------------- */
function refreshBarState() {
  if (!ui) return;
  const n = dirtyCount();
  const b = ui.barState.querySelector("b");
  ui.barState.classList.toggle("is-saved", n === 0);
  if (n > 0) {
    b.textContent = `未保存 ${n} 处`;
  } else {
    b.textContent = "已保存";
  }
}

function toast(msg) {
  deps?.showToast ? deps.showToast(msg) : console.log(msg);
}

/* ---------------- 渲染 ---------------- */
function renderSide() {
  if (!info) return;
  const tables = info.tables;
  ui.tlist.innerHTML = tables
    .map((t) => {
      const on = t.name === state.table;
      const ro = tableIsReadOnly(t.name);
      return `<div class="dbw-titem${on ? " is-on" : ""}${ro ? " is-ro" : ""}" data-table="${esc(t.name)}">
        <button type="button" class="dbw-titem-main" data-table="${esc(t.name)}">
          <span class="dbw-titem-ico">${ICONS.table}</span>
          <span class="dbw-titem-name">${esc(t.name)}</span>
          <span class="dbw-titem-n">${t.rowCount ?? tableRows(t.name).length}</span>
        </button>
        <button type="button" class="dbw-trow-act" data-act="edit-table" data-table="${esc(t.name)}" title="编辑表" aria-label="编辑表">${ICONS.edit}</button>
        <button type="button" class="dbw-trow-act is-del" data-act="drop-table" data-table="${esc(t.name)}" title="删除表" aria-label="删除表">${ICONS.trash}</button>
      </div>`;
    })
    .join("");
  ui.tlist.querySelectorAll(".dbw-titem-main").forEach((b) =>
    b.addEventListener("click", () => void openTable(b.dataset.table)),
  );
  ui.tlist.querySelectorAll('[data-act="edit-table"]').forEach((b) =>
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      void editTableFlow(b.dataset.table);
    }),
  );
  ui.tlist.querySelectorAll('[data-act="drop-table"]').forEach((b) =>
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      void dropTableFlow(b.dataset.table);
    }),
  );
}

function renderTabs() {
  ui.tabs.forEach((b) => b.classList.toggle("is-on", b.dataset.tab === state.tab));
}

/* 切到某张表：没加载过就先去后端取（小表整表、大表第一页），再渲染 */
async function openTable(name) {
  state.table = name;
  state.filter = "";
  state.selectedRows = new Set();
  state.tab = "data";
  renderSide();
  renderTabs();
  const cache = tableCache(name);
  if (!cache?.ready) {
    ui.view.innerHTML = '<div class="dbw-sql-empty">正在读取数据…</div>';
    try {
      await loadTableData(name, 0);
    } catch (error) {
      if (state.table === name && active) {
        ui.view.innerHTML = `<div class="dbw-sql-err">⚠ ${esc(error?.message || String(error))}</div>`;
      }
      return;
    }
    if (state.table !== name || !active) return;
  }
  renderAll();
}

function renderAll() {
  renderSide();
  renderTabs();
  const v = ui.view;
  /* 空库（一张表都没有，比如刚新建的 .db）：数据/结构页没有可渲染的表，
     不兜住的话界面会一直停在打开时的「正在打开数据库…」提示 */
  if (!info?.tables?.length && (state.tab === "data" || state.tab === "struct")) {
    renderEmptyView();
    return;
  }
  if (state.tab === "data") renderDataView();
  else if (state.tab === "struct") renderStructView();
  else if (state.tab === "er") renderErView();
  else if (state.tab === "sql") renderSqlView();
  else renderOverView();
}

/* 空库占位：刚新建的 SQLite 库还没有任何表 */
function renderEmptyView() {
  ui.view.innerHTML = `
    <div class="dbw-empty">
      <div class="dbw-empty-ico">${ICONS.db}</div>
      <div class="dbw-empty-title">这个数据库还没有表</div>
      <div class="dbw-empty-note">新建的 SQLite 库是空的，先建一张表就能开始录入数据；也可以把建好表的 .db 文件换进来再重新打开。</div>
      <button type="button" class="dbw-btn dbw-btn-primary dbw-empty-btn" data-act="new-table">＋ 新建数据表</button>
    </div>`;
  ui.view.querySelector(".dbw-empty-btn").addEventListener("click", () => void newTableFlow());
}

/* ---------------- 新建数据表 ---------------- */
let tableDialog = null;
const COL_TYPES = ["TEXT", "INTEGER", "REAL", "BLOB", "NUMERIC"];

function closeNewTableDialog() {
  if (!tableDialog) return;
  tableDialog.remove();
  tableDialog = null;
}

/* 有未保存的改动先问一句：改表结构 / 建表 / 删表后都要重新读库，未保存的改动会丢 */
async function confirmDirtyFor(what) {
  const n = dirtyCount();
  if (!n) return true;
  const msg = `有 ${n} 张表还有未保存的改动，${what}会重新加载数据库，这些改动会丢失。继续吗？`;
  return deps?.confirmDialog
    ? deps.confirmDialog({ title: what, message: msg, okText: "继续", danger: true })
    : Promise.resolve(confirm(msg));
}

async function newTableFlow() {
  if (!active || !host) return;
  if (!(await confirmDirtyFor("新建数据表"))) return;
  openNewTableDialog();
}

function openNewTableDialog() {
  if (!active || !root) return;
  closeNewTableDialog();
  const mask = document.createElement("div");
  mask.className = "dbw-dialog-mask";
  mask.innerHTML = `
    <div class="dbw-dialog" role="dialog" aria-modal="true" aria-label="新建数据表">
      <div class="dbw-dialog-head">
        <b>新建数据表</b>
        <button type="button" class="dbw-dialog-x" data-act="cancel" aria-label="关闭">×</button>
      </div>
      <div class="dbw-dialog-body">
        <label class="dbw-dlg-field">
          <span>表名</span>
          <input class="dbw-field" data-role="tname" placeholder="例如 books" spellcheck="false" autocomplete="off">
        </label>
        <div class="dbw-dlg-cols-head">
          <span>字段</span>
          <button type="button" class="dbw-btn dbw-btn-ghost" data-act="add-col">＋ 添加字段</button>
        </div>
        <div class="dbw-dlg-cols"></div>
        <div class="dbw-dlg-err" hidden></div>
      </div>
      <div class="dbw-dialog-foot">
        <button type="button" class="dbw-btn" data-act="cancel">取消</button>
        <button type="button" class="dbw-btn dbw-btn-primary" data-act="ok">创建</button>
      </div>
    </div>`;
  root.append(mask);
  tableDialog = mask;

  const colsBox = mask.querySelector(".dbw-dlg-cols");
  const nameInput = mask.querySelector('[data-role="tname"]');
  const errBox = mask.querySelector(".dbw-dlg-err");
  let cols = [
    { name: "id", type: "INTEGER", pk: true, notNull: false },
    { name: "name", type: "TEXT", pk: false, notNull: false },
  ];

  function showErr(msg) {
    errBox.hidden = !msg;
    errBox.textContent = msg || "";
  }

  function renderCols() {
    colsBox.innerHTML = cols
      .map(
        (c, i) => `<div class="dbw-dlg-col" data-i="${i}">
          <input class="dbw-field dbw-dlg-cname" data-k="name" placeholder="字段名" spellcheck="false" autocomplete="off" value="${esc(c.name)}">
          <select class="dbw-field dbw-dlg-ctype" data-k="type" aria-label="字段类型">${COL_TYPES.map(
            (t) => `<option value="${t}"${c.type === t ? " selected" : ""}>${t}</option>`,
          ).join("")}</select>
          <label class="dbw-dlg-chk" title="主键"><input type="checkbox" data-k="pk"${c.pk ? " checked" : ""}><span>PK</span></label>
          <label class="dbw-dlg-chk" title="非空"><input type="checkbox" data-k="notNull"${c.notNull ? " checked" : ""}><span>非空</span></label>
          <button type="button" class="dbw-dlg-del" data-act="del-col" title="删除字段" aria-label="删除字段"${cols.length <= 1 ? " disabled" : ""}>×</button>
        </div>`,
      )
      .join("");
  }

  colsBox.addEventListener("input", (e) => {
    const row = e.target.closest(".dbw-dlg-col");
    const key = e.target.dataset.k;
    if (!row || !key || e.target.type === "checkbox") return;
    cols[Number(row.dataset.i)][key] = e.target.value;
    showErr("");
  });
  colsBox.addEventListener("change", (e) => {
    const row = e.target.closest(".dbw-dlg-col");
    const key = e.target.dataset.k;
    if (!row || !key) return;
    if (e.target.type === "checkbox") cols[Number(row.dataset.i)][key] = e.target.checked;
    else if (e.target.tagName === "SELECT") cols[Number(row.dataset.i)][key] = e.target.value;
  });
  colsBox.addEventListener("click", (e) => {
    if (!e.target.closest('[data-act="del-col"]')) return;
    const row = e.target.closest(".dbw-dlg-col");
    if (!row || cols.length <= 1) return;
    cols.splice(Number(row.dataset.i), 1);
    renderCols();
  });

  mask.querySelector('[data-act="add-col"]').addEventListener("click", () => {
    cols.push({ name: "", type: "TEXT", pk: false, notNull: false });
    renderCols();
    colsBox.querySelector(".dbw-dlg-col:last-child .dbw-dlg-cname")?.focus();
  });

  mask.addEventListener("click", (e) => {
    if (e.target === mask) closeNewTableDialog();
  });
  mask.querySelectorAll('[data-act="cancel"]').forEach((b) => b.addEventListener("click", closeNewTableDialog));
  mask.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeNewTableDialog();
    }
  });

  const okBtn = mask.querySelector('[data-act="ok"]');
  async function submit() {
    showErr("");
    const tableName = nameInput.value.trim();
    if (!tableName) {
      showErr("表名不能为空");
      nameInput.focus();
      return;
    }
    if (/^sqlite_/i.test(tableName)) {
      showErr("sqlite_ 开头的表名是 SQLite 保留的，换一个");
      nameInput.focus();
      return;
    }
    const payload = cols.map((c) => ({
      name: String(c.name || "").trim(),
      type: c.type,
      pk: Boolean(c.pk),
      notNull: Boolean(c.notNull),
    }));
    if (!payload.length) {
      showErr("至少需要一列");
      return;
    }
    const seen = new Set();
    for (const c of payload) {
      if (!c.name) {
        showErr("列名不能为空");
        return;
      }
      const key = c.name.toLowerCase();
      if (seen.has(key)) {
        showErr(`列名重复：${c.name}`);
        return;
      }
      seen.add(key);
    }
    okBtn.disabled = true;
    try {
      const canvasId = deps.canvasIdOf();
      await deps.dbCreateTable(canvasId, host.src, Boolean(host.linked), tableName, payload);
      closeNewTableDialog();
      await reloadDbInfo(tableName, false);
      toast(`已新建数据表 ${tableName}`);
    } catch (error) {
      showErr(error?.message || String(error));
      okBtn.disabled = false;
    }
  }
  okBtn.addEventListener("click", () => void submit());
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
  });

  renderCols();
  nameInput.focus();
}

/* ---------------- 编辑 / 删除数据表 ---------------- */
async function editTableFlow(tableName) {
  if (!active || !host) return;
  if (!workingTable(tableName)) return;
  if (!(await confirmDirtyFor("编辑数据表"))) return;
  openEditTableDialog(tableName);
}

async function dropTableFlow(tableName) {
  if (!active || !host) return;
  const t = workingTable(tableName);
  if (!t) return;
  const rows = t.rowCount ?? 0;
  const n = dirtyCount();
  const msg = `确定删除表「${tableName}」吗？表里的 ${rows} 行数据和表结构会一起删掉，无法撤销。${n > 0 ? `还有 ${n} 张表未保存的改动也会一并丢失。` : ""}`;
  const sure = deps?.confirmDialog
    ? await deps.confirmDialog({ title: "删除数据表", message: msg, okText: "删除表", danger: true })
    : Promise.resolve(confirm(msg));
  if (!sure) return;
  try {
    const canvasId = deps.canvasIdOf();
    await deps.dbDropTable(canvasId, host.src, Boolean(host.linked), tableName);
    await reloadDbInfo(state.table === tableName ? "" : state.table, true);
    toast(`已删除数据表 ${tableName}`);
  } catch (error) {
    toast(`删除失败：${error?.message || error}`);
  }
}

function openEditTableDialog(tableName) {
  if (!active || !root) return;
  const t = workingTable(tableName);
  if (!t) return;
  closeNewTableDialog();
  const mask = document.createElement("div");
  mask.className = "dbw-dialog-mask";
  mask.innerHTML = `
    <div class="dbw-dialog" role="dialog" aria-modal="true" aria-label="编辑数据表">
      <div class="dbw-dialog-head">
        <b>编辑数据表</b>
        <button type="button" class="dbw-dialog-x" data-act="cancel" aria-label="关闭">×</button>
      </div>
      <div class="dbw-dialog-body">
        <label class="dbw-dlg-field">
          <span>表名</span>
          <input class="dbw-field" data-role="tname" spellcheck="false" autocomplete="off" value="${esc(t.name)}">
        </label>
        <div class="dbw-dlg-cols-head">
          <span>字段</span>
          <button type="button" class="dbw-btn dbw-btn-ghost" data-act="add-col">＋ 添加字段</button>
        </div>
        <div class="dbw-dlg-cols"></div>
        <div class="dbw-dlg-hint">改已有字段的类型 / 主键 / 非空会重建这张表并保留已有数据；带 UNIQUE、CHECK、外键等约束的表只支持改名和增删字段。</div>
        <div class="dbw-dlg-err" hidden></div>
      </div>
      <div class="dbw-dialog-foot">
        <button type="button" class="dbw-btn" data-act="cancel">取消</button>
        <button type="button" class="dbw-btn dbw-btn-primary" data-act="ok">保存</button>
      </div>
    </div>`;
  root.append(mask);
  tableDialog = mask;

  const colsBox = mask.querySelector(".dbw-dlg-cols");
  const nameInput = mask.querySelector('[data-role="tname"]');
  const errBox = mask.querySelector(".dbw-dlg-err");
  let cols = t.columns.map((c) => ({
    original: c.name,
    name: c.name,
    type: (c.type || "").trim().toUpperCase() || "TEXT",
    pk: Boolean(c.pk),
    notNull: Boolean(c.notNull),
  }));

  function showErr(msg) {
    errBox.hidden = !msg;
    errBox.textContent = msg || "";
  }

  function typeOptions(cur) {
    const list = COL_TYPES.includes(cur) ? COL_TYPES : [cur, ...COL_TYPES];
    return list
      .map((x) => `<option value="${esc(x)}"${x === cur ? " selected" : ""}>${esc(x)}</option>`)
      .join("");
  }

  function renderCols() {
    colsBox.innerHTML = cols
      .map((c, i) => {
        const isNew = !c.original;
        return `<div class="dbw-dlg-col" data-i="${i}">
          <input class="dbw-field dbw-dlg-cname" data-k="name" placeholder="字段名" spellcheck="false" autocomplete="off" value="${esc(c.name)}">
          <select class="dbw-field dbw-dlg-ctype" data-k="type" aria-label="字段类型">${typeOptions(c.type)}</select>
          <label class="dbw-dlg-chk" title="${isNew ? "新加字段不能设为主键" : "主键"}"><input type="checkbox" data-k="pk"${c.pk ? " checked" : ""}${isNew ? " disabled" : ""}><span>PK</span></label>
          <label class="dbw-dlg-chk" title="非空"><input type="checkbox" data-k="notNull"${c.notNull ? " checked" : ""}><span>非空</span></label>
          <button type="button" class="dbw-dlg-del" data-act="del-col" title="删除字段" aria-label="删除字段"${cols.length <= 1 ? " disabled" : ""}>×</button>
        </div>`;
      })
      .join("");
  }

  colsBox.addEventListener("input", (e) => {
    const row = e.target.closest(".dbw-dlg-col");
    const key = e.target.dataset.k;
    if (!row || !key || e.target.type === "checkbox") return;
    cols[Number(row.dataset.i)][key] = e.target.value;
    showErr("");
  });
  colsBox.addEventListener("change", (e) => {
    const row = e.target.closest(".dbw-dlg-col");
    const key = e.target.dataset.k;
    if (!row || !key) return;
    if (e.target.type === "checkbox") cols[Number(row.dataset.i)][key] = e.target.checked;
    else if (e.target.tagName === "SELECT") cols[Number(row.dataset.i)][key] = e.target.value;
  });
  colsBox.addEventListener("click", (e) => {
    if (!e.target.closest('[data-act="del-col"]')) return;
    const row = e.target.closest(".dbw-dlg-col");
    if (!row || cols.length <= 1) return;
    cols.splice(Number(row.dataset.i), 1);
    renderCols();
  });

  mask.querySelector('[data-act="add-col"]').addEventListener("click", () => {
    cols.push({ original: null, name: "", type: "TEXT", pk: false, notNull: false });
    renderCols();
    colsBox.querySelector(".dbw-dlg-col:last-child .dbw-dlg-cname")?.focus();
  });

  mask.addEventListener("click", (e) => {
    if (e.target === mask) closeNewTableDialog();
  });
  mask.querySelectorAll('[data-act="cancel"]').forEach((b) => b.addEventListener("click", closeNewTableDialog));
  mask.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeNewTableDialog();
    }
  });

  const okBtn = mask.querySelector('[data-act="ok"]');
  async function submit() {
    showErr("");
    const newName = nameInput.value.trim();
    if (!newName) {
      showErr("表名不能为空");
      nameInput.focus();
      return;
    }
    if (/^sqlite_/i.test(newName)) {
      showErr("sqlite_ 开头的表名是 SQLite 保留的，换一个");
      nameInput.focus();
      return;
    }
    const payload = cols.map((c) => ({
      original: c.original || null,
      name: String(c.name || "").trim(),
      type: c.type,
      pk: Boolean(c.pk),
      notNull: Boolean(c.notNull),
    }));
    if (!payload.length) {
      showErr("至少保留一列");
      return;
    }
    const seen = new Set();
    for (const c of payload) {
      if (!c.name) {
        showErr("列名不能为空");
        return;
      }
      const key = c.name.toLowerCase();
      if (seen.has(key)) {
        showErr(`列名重复：${c.name}`);
        return;
      }
      seen.add(key);
    }
    okBtn.disabled = true;
    try {
      const canvasId = deps.canvasIdOf();
      await deps.dbAlterTable(canvasId, host.src, Boolean(host.linked), tableName, newName, payload);
      closeNewTableDialog();
      await reloadDbInfo(newName, true);
      toast(`已更新数据表 ${newName}`);
    } catch (error) {
      showErr(error?.message || String(error));
      okBtn.disabled = false;
    }
  }
  okBtn.addEventListener("click", () => void submit());
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
  });

  renderCols();
  nameInput.focus();
  nameInput.select();
}

/* 建表 / 改表 / 删表后重新读一遍库：表清单/行数据全换新，默认落到新表的数据页 */
async function reloadDbInfo(preferTable = "", keepTab = false) {
  if (!host || !active) return;
  const canvasId = deps.canvasIdOf();
  info = await deps.dbInspect(canvasId, host.src, Boolean(host.linked));
  resetTableCaches();
  ui.barName.textContent = info.name || host.name || "database.db";
  ui.barPath.textContent = info.path || host.src;
  const has = preferTable && info.tables.some((t) => t.name === preferTable);
  state.table = has ? preferTable : (info.tables[0]?.name || null);
  state.filter = "";
  state.selectedRows = new Set();
  state.sql = "";
  state.lastSql = null;
  if (!keepTab) state.tab = "data";
  if (state.table) {
    try {
      await loadTableData(state.table);
    } catch (error) {
      toast(`读取数据失败：${error?.message || error}`);
    }
  }
  if (!active) return;
  renderAll();
  refreshBarState();
}

/* ---------------- 数据视图 ---------------- */
const COL_MIN_W = 72;
const COL_MAX_W = 460;

/* 估算一段文字占多宽：中文按 12px、其它按 7px（12px 字号下的近似值） */
function textPx(s) {
  let w = 0;
  for (const ch of String(s ?? "")) w += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 12 : 7;
  return w;
}

/* 没拖过列宽时的默认宽度：取「表头（字段名+PK+类型）」和「前 200 行内容」里最宽的 */
function defaultColWidth(c, rows, ci) {
  let w = Math.max(96, textPx(c.name) + textPx(c.type || "") + (c.pk ? 34 : 0) + 48);
  const limit = Math.min(rows.length, 200);
  for (let i = 0; i < limit; i += 1) {
    w = Math.max(w, textPx(cellText(rows[i]?.[ci])) + 32);
  }
  return Math.min(COL_MAX_W, Math.max(COL_MIN_W, Math.round(w)));
}

function renderDataView() {
  const t = workingTable(state.table);
  if (!t) return;
  const cols = tableColumns(state.table);
  const cache = tableCache(state.table);
  const isRo = tableIsReadOnly(state.table);
  /* paged = 行数超过 MAX_ROWS 的大表：只读、按页向后端取 */
  const paged = Boolean(t.readOnly);
  const roReason = isRo
    ? paged
      ? `只读（超过 ${MAX_ROWS} 行，分页浏览）`
      : cache?.hasBlob && cache?.hasLongText
        ? "只读（含 BLOB 与超长文本）"
        : cache?.hasBlob
          ? "只读（含 BLOB）"
          : cache?.hasLongText
            ? "只读（含超长文本）"
            : "只读"
    : "";

  /* rows / filtered 每次渲染都重新读：startCellEdit 改完 dirty 后重新渲染，
     不能吃 renderDataView 顶部那次抓的旧快照。 */
  const getRows = () => tableRows(state.table);
  const getFiltered = () => {
    const rows = getRows();
    const kw = state.filter.trim().toLowerCase();
    if (!kw) return { rows, filtered: rows, kw };
    const filtered = rows.filter((r) => r.some((v) => cellText(v).toLowerCase().includes(kw)));
    return { rows, filtered, kw };
  };
  const pageOffset = () => (paged ? (cache?.page || 0) * PAGE_SIZE : 0);

  ui.view.innerHTML = `
    <div class="dbw-toolbar">
      <div class="dbw-tb-title"><b>${esc(t.name)}</b><span>${cols.length} 个字段</span></div>
      <span class="dbw-spacer"></span>
      ${roReason ? `<span class="dbw-readonly-tag">${roReason}</span>` : ""}
      <input class="dbw-field dbw-filter" data-role="filter" placeholder="${paged ? "大表分页浏览，不支持筛选" : "在当前表筛选…"}" spellcheck="false" value="${esc(state.filter)}"${paged ? " disabled" : ""}>
      <button class="dbw-btn" data-role="add" type="button" ${isRo ? "disabled" : ""}>＋ 添加行</button>
      <button class="dbw-btn dbw-btn-danger" data-role="del" type="button" disabled>删除</button>
      <button class="dbw-btn dbw-btn-ghost" data-role="undo" type="button" disabled>撤销</button>
      <button class="dbw-btn dbw-btn-primary" data-role="save" type="button" ${isRo ? "disabled" : ""}>保存</button>
    </div>
    <div class="dbw-dt-wrap"></div>
    <footer class="dbw-status"></footer>`;

  const wrap = ui.view.querySelector(".dbw-dt-wrap");
  const status = ui.view.querySelector(".dbw-status");

  async function gotoPage(target) {
    if (!paged || !cache) return;
    const totalPages = Math.max(1, Math.ceil((t.rowCount || 0) / PAGE_SIZE));
    const next = Math.max(0, Math.min(totalPages - 1, target));
    if (next === cache.page && cache.ready) return;
    status.innerHTML = '<span>正在读取数据…</span>';
    try {
      await loadTableData(state.table, next);
      if (!active || state.table !== t.name || state.tab !== "data") return;
      state.selectedRows = new Set();
      renderDataView();
    } catch (error) {
      toast(`读取失败：${error?.message || error}`);
      refreshChrome();
    }
  }

  function refreshChrome() {
    const d = tableDirty(state.table);
    const sel = state.selectedRows.size;
    const { rows, filtered, kw } = getFiltered();
    const offset = pageOffset();
    const total = t.rowCount ?? rows.length;
    const rowInfo = paged
      ? `<span class="dbw-pager">
          <button type="button" class="dbw-pg-btn" data-act="prev-page"${(cache?.page || 0) <= 0 ? " disabled" : ""}>‹ 上一页</button>
          <span class="dbw-pg-info">第 ${rows.length ? offset + 1 : 0}–${offset + rows.length} 行 / 共 ${total} 行</span>
          <button type="button" class="dbw-pg-btn" data-act="next-page"${cache?.hasMore ? "" : " disabled"}>下一页 ›</button>
        </span>`
      : `<span>${rows.length} 行${kw ? `（显示 ${filtered.length}）` : ""}</span>`;
    status.innerHTML = `<b>${esc(t.name)}</b><span class="sep"></span>${rowInfo}<span class="sep"></span><span>${cols.length} 个字段</span><span class="sep"></span><span>已选 ${sel} 行</span><span class="sep"></span><span class="${d ? "st-dirty" : "st-saved"}">${d ? "● 未保存" : "已保存"}</span>`;
    if (paged) {
      status.querySelector('[data-act="prev-page"]')?.addEventListener("click", () => void gotoPage((cache?.page || 0) - 1));
      status.querySelector('[data-act="next-page"]')?.addEventListener("click", () => void gotoPage((cache?.page || 0) + 1));
    }
    ui.view.querySelector('[data-role="del"]').disabled = sel === 0 || isRo;
    ui.view.querySelector('[data-role="undo"]').disabled = !d;
    ui.view.querySelector('[data-role="save"]').disabled = !d || isRo;
    refreshBarState();
  }

  function colWidthMap() {
    if (!state.colWidths[state.table]) state.colWidths[state.table] = {};
    return state.colWidths[state.table];
  }

  function renderTable() {
    const numCol = cols.map((c) => isNumType(c.type));
    const { rows, filtered, kw } = getFiltered();
    const offset = pageOffset();
    const originalCount = cache?.rows?.length || 0;
    const savedWidths = colWidthMap();
    const widths = cols.map((c, i) => {
      const saved = Number(savedWidths[c.name]);
      if (Number.isFinite(saved) && saved >= COL_MIN_W) return Math.round(saved);
      return defaultColWidth(c, rows, i);
    });
    const totalW = 34 + 38 + widths.reduce((a, b) => a + b, 0);
    const allChecked =
      filtered.length > 0 && filtered.every((row, fi) => state.selectedRows.has(kw ? rows.indexOf(row) : fi));
    wrap.innerHTML = `<table class="dbw-dt dbw-dt-fixed" style="width:${totalW}px">
      <colgroup>
        <col style="width:34px"><col style="width:38px">
        ${widths.map((w, i) => `<col data-col="${i}" style="width:${w}px">`).join("")}
      </colgroup>
      <thead><tr>
        <th class="col-check"><input type="checkbox" data-role="checkall"${allChecked ? " checked" : ""}></th>
        <th class="col-index">#</th>
        ${cols.map((c, i) => `<th class="${numCol[i] ? "num" : ""}"><span class="th-in">${esc(c.name)}${c.pk ? '<span class="pk">PK</span>' : ""}<span class="type">${esc(c.type)}</span></span><span class="col-resizer" data-col="${i}" title="拖动调整列宽"></span></th>`).join("")}
      </tr></thead>
      <tbody>${filtered
        .map((row, fi) => {
          const origIdx = kw ? rows.indexOf(row) : fi;
          const sel = state.selectedRows.has(origIdx);
          const isNew = !isRo && origIdx >= originalCount;
          return `<tr data-row="${origIdx}" class="${sel ? "is-selected" : ""}${isNew ? " is-new" : ""}">
            <td class="col-check"><input type="checkbox" data-role="rowcheck" ${sel ? "checked" : ""}></td>
            <td class="col-index">${paged ? offset + origIdx + 1 : origIdx + 1}</td>
            ${row.map((v, ci) => {
              const text = v == null ? '<span class="cell-null">NULL</span>' : esc(cellText(v));
              return `<td class="${numCol[ci] ? "num" : ""}" data-col="${ci}" data-row="${origIdx}">${text}</td>`;
            }).join("")}
          </tr>`;
        })
        .join("")}</tbody>
    </table>`;
  }

  /* 挂给模块级的 startCellEdit 用 */
  dataViewRender = { renderTable, refreshChrome };
  renderTable();

  /* 勾选：全选和单行都走 wrap 上的事件委托。
     表格每次 renderTable 都会整块重建，直接绑在表头复选框上的监听器会跟着旧 DOM 丢掉，
     表现就是「点全选没反应」——所以不能单独绑在 checkall 元素上 */
  wrap.addEventListener("change", (e) => {
    const all = e.target.closest?.('[data-role="checkall"]');
    if (all) {
      const { rows, filtered } = getFiltered();
      state.selectedRows = all.checked ? new Set(filtered.map((r) => rows.indexOf(r))) : new Set();
      renderTable();
      refreshChrome();
      return;
    }
    const cb = e.target.closest?.('[data-role="rowcheck"]');
    if (!cb) return;
    const idx = Number(cb.closest("tr").dataset.row);
    if (cb.checked) state.selectedRows.add(idx);
    else state.selectedRows.delete(idx);
    renderTable();
    refreshChrome();
  });

  /* 拖动表头右侧分隔线改列宽：直接改 colgroup 的 col 宽度和 table 总宽 */
  wrap.addEventListener("mousedown", (e) => {
    const grip = e.target.closest?.(".col-resizer");
    if (!grip) return;
    e.preventDefault();
    e.stopPropagation();
    const ci = Number(grip.dataset.col);
    const colName = cols[ci]?.name;
    const colEl = wrap.querySelector(`col[data-col="${ci}"]`);
    const tableEl = wrap.querySelector("table");
    if (!colName || !colEl || !tableEl) return;
    const startX = e.clientX;
    const startW = parseFloat(colEl.style.width) || COL_MIN_W;
    const otherW = [...wrap.querySelectorAll("col")].reduce((sum, el) => {
      const w = parseFloat(el.style.width) || 0;
      return sum + (el === colEl ? 0 : w);
    }, 0);
    let curW = startW;
    document.body.classList.add("dbw-col-resizing");
    const onMove = (ev) => {
      curW = Math.max(COL_MIN_W, Math.min(COL_MAX_W, Math.round(startW + ev.clientX - startX)));
      colEl.style.width = `${curW}px`;
      tableEl.style.width = `${otherW + curW}px`;
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.classList.remove("dbw-col-resizing");
      colWidthMap()[colName] = curW;
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });

  /* 双击单元格编辑（只读表不编辑） */
  if (!isRo) {
    wrap.addEventListener("dblclick", (e) => {
      const td = e.target.closest?.("td[data-col]");
      if (!td) return;
      const rowIdx = Number(td.dataset.row);
      const colIdx = Number(td.dataset.col);
      startCellEdit(rowIdx, colIdx);
    });
  }

  ui.view.querySelector('[data-role="filter"]').addEventListener("input", (e) => {
    state.filter = e.target.value;
    renderTable();
    refreshChrome();
  });

  ui.view.querySelector('[data-role="add"]').addEventListener("click", () => {
    const d = ensureDirty(state.table);
    const blank = cols.map(() => null);
    d.rows.push(blank);
    state.selectedRows = new Set([d.rows.length - 1]);
    renderTable();
    refreshChrome();
    wrap.scrollTop = wrap.scrollHeight;
    startCellEdit(d.rows.length - 1, 0);
  });

  ui.view.querySelector('[data-role="del"]').addEventListener("click", () => {
    if (!state.selectedRows.size) return;
    const d = ensureDirty(state.table);
    const idxs = [...state.selectedRows].sort((a, b) => b - a);
    for (const i of idxs) d.rows.splice(i, 1);
    state.selectedRows = new Set();
    renderTable();
    refreshChrome();
    toast(`已删除 ${idxs.length} 行（尚未保存）`);
  });

  ui.view.querySelector('[data-role="undo"]').addEventListener("click", () => {
    const d = dirty.get(state.table);
    if (!d) return;
    d.rows = JSON.parse(d.origin);
    state.selectedRows = new Set();
    renderTable();
    refreshChrome();
    toast("已撤销未保存的更改");
  });

  ui.view.querySelector('[data-role="save"]').addEventListener("click", async () => {
    const d = dirty.get(state.table);
    if (!d) return;
    const rows = d.rows;
    const columns = cols.map((c) => c.name);
    const btn = ui.view.querySelector('[data-role="save"]');
    btn.disabled = true;
    try {
      const canvasId = deps.canvasIdOf();
      await deps.dbSaveTable(canvasId, host.src, Boolean(host.linked), state.table, columns, rows);
      d.origin = JSON.stringify(rows);
      /* 同步缓存里的原始行和行数：保存后这些「新增行」不再是新的 */
      const tw = workingTable(state.table);
      if (tw) tw.rowCount = rows.length;
      if (cache) {
        cache.rows = rows.map((r) => [...r]);
        cache.loaded = true;
        cache.ready = true;
      }
      renderTable();
      refreshChrome();
      renderSide();
      toast(`已保存 ${state.table}`);
    } catch (error) {
      toast(`保存失败：${error?.message || error}`);
    } finally {
      btn.disabled = false;
    }
  });

  refreshChrome();
}

function startCellEdit(rowIdx, colIdx) {
  if (!ui) return;
  const t = workingTable(state.table);
  if (!t || tableIsReadOnly(state.table)) return;
  const cols = tableColumns(state.table);
  const rows = tableRows(state.table);
  const v = rows[rowIdx]?.[colIdx];
  const td = ui.view.querySelector(`td[data-row="${rowIdx}"][data-col="${colIdx}"]`);
  if (!td) return;

  const isNum = isNumType(cols[colIdx]?.type);
  const cur = v == null ? "" : cellText(v);
  td.classList.add("cell-edit");
  td.innerHTML = `<input class="${isNum ? "num" : ""}" value="${esc(cur)}" spellcheck="false">`;
  const input = td.querySelector("input");
  input.focus();
  if (!isNum) input.select();

  let done = false;
  function commit() {
    if (done) return;
    done = true;
    const raw = input.value;
    let next = null;
    if (raw === "") {
      next = null;
    } else if (isNum) {
      const n = Number(raw);
      next = Number.isFinite(n) ? n : raw;
    } else {
      next = raw;
    }
    /* 第一次真正改单元格时才拷贝整表工作副本 */
    const d = ensureDirty(state.table);
    d.rows[rowIdx][colIdx] = next;
    dataViewRender?.renderTable();
    dataViewRender?.refreshChrome();
  }
  function cancel() {
    if (done) return;
    done = true;
    dataViewRender?.renderTable();
    dataViewRender?.refreshChrome();
  }
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  });
}

/* ---------------- 结构视图 ---------------- */
function ddlOf(t) {
  const lines = t.columns.map((c) => {
    let line = `  ${c.name} ${c.type || "TEXT"}`;
    if (c.pk) line += " PRIMARY KEY";
    if (c.notNull && !c.pk) line += " NOT NULL";
    return line;
  });
  return `CREATE TABLE ${t.name} (\n${lines.join(",\n")}\n);`;
}

function renderStructView() {
  const t = workingTable(state.table);
  if (!t) return;
  ui.view.innerHTML = `
    <div class="dbw-struct">
      <div class="dbw-struct-head">
        <b>${esc(t.name)}</b><span>${t.columns.length} 列 · ${t.rowCount ?? 0} 行</span>
        <span class="dbw-struct-acts">
          <button type="button" class="dbw-btn" data-act="edit-table">${ICONS.edit}编辑表</button>
          <button type="button" class="dbw-btn dbw-btn-danger" data-act="drop-table">${ICONS.trash}删除表</button>
        </span>
      </div>
      <div class="dbw-cols">
        ${t.columns.map((c) => `<div class="dbw-col">
          <span class="dbw-col-name">${esc(c.name)}</span>
          <span class="dbw-col-type">${esc(c.type || "—")}</span>
          <span class="dbw-col-flags">${c.pk ? '<em class="pk">PRIMARY KEY</em>' : ""}${c.notNull && !c.pk ? "<em>NOT NULL</em>" : ""}${!c.pk && !c.notNull ? "<em>可空</em>" : ""}</span>
        </div>`).join("")}
      </div>
      <div class="dbw-ddl-label">建表语句</div>
      <pre class="dbw-ddl"><code>${highlightSql(ddlOf(t))}</code></pre>
    </div>`;
  ui.view.querySelector('[data-act="edit-table"]').addEventListener("click", () => void editTableFlow(t.name));
  ui.view.querySelector('[data-act="drop-table"]').addEventListener("click", () => void dropTableFlow(t.name));
}

/* ---------------- 关系（ER）视图 ---------------- */
function renderErView() {
  if (!info) return;
  const tables = info.tables;
  const n = tables.length;
  /* 网格布点：卡片在 100×100 坐标系里错开 */
  const pos = (i) => {
    const cols = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    const c = i % cols;
    const r = Math.floor(i / cols);
    return {
      left: `${(c * 100) / cols + 2}%`,
      top: `${(r * 100) / rows + 5}%`,
      width: `${Math.max(18, 90 / cols)}%`,
    };
  };
  const fkEdges = [];
  tables.forEach((t, i) => {
    (t.fk || []).forEach((fk) => fkEdges.push({ from: t.name, to: fk.table, col: fk.from }));
  });
  ui.view.innerHTML = `
    <div class="dbw-er-wrap">
      <div class="dbw-er-title">${n} 张表 · ${fkEdges.length} 条外键关联 · 点击表卡查看数据</div>
      <div class="dbw-er">
        ${tables.map((t, i) => {
          const p = pos(i);
          return `<div class="dbw-er-card" data-table="${esc(t.name)}" style="left:${p.left};top:${p.top};width:${p.width}">
            <div class="dbw-er-card-head">${ICONS.table}${esc(t.name)}<span>${t.rowCount ?? 0} 行</span></div>
            ${t.columns.map((c) => {
              const fk = (t.fk || []).find((f) => f.from === c.name);
              return `<div class="dbw-er-f">${c.pk ? '<span class="pk-dot"></span>' : "<span></span>"}${esc(c.name)}${fk ? `<span class="fk">→ ${esc(fk.table)}.${esc(fk.to || "id")}</span>` : ""}</div>`;
            }).join("")}
          </div>`;
        }).join("")}
      </div>
    </div>`;
  ui.view.querySelectorAll(".dbw-er-card").forEach((c) => c.addEventListener("click", () => openTable(c.dataset.table)));
}

/* ---------------- SQL 视图 ---------------- */
function highlightSql(sql) {
  return esc(sql)
    .replace(/\b(SELECT|FROM|WHERE|ORDER|BY|GROUP|HAVING|LIMIT|OFFSET|JOIN|LEFT|RIGHT|INNER|ON|AND|OR|NOT|NULL|AS|DISTINCT|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|PRIMARY|KEY|FOREIGN|REFERENCES|INDEX|DESC|ASC|LIKE|IN|BETWEEN|IS|CASE|WHEN|THEN|ELSE|END|COUNT|SUM|AVG|MIN|MAX|PRAGMA)\b/gi, '<span class="dbw-sq-k">$1</span>')
    .replace(/'[^']*'/g, '<span class="dbw-sq-s">$&</span>')
    .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="dbw-sq-n">$1</span>')
    .replace(/--[^\n]*/g, '<span class="dbw-sq-c">$&</span>');
}

function renderResultTable(res) {
  return `<table class="dbw-dt">
    <thead><tr><th class="col-index">#</th>${res.cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${res.rows.map((row, i) => `<tr><td class="col-index">${i + 1}</td>${row.map((v) => {
      const text = v == null ? '<span class="cell-null">NULL</span>' : esc(cellText(v));
      const num = typeof v === "number" ? "num" : "";
      return `<td class="${num}">${text}</td>`;
    }).join("")}</tr>`).join("")}</tbody>
  </table>`;
}

function renderSqlOut() {
  const hostEl = ui.view.querySelector('[data-role="sql-out"]');
  if (!hostEl) return;
  const res = state.lastSql;
  if (!res) {
    hostEl.innerHTML = '<div class="dbw-sql-empty">输入 SQL 后点「执行」，或点下面的示例查询</div>';
    return;
  }
  if (!res.ok) {
    hostEl.innerHTML = `<div class="dbw-sql-err">⚠ ${esc(res.message)}</div>`;
    return;
  }
  const extra = res.truncated ? " · 结果已截断" : "";
  hostEl.innerHTML = `<div class="dbw-result">
    <div class="dbw-result-meta"><b>结果</b><span>${res.rows.length} 行 · ${res.cols.length} 列${extra}</span></div>
    <div class="dbw-dt-wrap">${renderResultTable(res)}</div>
  </div>`;
}

async function runSql(sqlText) {
  if (!host) return;
  const canvasId = deps.canvasIdOf();
  try {
    const res = await deps.dbQuery(canvasId, host.src, Boolean(host.linked), sqlText);
    state.lastSql = { ok: true, cols: res.cols || [], rows: res.rows || [], truncated: res.truncated };
  } catch (error) {
    state.lastSql = { ok: false, message: error?.message || String(error) };
  }
  renderSqlOut();
}

function renderSqlView() {
  const samples = [
    `SELECT * FROM ${state.table || "表名"}`,
    `PRAGMA table_info(${state.table || "表名"})`,
    `SELECT name FROM sqlite_master WHERE type='table'`,
  ];
  if (!state.sql && info) {
    state.sql = state.table
      ? `SELECT * FROM ${state.table}`
      : "SELECT name FROM sqlite_master WHERE type='table'";
  }
  ui.view.innerHTML = `
    <div class="dbw-sqlview">
      <div class="dbw-sql-head"><b>SQL 查询</b><span>只读控制台（SELECT / PRAGMA）；改数据请用「数据」页签</span></div>
      <div class="dbw-editor">
        <pre data-role="hl"><code>${highlightSql(state.sql)}</code></pre>
        <textarea data-role="sql" spellcheck="false" aria-label="SQL 编辑器">${esc(state.sql)}</textarea>
      </div>
      <div class="dbw-run-row">
        <button class="dbw-btn dbw-btn-primary" data-role="run" type="button">${ICONS.play}执行</button>
        <span style="font-size:11px;color:var(--db-faint)">Ctrl / ⌘ + Enter</span>
        <div class="dbw-chips">${samples.map((s) => `<button type="button" class="dbw-chipq" data-sql="${esc(s)}">${esc(s.replace(/^(SELECT|PRAGMA) /i, ""))}</button>`).join("")}</div>
      </div>
      <div data-role="sql-out" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>
    </div>`;

  const ta = ui.view.querySelector('[data-role="sql"]');
  const hl = ui.view.querySelector('[data-role="hl"]').querySelector("code");
  ta.addEventListener("input", () => {
    state.sql = ta.value;
    hl.innerHTML = highlightSql(ta.value);
  });
  ta.addEventListener("scroll", () => {
    ui.view.querySelector('[data-role="hl"]').scrollTop = ta.scrollTop;
  });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      runSql(ta.value);
    }
  });
  ui.view.querySelector('[data-role="run"]').addEventListener("click", () => runSql(ta.value));
  ui.view.querySelectorAll(".dbw-chipq").forEach((c) => {
    c.addEventListener("click", () => {
      state.sql = c.dataset.sql;
      ta.value = state.sql;
      hl.innerHTML = highlightSql(state.sql);
      runSql(state.sql);
    });
  });
  renderSqlOut();
}

/* ---------------- 概览视图 ---------------- */
function renderOverView() {
  if (!info) return;
  const totalRows = info.tables.reduce((n, t) => n + (t.rowCount ?? 0), 0);
  ui.view.innerHTML = `
    <div class="dbw-over">
      <div class="dbw-stats">
        <div class="dbw-stat"><div class="dbw-stat-k">表</div><div class="dbw-stat-v">${info.tables.length}<small>张</small></div></div>
        <div class="dbw-stat"><div class="dbw-stat-k">总行数</div><div class="dbw-stat-v">${totalRows}<small>行</small></div></div>
        <div class="dbw-stat"><div class="dbw-stat-k">文件大小</div><div class="dbw-stat-v">${fmtSize(info.size)}</div></div>
        <div class="dbw-stat"><div class="dbw-stat-k">引擎</div><div class="dbw-stat-v" style="font-size:15px;padding-top:3px">SQLite</div></div>
      </div>
      <div class="dbw-cards">
        ${info.tables.map((t) => `<button type="button" class="dbw-tcard" data-table="${esc(t.name)}">
          <span class="dbw-tcard-top">${ICONS.table}<b>${esc(t.name)}</b><span>${t.rowCount ?? 0} 行</span></span>
          <span class="dbw-tcard-note">${t.columns.length} 个字段${tableIsReadOnly(t.name) ? " · 只读" : ""}</span>
          <span class="dbw-tcard-fields">${t.columns.slice(0, 5).map((c) => `<em>${esc(c.name)}</em>`).join("")}${t.columns.length > 5 ? `<em>+${t.columns.length - 5}</em>` : ""}</span>
          <span class="dbw-tcard-go">浏览数据 →</span>
        </button>`).join("")}
      </div>
    </div>`;
  ui.view.querySelectorAll(".dbw-tcard").forEach((c) => c.addEventListener("click", () => openTable(c.dataset.table)));
}

/* ---------------- 对外 ---------------- */
export function initDbWorkbench(d) {
  deps = d || {};
}

export function isDbFile(item) {
  if (!item || item.type !== "file") return false;
  const ext = String(item.ext || "").toLowerCase();
  return ext === "db" || ext === "sqlite" || ext === "sqlite3";
}
