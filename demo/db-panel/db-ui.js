/* 数据库面板 demo 公共 UI：SVG 图标、可编辑数据表 buildTable、顶栏/画布场景模板、
   打开关闭联动与 toast。各方案页面只写自己的布局与少量胶水代码。 */

export const ICONS = {
  db: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5.5" rx="7" ry="3"/><path d="M5 5.5v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6"/><path d="M5 11.5v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6"/></svg>`,
  close: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>`,
  plus: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>`,
  save: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 2.8h7.2L13 5.8v7.4H3z"/><path d="M5.2 2.8v3.4h5V2.8M5.2 13.2V9.2h5.6v4"/></svg>`,
  trash: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.2 4.5l.6 8.7h6.4l.6-8.7M6.8 7v4M9.2 7v4"/></svg>`,
  undo: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5h6.2a3.4 3.4 0 1 1 0 6.8H6"/><path d="M5.4 4 3 6.5 5.4 9"/></svg>`,
  play: `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M4.6 3.2 12.6 8l-8 4.8z"/></svg>`,
  table: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2.2" y="3" width="11.6" height="10" rx="1.6"/><path d="M2.2 6.3h11.6M2.2 9.6h11.6M6.2 3v10"/></svg>`,
  sql: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.4 4 2.2 8l3.2 4M10.6 4l3.2 4-3.2 4M8.8 3.2 7.2 12.8"/></svg>`,
  columns: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.6 4h10.8M2.6 8h10.8M2.6 12h7.2"/></svg>`,
  chev: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.8 10.2 8 6 12.2"/></svg>`,
  grid: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2.4" y="2.4" width="4.4" height="4.4" rx="1"/><rect x="9.2" y="2.4" width="4.4" height="4.4" rx="1"/><rect x="2.4" y="9.2" width="4.4" height="4.4" rx="1"/><rect x="9.2" y="9.2" width="4.4" height="4.4" rx="1"/></svg>`,
  json: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.6 2.8c-1.2 0-1.8.7-1.8 1.9v1.4c0 .8-.5 1.4-1.4 1.9.9.5 1.4 1.1 1.4 1.9v1.4c0 1.2.6 1.9 1.8 1.9M10.4 2.8c1.2 0 1.8.7 1.8 1.9v1.4c0 .8.5 1.4 1.4 1.9-.9.5-1.4 1.1-1.4 1.9v1.4c0 1.2-.6 1.9-1.8 1.9"/></svg>`,
  link: `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-1 1M9.4 6.6a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l1-1"/></svg>`,
};

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

/* ---------- toast ---------- */
let toastTimer = 0;
export function toast(msg) {
  let el = document.getElementById("demo-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "demo-toast";
    el.className = "toast";
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-show"), 2200);
}

/* ---------- 画布场景里的 SQLite 文件面板 ---------- */
export function sceneHtml(store) {
  const count = store.tables.length;
  return `
    <div class="scene-lead"><i></i><b>画布</b>　双击 <b>${esc(store.info.name)}</b> 面板打开数据库</div>
    <div>
      <button type="button" class="sqlite-card" data-open-db title="双击打开数据库">
        <span class="sqlite-cover">
          <span class="sqlite-tag">SQLITE</span>
          <span class="sqlite-icon">${ICONS.db}</span>
          <span class="sqlite-foot"><span>${count} tables</span><span>${esc(store.info.size)}</span></span>
        </span>
        <span class="sqlite-meta">
          <span class="sqlite-meta-dot"></span>
          <span class="sqlite-meta-text">
            <span class="sqlite-name">${esc(store.info.name)}</span>
            <span class="sqlite-sub">${esc(store.info.engine)} · ${count} 张表</span>
          </span>
        </span>
      </button>
      <p class="scene-hint">双击面板打开 · 或 <button class="btn btn-soft btn-sm" data-open-db-btn type="button">打开数据库</button></p>
    </div>`;
}

/* ---------- 数据库窗口顶栏 ---------- */
export function dbBarHtml(store, { subtitle = "" } = {}) {
  return `
    <header class="db-bar">
      <span class="db-bar-ico">${ICONS.db}</span>
      <span class="db-bar-title">
        <span class="db-bar-name">${esc(store.info.name)}</span>
        <span class="db-bar-path">${esc(store.info.path)}${subtitle ? " · " + esc(subtitle) : ""}</span>
      </span>
      <span class="db-bar-tags">
        <span class="db-tag is-accent">${esc(store.info.engine)}</span>
        <span class="db-tag">${store.tables.length} 张表</span>
        <span class="db-tag">${esc(store.info.size)}</span>
      </span>
      <span class="db-bar-spacer"></span>
      <span class="db-bar-state" data-db-state></span>
      <button class="icon-btn" data-close-db type="button" title="关闭，回到画布" aria-label="关闭">${ICONS.close}</button>
    </header>`;
}

/* 把「未保存 N 处 / 已保存」写到根节点里的 [data-db-state] */
export function bindDbState(store, root) {
  const paint = () => {
    const n = store.dirty();
    root.querySelectorAll("[data-db-state]").forEach((el) => {
      el.classList.toggle("is-saved", n === 0);
      el.innerHTML = n === 0 ? "<b>已保存</b>" : `<b>● 未保存 ${n} 处</b>`;
    });
  };
  store.onChange(paint);
  paint();
  return paint;
}

/* 打开 / 关闭：关闭后露出画布场景，双击 SQLite 卡片重新打开 */
export function bindOpenClose() {
  const win = document.getElementById("dbwin");
  const scene = document.getElementById("canvas-scene");
  const open = () => win.classList.remove("is-closed");
  const close = () => win.classList.add("is-closed");
  win.querySelectorAll("[data-close-db]").forEach((b) => b.addEventListener("click", close));
  scene.querySelectorAll("[data-open-db]").forEach((el) => {
    el.addEventListener("dblclick", open);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") open();
    });
  });
  scene.querySelectorAll("[data-open-db-btn]").forEach((b) => b.addEventListener("click", open));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !win.classList.contains("is-closed")) close();
  });
  return { open, close };
}

/* ---------- 可编辑数据表 ----------
 * buildTable({ store, tableName, selectable, selected, onChange, getFilter, actions, onAction })
 * 返回 { el, refresh(), selectedRows }
 *  - 单击普通单元格进入编辑（Enter/blur 提交，Esc 取消）；BOOLEAN 列点击直接切换 true/false
 *  - selectable 时首列带复选框，选中行索引存在 selectedRows(Set)（原始行号）
 *  - getFilter() 返回关键字时只显示匹配的行（保留原始行号）
 *  - actions: [{ id, title, icon, danger }] 生成行尾操作按钮，点击回调 onAction(id, rowIndex)
 *  - onChange(kind) 在单元格提交 / 切换 / 选择变化后调用（外部刷新状态条、工具栏）
 */
export function buildTable({
  store,
  tableName,
  selectable = false,
  selected = null,
  onChange = null,
  getFilter = null,
  actions = null,
  onAction = null,
} = {}) {
  const el = document.createElement("div");
  el.className = "dt-wrap";
  const table = document.createElement("table");
  table.className = "dt";
  el.append(table);
  const selectedRows = selected || new Set();
  let editing = null;

  function commit(value) {
    if (!editing) return;
    const { r, c } = editing;
    editing = null;
    store.setCell(tableName, r, c, value);
    render();
    onChange?.("edit");
  }

  function render() {
    const t = store.table(tableName);
    if (!t) return;
    const cols = t.columns;
    const filterText = String(getFilter?.() || "").trim().toLowerCase();
    const view = t.rows
      .map((row, r) => ({ row, r }))
      .filter(({ row }) => !filterText || row.some((v) => String(v ?? "").toLowerCase().includes(filterText)));

    let html = "<thead><tr>";
    if (selectable) {
      const all = view.length > 0 && view.every(({ r }) => selectedRows.has(r));
      html += `<th class="col-check"><input type="checkbox" data-all ${all ? "checked" : ""} aria-label="全选"></th>`;
    }
    cols.forEach((c) => {
      const isNum = ["INTEGER", "REAL"].includes(String(c.type).toUpperCase());
      html += `<th class="${isNum ? "num" : ""}"><span class="th-in">${esc(c.name)}<span class="type">${esc(c.type)}</span>${c.pk ? `<span class="pk">PK</span>` : ""}</span></th>`;
    });
    if (actions) html += '<th class="col-actions"></th>';
    html += "</tr></thead><tbody>";

    if (!view.length) {
      const span = cols.length + (selectable ? 1 : 0) + (actions ? 1 : 0);
      const msg = t.rows.length ? "没有匹配的行，换个关键字试试" : "这张表还没有数据，点「添加行」开始录入";
      html += `<tr><td colspan="${span}" style="text-align:center;color:var(--faint);height:80px">${msg}</td></tr>`;
    }

    view.forEach(({ row, r }) => {
      const sel = selectedRows.has(r);
      html += `<tr data-r="${r}" class="${sel ? "is-selected" : ""}">`;
      if (selectable) {
        html += `<td class="col-check"><input type="checkbox" data-row="${r}" ${sel ? "checked" : ""} aria-label="选中第 ${r + 1} 行"></td>`;
      }
      cols.forEach((c, ci) => {
        const v = row[ci];
        const upper = String(c.type).toUpperCase();
        const isNum = upper === "INTEGER" || upper === "REAL";
        if (editing && editing.r === r && editing.c === ci) {
          html += `<td class="cell-edit"><input class="${isNum ? "num" : ""}" data-edit value="${esc(v ?? "")}" spellcheck="false"></td>`;
        } else if (upper === "BOOLEAN") {
          const on = Number(v) === 1;
          html += `<td><span class="cell-bool ${on ? "is-on" : "is-off"}" data-bool="${r}:${ci}" role="button" title="点击切换">${on ? "true" : "false"}</span></td>`;
        } else {
          const cls = isNum ? "num" : ci === 1 && cols.length > 3 ? "cell-title" : "";
          const text = v == null || v === "" ? `<span class="cell-null">NULL</span>` : esc(String(v));
          html += `<td class="${cls}" data-cell="${r}:${ci}">${text}</td>`;
        }
      });
      if (actions) {
        html += `<td class="col-actions">${actions
          .map(
            (a) =>
              `<button type="button" class="row-act${a.danger ? " is-danger" : ""}" data-act="${a.id}" data-r="${r}" title="${esc(a.title || "")}" aria-label="${esc(a.title || a.id)}">${a.icon || esc(a.label || "")}</button>`,
          )
          .join("")}</td>`;
      }
      html += "</tr>";
    });
    html += "</tbody>";
    table.innerHTML = html;

    table.querySelectorAll("td[data-cell]").forEach((td) => {
      td.addEventListener("click", () => {
        const [r, c] = td.dataset.cell.split(":").map(Number);
        editing = { r, c };
        render();
      });
    });
    table.querySelectorAll("[data-bool]").forEach((b) => {
      b.addEventListener("click", () => {
        const [r, c] = b.dataset.bool.split(":").map(Number);
        store.toggleBool(tableName, r, c);
        render();
        onChange?.("edit");
      });
    });
    table.querySelectorAll("[data-act]").forEach((b) => {
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        onAction?.(b.dataset.act, Number(b.dataset.r), b);
      });
    });
    if (selectable) {
      const tNow = store.table(tableName);
      const viewNow = tNow.rows
        .map((row, r) => ({ row, r }))
        .filter(({ row }) => !filterText || row.some((v) => String(v ?? "").toLowerCase().includes(filterText)));
      table.querySelectorAll("[data-row]").forEach((cb) => {
        cb.addEventListener("change", () => {
          const r = Number(cb.dataset.row);
          if (cb.checked) selectedRows.add(r);
          else selectedRows.delete(r);
          render();
          onChange?.("select");
        });
      });
      const all = table.querySelector("[data-all]");
      all?.addEventListener("change", () => {
        for (const { r } of viewNow) {
          if (all.checked) selectedRows.add(r);
          else selectedRows.delete(r);
        }
        render();
        onChange?.("select");
      });
    }
    const input = table.querySelector("input[data-edit]");
    if (input) {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit(input.value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          editing = null;
          render();
        }
      });
      input.addEventListener("blur", () => {
        if (editing) commit(input.value);
      });
      input.focus();
      input.select();
    }
  }

  render();
  return { el, refresh: render, selectedRows };
}
