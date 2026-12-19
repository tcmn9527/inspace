/* 数据库面板 demo 公共数据层：示例库 library.db（SQLite 结构模拟）、
   表数据 store（改单元格 / 加行 / 删行 / 保存 / 撤销）、简单 SELECT 解析与 SQL 高亮。 */

export const SAMPLE = {
  name: "library.db",
  path: "~/资料/数据库/library.db",
  engine: "SQLite",
  size: "24 KB",
  tables: [
    {
      name: "books",
      note: "图书目录",
      columns: [
        { name: "id", type: "INTEGER", pk: true, nn: true },
        { name: "title", type: "TEXT", nn: true },
        { name: "author", type: "TEXT" },
        { name: "year", type: "INTEGER" },
        { name: "genre", type: "TEXT" },
        { name: "rating", type: "REAL" },
        { name: "available", type: "BOOLEAN" },
      ],
      rows: [
        [1, "三体", "刘慈欣", 2006, "科幻", 9.3, 1],
        [2, "活着", "余华", 1993, "文学", 9.4, 1],
        [3, "百年孤独", "加西亚·马尔克斯", 1967, "文学", 9.3, 1],
        [4, "围城", "钱钟书", 1947, "文学", 8.9, 1],
        [5, "人类简史", "尤瓦尔·赫拉利", 2011, "历史", 9.1, 1],
        [6, "小王子", "圣埃克苏佩里", 1943, "童话", 9.0, 1],
        [7, "白夜行", "东野圭吾", 1999, "推理", 9.1, 0],
        [8, "解忧杂货店", "东野圭吾", 2012, "推理", 8.5, 1],
        [9, "1984", "乔治·奥威尔", 1949, "科幻", 9.3, 0],
        [10, "沙丘", "弗兰克·赫伯特", 1965, "科幻", 8.6, 1],
      ],
    },
    {
      name: "authors",
      note: "作者",
      columns: [
        { name: "id", type: "INTEGER", pk: true, nn: true },
        { name: "name", type: "TEXT", nn: true },
        { name: "country", type: "TEXT" },
        { name: "born", type: "INTEGER" },
      ],
      rows: [
        [1, "刘慈欣", "中国", 1963],
        [2, "余华", "中国", 1960],
        [3, "加西亚·马尔克斯", "哥伦比亚", 1927],
        [4, "钱钟书", "中国", 1910],
        [5, "尤瓦尔·赫拉利", "以色列", 1976],
        [6, "圣埃克苏佩里", "法国", 1900],
        [7, "东野圭吾", "日本", 1958],
        [8, "乔治·奥威尔", "英国", 1903],
      ],
    },
    {
      name: "loans",
      note: "借阅记录",
      columns: [
        { name: "id", type: "INTEGER", pk: true, nn: true },
        { name: "book_id", type: "INTEGER", nn: true },
        { name: "borrower", type: "TEXT" },
        { name: "due_date", type: "TEXT" },
        { name: "returned", type: "BOOLEAN" },
      ],
      rows: [
        [1, 1, "陈默", "2026-12-28", 0],
        [2, 2, "林晓", "2026-12-21", 0],
        [3, 7, "周航", "2026-12-10", 1],
        [4, 4, "苏晚", "2026-12-30", 0],
        [5, 9, "何川", "2026-12-08", 1],
        [6, 6, "唐予", "2027-01-05", 0],
        [7, 3, "顾北", "2026-12-19", 0],
        [8, 10, "叶青", "2027-01-12", 0],
      ],
    },
  ],
};

/* ---------- 值类型转换：把输入的字符串按列类型转换 ---------- */
function coerce(value, type) {
  const t = String(type || "").toUpperCase();
  if (value == null) return null;
  const s = String(value).trim();
  if (s === "") return null;
  if (t === "INTEGER" || t === "BOOLEAN") {
    if (/^-?\d+$/.test(s)) return Number(s);
    return s;
  }
  if (t === "REAL") {
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    return s;
  }
  return String(value);
}

/* ---------- store：可编辑的数据库副本 ---------- */
export function createStore() {
  const baseline = JSON.stringify(SAMPLE);
  let db = JSON.parse(baseline);
  let saved = JSON.stringify(db);
  const listeners = new Set();
  const emit = (reason) => listeners.forEach((fn) => fn(reason));

  function table(name) {
    return db.tables.find((t) => t.name === name) || null;
  }

  function diffCount() {
    const base = JSON.parse(saved);
    let n = 0;
    for (const t of db.tables) {
      const b = base.tables.find((x) => x.name === t.name);
      if (!b) continue;
      /* 行数不同（加过 / 删过行）只按行数差计 1 行 1 处：删一行后旧索引整体错位，
         逐格比较会把后面每一格都算成「修改」，数字虚高得吓人 */
      if (b.rows.length !== t.rows.length) {
        n += Math.abs(b.rows.length - t.rows.length);
        continue;
      }
      const max = Math.min(b.rows.length, t.rows.length);
      for (let r = 0; r < max; r += 1) {
        for (let c = 0; c < t.columns.length; c += 1) {
          if (String(b.rows[r][c] ?? "") !== String(t.rows[r][c] ?? "")) n += 1;
        }
      }
    }
    return n;
  }

  return {
    info: { name: db.name, path: db.path, engine: db.engine, size: db.size },
    get tables() {
      return db.tables;
    },
    table,
    setCell(tableName, r, c, value) {
      const t = table(tableName);
      if (!t || !t.rows[r]) return;
      t.rows[r][c] = coerce(value, t.columns[c]?.type);
      emit("cell");
    },
    toggleBool(tableName, r, c) {
      const t = table(tableName);
      if (!t || !t.rows[r]) return;
      t.rows[r][c] = Number(t.rows[r][c]) ? 0 : 1;
      emit("cell");
    },
    addRow(tableName) {
      const t = table(tableName);
      if (!t) return null;
      const row = t.columns.map(() => null);
      const pkIndex = t.columns.findIndex((c) => c.pk);
      if (pkIndex >= 0) {
        const next = t.rows.reduce((m, x) => Math.max(m, Number(x[pkIndex]) || 0), 0) + 1;
        row[pkIndex] = next;
      }
      t.rows.push(row);
      emit("add");
      return t.rows.length - 1;
    },
    deleteRows(tableName, indexes) {
      const t = table(tableName);
      if (!t) return;
      const drop = new Set(indexes);
      t.rows = t.rows.filter((_, i) => !drop.has(i));
      emit("delete");
    },
    dirty: diffCount,
    save() {
      saved = JSON.stringify(db);
      emit("saved");
      return diffCount();
    },
    revert() {
      db = JSON.parse(saved);
      emit("revert");
    },
    resetAll() {
      db = JSON.parse(baseline);
      saved = JSON.stringify(db);
      emit("reset");
    },
    sql(query) {
      return runQuery(db.tables, query);
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/* ---------- 简单 SELECT 解析（演示用，不执行真实 SQL） ---------- */
export function runQuery(tables, raw) {
  const sql = String(raw || "").trim().replace(/;+\s*$/, "");
  if (!sql) return { ok: false, message: "输入 SQL 后再执行" };
  const flat = sql.replace(/\s+/g, " ");
  const m =
    /^SELECT\s+(.+?)\s+FROM\s+([A-Za-z_]\w*)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+([A-Za-z_]\w*)(?:\s+(ASC|DESC))?)?(?:\s+LIMIT\s+(\d+))?$/i.exec(
      flat,
    );
  if (!m) {
    if (/^(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE)/i.test(flat)) {
      return {
        ok: false,
        message: "演示环境：SQL 仅演示 SELECT 查询；改数据请用表格里的单元格编辑",
      };
    }
    return {
      ok: false,
      message: "演示环境只解析简单 SELECT：SELECT 列 FROM 表 [WHERE 条件] [ORDER BY 列] [LIMIT n]",
    };
  }
  const t = tables.find((x) => x.name.toLowerCase() === m[2].toLowerCase());
  if (!t) return { ok: false, message: `没有找到表：${m[2]}` };
  const colNames = t.columns.map((c) => c.name);

  let cols;
  if (m[1].trim() === "*") {
    cols = colNames;
  } else {
    cols = m[1]
      .split(",")
      .map((s) => s.trim().replace(/^[A-Za-z_]\w*\./, "").toLowerCase());
    for (const c of cols) {
      if (!colNames.includes(c)) return { ok: false, message: `列不存在：${c}` };
    }
  }

  let rows = t.rows.map((r) => r.slice());

  if (m[3]) {
    const parts = m[3].trim().split(/\s+AND\s+/i);
    for (const part of parts) {
      const w = /^([A-Za-z_]\w*)\s*(=|!=|<>|>=|<=|>|<|LIKE)\s*(.+)$/i.exec(part.trim());
      if (!w) {
        return {
          ok: false,
          message: `WHERE 条件看不懂：${part}（支持 = != > < >= <= LIKE，可用 AND 连接）`,
        };
      }
      const ci = colNames.indexOf(w[1].toLowerCase());
      if (ci < 0) return { ok: false, message: `列不存在：${w[1]}` };
      const op = w[2].toUpperCase();
      let val = w[3].trim();
      if (/^'.*'$/.test(val)) val = val.slice(1, -1);
      else if (/^-?\d+(\.\d+)?$/.test(val)) val = Number(val);
      rows = rows.filter((row) => {
        const cv = row[ci];
        if (op === "LIKE") {
          const re = new RegExp(
            "^" +
              String(val)
                .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
                .replace(/%/g, ".*")
                .replace(/_/g, ".") +
              "$",
            "i",
          );
          return re.test(String(cv ?? ""));
        }
        const bothNum = typeof cv === "number" && typeof val === "number";
        const a = bothNum ? cv : String(cv ?? "");
        const b = bothNum ? val : String(val);
        if (op === "=") return a === b;
        if (op === "!=" || op === "<>") return a !== b;
        if (op === ">") return a > b;
        if (op === "<") return a < b;
        if (op === ">=") return a >= b;
        if (op === "<=") return a <= b;
        return true;
      });
    }
  }

  if (m[4]) {
    const oi = colNames.indexOf(m[4].toLowerCase());
    if (oi < 0) return { ok: false, message: `排序的列不存在：${m[4]}` };
    const dir = (m[5] || "ASC").toUpperCase() === "DESC" ? -1 : 1;
    rows.sort((a, b) => {
      const x = a[oi];
      const y = b[oi];
      if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
      return String(x ?? "").localeCompare(String(y ?? ""), "zh-Hans-CN") * dir;
    });
  }
  if (m[6]) rows = rows.slice(0, Number(m[6]));

  const idx = cols.map((c) => colNames.indexOf(c));
  return {
    ok: true,
    cols,
    rows: rows.map((r) => idx.map((i) => r[i])),
    message: `返回 ${rows.length} 行 · ${(0.2 + rows.length * 0.04).toFixed(1)} ms（演示）`,
  };
}

/* ---------- SQL 语法高亮（返回可塞进 <pre> 的 HTML） ---------- */
const KEYWORDS = new Set(
  [
    "SELECT", "FROM", "WHERE", "ORDER", "BY", "GROUP", "HAVING", "LIMIT", "OFFSET", "JOIN", "LEFT", "RIGHT",
    "INNER", "OUTER", "ON", "AS", "AND", "OR", "NOT", "NULL", "IS", "IN", "LIKE", "BETWEEN", "ASC", "DESC",
    "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "DROP", "ALTER", "PRIMARY",
    "KEY", "DEFAULT", "DISTINCT", "COUNT", "SUM", "AVG", "MIN", "MAX", "EXISTS", "CASE", "WHEN", "THEN", "ELSE", "END",
  ],
);

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

export function highlightSql(sql) {
  const text = String(sql || "");
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== "'") j += 1;
      out += `<span class="sq-s">${esc(text.slice(i, j + 1))}</span>`;
      i = j + 1;
      continue;
    }
    if (ch === "-" && text[i + 1] === "-") {
      const j = text.indexOf("\n", i);
      const end = j < 0 ? text.length : j;
      out += `<span class="sq-c">${esc(text.slice(i, end))}</span>`;
      i = end;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < text.length && /[0-9.]/.test(text[j])) j += 1;
      out += `<span class="sq-n">${esc(text.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j += 1;
      const w = text.slice(i, j);
      out += KEYWORDS.has(w.toUpperCase())
        ? `<span class="sq-k">${esc(w)}</span>`
        : `<span class="sq-i">${esc(w)}</span>`;
      i = j;
      continue;
    }
    out += esc(ch);
    i += 1;
  }
  return out;
}

export function formatValue(v, type) {
  if (v == null) return "";
  if (String(type).toUpperCase() === "BOOLEAN") return Number(v) ? "true" : "false";
  return String(v);
}
