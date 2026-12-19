//! 数据库文件面板（SQLite `.db`）：把画布上的 db 文件当 SQLite 打开，
//! 供前端「数据库工作台」浏览表数据、看结构/关系、执行只读 SQL、保存整表修改。
//!
//! 只认 SQLite（rusqlite）；路径用 files::file_source_path 校验（拷贝副本在画布
//! files/ 下，引用态只允许它记的原文件），前端不能传任意绝对路径。
//!
//! 读取与保存上限：`inspect` 只拿表清单/结构/行数；行数据按表懒加载
//! （`canvas_db_table_rows`，单次最多 MAX_ROWS 行，支持 offset/limit 分页）。
//! 行数超过 MAX_ROWS 的表标 truncated + readOnly（大表只读分页浏览）；含 BLOB
//! 或超长 TEXT 单元格的表也标只读——BLOB 读出来只是占位文本，超长文本会被截断，
//! 整表写回会把二进制/长文本破坏掉。
//! 保存 = 单表事务内 DELETE + 逐行 INSERT（schema / 索引不动）；失败整笔回滚。

use super::files::file_source_path;
use super::CanvasState;
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;

/// 单表可编辑/整表读取上限（超过只读分页浏览，不整表重写）
const MAX_ROWS: usize = 2000;
/// SQL 控制台单次返回行数上限
const MAX_QUERY_ROWS: usize = 500;
/// 单个 TEXT 单元格最多读出的字节数：超长文本只取开头，避免大字段把内存撑爆
const MAX_CELL_BYTES: usize = 8192;
/// 单个 TEXT 单元格最多展示的字符数
const MAX_CELL_CHARS: usize = 2048;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbColumnInfo {
    name: String,
    /// SQLite 声明的类型（INTEGER / TEXT / REAL / … 可能为空）
    #[serde(rename = "type")]
    col_type: String,
    pk: bool,
    not_null: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbForeignKey {
    /// 引用的目标表
    table: String,
    /// 本表里的列
    from: String,
    /// 目标表里的列（SQLite 里为空时代指目标表主键）
    to: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbTableInfo {
    name: String,
    row_count: usize,
    columns: Vec<DbColumnInfo>,
    truncated: bool,
    /// 行数超限等不适合整表重写的表：只读分页浏览
    read_only: bool,
    fk: Vec<DbForeignKey>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbInfo {
    name: String,
    path: String,
    size: u64,
    tables: Vec<DbTableInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbQueryResult {
    cols: Vec<String>,
    rows: Vec<Vec<Value>>,
    truncated: bool,
}

/// 把 SQL 标识符安全地塞进语句：双引号包裹，内部双引号成对转义
fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn text_to_json(bytes: &[u8], has_long_text: &mut bool) -> Value {
    if bytes.len() <= MAX_CELL_BYTES {
        let s = String::from_utf8_lossy(bytes);
        if s.chars().count() > MAX_CELL_CHARS {
            *has_long_text = true;
            let cut: String = s.chars().take(MAX_CELL_CHARS).collect();
            return Value::String(format!("{cut}…"));
        }
        return Value::String(s.into_owned());
    }
    *has_long_text = true;
    let s = String::from_utf8_lossy(&bytes[..MAX_CELL_BYTES]);
    let cut: String = s.chars().take(MAX_CELL_CHARS).collect();
    Value::String(format!("{cut}…"))
}

fn value_ref_to_json(raw: rusqlite::types::ValueRef<'_>, has_long_text: &mut bool) -> Value {
    use rusqlite::types::ValueRef;
    match raw {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(v) => Value::from(v),
        ValueRef::Real(v) => serde_json::Number::from_f64(v)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        ValueRef::Text(bytes) => text_to_json(bytes, has_long_text),
        ValueRef::Blob(bytes) => Value::String(format!("⟨BLOB {} 字节⟩", bytes.len())),
    }
}

fn json_to_sql(value: &Value) -> SqlValue {
    match value {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(if *b { 1 } else { 0 }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else {
                SqlValue::Real(n.as_f64().unwrap_or(0.0))
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        other => SqlValue::Text(other.to_string()),
    }
}

/// 打开只读连接前先确认文件确实在、且是 SQLite 库（踩到非 SQLite 文件
/// 给一句中文错误，而不是干巴巴的 sqlite 报错）。
fn open_sqlite(path: &PathBuf, readonly: bool) -> Result<Connection, String> {
    if !path.is_file() {
        return Err("数据库文件不在了".to_string());
    }
    let mut head = [0u8; 16];
    {
        use std::io::Read;
        let mut file = fs::File::open(path).map_err(|e| format!("打不开数据库文件：{e}"))?;
        let n = file.read(&mut head).map_err(|e| format!("读不了数据库文件：{e}"))?;
        if n < 16 || &head[..16] != b"SQLite format 3\0" {
            return Err("这个文件不是 SQLite 数据库（首部不是 SQLite format 3）".to_string());
        }
    }
    let flags = if readonly {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    } else {
        OpenFlags::SQLITE_OPEN_READ_WRITE
    };
    Connection::open_with_flags(path, flags).map_err(|e| format!("打开数据库失败：{e}"))
}

fn list_tables(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .map_err(|e| format!("读取表清单失败：{e}"))?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("读取表清单失败：{e}"))?;
    let mut names = Vec::new();
    for name in rows {
        names.push(name.map_err(|e| format!("读取表清单失败：{e}"))?);
    }
    Ok(names)
}

fn table_columns(conn: &Connection, table: &str) -> Result<Vec<DbColumnInfo>, String> {
    let mut stmt = conn
        .prepare("SELECT name, type, \"notnull\", pk FROM pragma_table_info(?1)")
        .map_err(|e| format!("读取字段失败：{e}"))?;
    let rows = stmt
        .query_map(params![table], |row| {
            let name: String = row.get(0)?;
            let col_type: Option<String> = row.get(1)?;
            let not_null: i64 = row.get(2)?;
            let pk: i64 = row.get(3)?;
            Ok(DbColumnInfo {
                name,
                col_type: col_type.unwrap_or_default(),
                pk: pk > 0,
                not_null: not_null != 0,
            })
        })
        .map_err(|e| format!("读取字段失败：{e}"))?;
    let mut cols = Vec::new();
    for c in rows {
        cols.push(c.map_err(|e| format!("读取字段失败：{e}"))?);
    }
    Ok(cols)
}

fn table_foreign_keys(conn: &Connection, table: &str) -> Result<Vec<DbForeignKey>, String> {
    let mut stmt = conn
        .prepare("SELECT \"table\", \"from\", \"to\" FROM pragma_foreign_key_list(?1) ORDER BY id, seq")
        .map_err(|e| format!("读取外键失败：{e}"))?;
    let rows = stmt
        .query_map(params![table], |row| {
            let ref_table: String = row.get(0)?;
            let from: String = row.get(1)?;
            let to: Option<String> = row.get(2)?;
            Ok((ref_table, from, to))
        })
        .map_err(|e| format!("读取外键失败：{e}"))?;
    let mut out = Vec::new();
    for r in rows {
        let (ref_table, from, to) = r.map_err(|e| format!("读取外键失败：{e}"))?;
        /* SQLite 的 to 为空 = 引用目标表主键 */
        let to_col = match to {
            Some(c) if !c.is_empty() => c,
            _ => {
                let target_pk: Option<String> = conn
                    .prepare("SELECT name FROM pragma_table_info(?1) WHERE pk > 0 LIMIT 1")
                    .ok()
                    .and_then(|mut s| s.query_row(params![ref_table.clone()], |r| r.get(0)).ok());
                target_pk.unwrap_or_else(|| "id".to_string())
            }
        };
        out.push(DbForeignKey {
            table: ref_table,
            from,
            to: to_col,
        });
    }
    Ok(out)
}

/// 一页行数据（`canvas_db_table_rows` 的返回）
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbRowsPage {
    rows: Vec<Vec<Value>>,
    offset: usize,
    limit: usize,
    /// 后面还有更多行（本次取到 limit+1 行）
    truncated: bool,
    has_blob: bool,
    has_long_text: bool,
    /// 含 BLOB 或超长文本：这张表只能只读浏览，整表写回会破坏数据
    read_only: bool,
}

fn resolve_db_path(
    state: &CanvasState,
    id: &str,
    rel: &str,
    linked: bool,
) -> Result<PathBuf, String> {
    file_source_path(state, id, rel, linked)
}

/// 打开画布上的 SQLite 文件，只读表清单（列 + 外键 + 行数），不读行数据。
/// 行数据由前端选中某张表时再调 `canvas_db_table_rows` 懒加载 / 分页取。
#[tauri::command]
pub fn canvas_db_inspect(
    id: String,
    rel: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<DbInfo, String> {
    let path = resolve_db_path(&state, &id, &rel, linked)?;
    let conn = open_sqlite(&path, true)?;
    let names = list_tables(&conn)?;
    let mut tables = Vec::with_capacity(names.len());
    for name in names {
        let columns = table_columns(&conn, &name)?;
        let fk = table_foreign_keys(&conn, &name)?;
        let row_count: i64 = conn
            .query_row(
                &format!("SELECT COUNT(*) FROM {}", quote_ident(&name)),
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);
        let truncated = row_count.max(0) as usize > MAX_ROWS;
        tables.push(DbTableInfo {
            name,
            row_count: row_count.max(0) as usize,
            columns,
            truncated,
            read_only: truncated,
            fk,
        });
    }
    let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    let file_name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "database.db".to_string());
    /* rel 是 "files/xxx.db" 这种正斜杠相对路径，直接 join 出来的路径会混着斜杠
       （D:\...\files/xxx.db）。按平台路径组件重新拼一遍，Windows 上就是全反斜杠 */
    let shown: PathBuf = path.components().collect();
    Ok(DbInfo {
        name: file_name,
        path: shown.to_string_lossy().to_string(),
        size,
        tables,
    })
}

/// 读取某张表的一段行：offset/limit 分页，单次最多 MAX_ROWS 行。
/// 可编辑的小表（≤ MAX_ROWS 行）由前端一次取完（limit = MAX_ROWS）；
/// 超过 MAX_ROWS 的大表只读，前端按页（如 200 行）逐页取。
/// 超长 TEXT 单元格只截取开头并标 has_long_text，避免大字段把内存撑爆。
#[tauri::command]
pub fn canvas_db_table_rows(
    id: String,
    rel: String,
    linked: bool,
    table: String,
    offset: usize,
    limit: usize,
    state: tauri::State<'_, CanvasState>,
) -> Result<DbRowsPage, String> {
    let path = resolve_db_path(&state, &id, &rel, linked)?;
    let conn = open_sqlite(&path, true)?;
    let name = table.trim().to_string();
    if !table_exists(&conn, &name)? {
        return Err(format!("没有找到表：{name}"));
    }
    let columns = table_columns(&conn, &name)?;
    let limit = limit.clamp(1, MAX_ROWS);
    let sql = format!(
        "SELECT * FROM {} LIMIT {} OFFSET {}",
        quote_ident(&name),
        limit + 1,
        offset
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("读取数据失败（{name}）：{e}"))?;
    let col_count = stmt.column_count();
    let mut rows = Vec::new();
    let mut truncated = false;
    let mut has_blob = false;
    let mut has_long_text = false;
    let mut cursor = stmt
        .query([])
        .map_err(|e| format!("读取数据失败（{name}）：{e}"))?;
    while let Some(row) = cursor
        .next()
        .map_err(|e| format!("读取数据失败（{name}）：{e}"))?
    {
        if rows.len() >= limit {
            truncated = true;
            break;
        }
        let mut one = Vec::with_capacity(col_count);
        for i in 0..col_count {
            let raw = row
                .get_ref(i)
                .map_err(|e| format!("读取数据失败（{name}）：{e}"))?;
            if matches!(raw, rusqlite::types::ValueRef::Blob(_)) && !columns.is_empty() {
                has_blob = true;
            }
            one.push(value_ref_to_json(raw, &mut has_long_text));
        }
        rows.push(one);
    }
    let read_only = has_blob || has_long_text;
    Ok(DbRowsPage {
        rows,
        offset,
        limit,
        truncated,
        has_blob,
        has_long_text,
        read_only,
    })
}

/// SQL 控制台：只读连接执行一条语句（写语句会被 SQLite 拒绝）
#[tauri::command]
pub fn canvas_db_query(
    id: String,
    rel: String,
    linked: bool,
    sql: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<DbQueryResult, String> {
    let path = resolve_db_path(&state, &id, &rel, linked)?;
    let text = sql.trim().trim_end_matches(';').trim();
    if text.is_empty() {
        return Err("输入 SQL 后再执行".to_string());
    }
    let conn = open_sqlite(&path, true)?;
    let mut stmt = conn
        .prepare(text)
        .map_err(|e| format!("SQL 语法错误：{e}"))?;
    if !stmt.readonly() {
        /* 只读连接本身也会拦，这里提前给更明确的提示 */
        return Err("数据库工作台的 SQL 只做只读查询（SELECT / PRAGMA）；改数据请用「数据」页签里的编辑与保存".to_string());
    }
    let cols: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let col_count = cols.len();
    if col_count == 0 {
        return Err("这条语句没有返回结果列（只读查询请用 SELECT）".to_string());
    }
    let mut rows = Vec::new();
    let mut truncated = false;
    let mut cursor = stmt
        .query([])
        .map_err(|e| format!("执行失败：{e}"))?;
    while let Some(row) = cursor.next().map_err(|e| format!("执行失败：{e}"))? {
        if rows.len() >= MAX_QUERY_ROWS {
            truncated = true;
            break;
        }
        let mut one = Vec::with_capacity(col_count);
        for i in 0..col_count {
            let raw = row.get_ref(i).map_err(|e| format!("读取结果失败：{e}"))?;
            let mut long = false;
            one.push(value_ref_to_json(raw, &mut long));
        }
        rows.push(one);
    }
    Ok(DbQueryResult {
        cols,
        rows,
        truncated,
    })
}

/// 新建表时一列的定义（前端「新建数据表」弹层提交）
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbNewColumn {
    name: String,
    /// 只收白名单里的类型，空串按 TEXT
    #[serde(rename = "type")]
    col_type: String,
    #[serde(default)]
    pk: bool,
    #[serde(default)]
    not_null: bool,
}

/// 字段类型只认常见五种，别把任意 SQL 片段塞进建表语句
fn normalize_col_type(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "" | "TEXT" => Ok("TEXT"),
        "INTEGER" | "INT" => Ok("INTEGER"),
        "REAL" => Ok("REAL"),
        "BLOB" => Ok("BLOB"),
        "NUMERIC" => Ok("NUMERIC"),
        other => Err(format!(
            "不支持的字段类型：{other}（可选 TEXT / INTEGER / REAL / BLOB / NUMERIC）"
        )),
    }
}

/// 表名规则：非空、无控制字符、不以 SQLite 保留的 sqlite_ 开头
fn validate_table_name(raw: &str) -> Result<String, String> {
    let name = raw.trim().to_string();
    if name.is_empty() {
        return Err("表名不能为空".to_string());
    }
    if name.chars().any(|c| c.is_control()) {
        return Err("表名里有不能用的字符".to_string());
    }
    if name.to_ascii_lowercase().starts_with("sqlite_") {
        return Err("sqlite_ 开头的表名是 SQLite 保留的，换一个".to_string());
    }
    Ok(name)
}

fn table_exists(conn: &Connection, name: &str) -> Result<bool, String> {
    conn.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?1 COLLATE NOCASE")
        .and_then(|mut stmt| stmt.exists(params![name]))
        .map_err(|e| format!("读取表清单失败：{e}"))
}

/// 新建一张表：按列定义拼 CREATE TABLE 执行。表名/列名都走 quote_ident，
/// 类型只收白名单；同名表已存在直接报错，不覆盖也不动已有数据。
#[tauri::command]
pub fn canvas_db_create_table(
    id: String,
    rel: String,
    linked: bool,
    table: String,
    columns: Vec<DbNewColumn>,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let path = resolve_db_path(&state, &id, &rel, linked)?;
    let name = validate_table_name(&table)?;
    if columns.is_empty() {
        return Err("至少需要一列".to_string());
    }
    let mut defs: Vec<String> = Vec::new();
    let mut pk_cols: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for col in &columns {
        let cname = col.name.trim().to_string();
        if cname.is_empty() {
            return Err("列名不能为空".to_string());
        }
        if cname.chars().any(|c| c.is_control()) {
            return Err(format!("列名「{cname}」里有不能用的字符"));
        }
        if !seen.insert(cname.to_ascii_lowercase()) {
            return Err(format!("列名重复：{cname}"));
        }
        let ctype = normalize_col_type(&col.col_type)?;
        let mut def = format!("{} {}", quote_ident(&cname), ctype);
        if col.not_null {
            def.push_str(" NOT NULL");
        }
        defs.push(def);
        if col.pk {
            pk_cols.push(quote_ident(&cname));
        }
    }
    if !pk_cols.is_empty() {
        defs.push(format!("PRIMARY KEY ({})", pk_cols.join(", ")));
    }
    let conn = open_sqlite(&path, false)?;
    if table_exists(&conn, &name)? {
        return Err(format!("已经有叫「{name}」的表了"));
    }
    let sql = format!("CREATE TABLE {} (\n  {}\n)", quote_ident(&name), defs.join(",\n  "));
    conn.execute(&sql, [])
        .map_err(|e| format!("建表失败：{e}"))?;
    Ok(())
}

/// 删除表（DROP TABLE）：表结构和里面的数据一起删掉，调用方负责先让用户确认
#[tauri::command]
pub fn canvas_db_drop_table(
    id: String,
    rel: String,
    linked: bool,
    table: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let path = resolve_db_path(&state, &id, &rel, linked)?;
    let conn = open_sqlite(&path, false)?;
    let name = table.trim().to_string();
    if !table_exists(&conn, &name)? {
        return Err(format!("没有找到表：{name}"));
    }
    conn.execute(&format!("DROP TABLE {}", quote_ident(&name)), [])
        .map_err(|e| format!("删除表失败：{e}"))?;
    Ok(())
}

/// 编辑表时前端提交的字段定义。`original` 是改之前的字段名（新加的字段为 None），
/// 用它认出现有字段，从而算出改名 / 增删 / 类型 / 主键 / 非空 的差异。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbEditColumn {
    original: Option<String>,
    name: String,
    #[serde(rename = "type")]
    col_type: String,
    #[serde(default)]
    pk: bool,
    #[serde(default)]
    not_null: bool,
}

struct CurrentCol {
    name: String,
    col_type: String,
    not_null: bool,
    pk: bool,
    dflt: Option<String>,
}

struct DesiredCol {
    original: Option<String>,
    name: String,
    col_type: String,
    pk: bool,
    not_null: bool,
    dflt: Option<String>,
    type_changed: bool,
    pk_changed: bool,
    not_null_changed: bool,
}

fn read_current_cols(conn: &Connection, table: &str) -> Result<Vec<CurrentCol>, String> {
    let mut stmt = conn
        .prepare("SELECT name, type, \"notnull\", pk, dflt_value FROM pragma_table_info(?1)")
        .map_err(|e| format!("读取字段失败：{e}"))?;
    let rows = stmt
        .query_map(params![table], |row| {
            let name: String = row.get(0)?;
            let col_type: Option<String> = row.get(1)?;
            let not_null: i64 = row.get(2)?;
            let pk: i64 = row.get(3)?;
            let dflt: Option<String> = row.get(4)?;
            Ok(CurrentCol {
                name,
                col_type: col_type.unwrap_or_default(),
                not_null: not_null != 0,
                pk: pk > 0,
                dflt,
            })
        })
        .map_err(|e| format!("读取字段失败：{e}"))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("读取字段失败：{e}"))?);
    }
    Ok(out)
}

/// 重建表前检查原表有没有我们用简单列定义表达不了的约束/特性：
/// UNIQUE / CHECK / 外键 / 生成列 / COLLATE / WITHOUT ROWID / STRICT / AUTOINCREMENT。
/// 有的话只允许走原生 ALTER（改名、增删改列名），不许重建，免得悄悄丢约束。
fn extra_table_constraint(conn: &Connection, table: &str) -> Result<Option<String>, String> {
    let sql: String = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name = ?1 COLLATE NOCASE",
            params![table],
            |row| row.get::<_, Option<String>>(0),
        )
        .ok()
        .flatten()
        .unwrap_or_default();
    let upper = sql.to_ascii_uppercase();
    for kw in [
        "UNIQUE",
        "CHECK",
        "FOREIGN",
        "REFERENCES",
        "GENERATED",
        "COLLATE",
        "WITHOUT ROWID",
        "STRICT",
        "AUTOINCREMENT",
        " AS (",
    ] {
        if upper.contains(kw) {
            return Ok(Some(kw.trim().to_string()));
        }
    }
    let mut stmt = conn
        .prepare("SELECT origin FROM pragma_index_list(?1)")
        .map_err(|e| format!("读取索引失败：{e}"))?;
    let origins = stmt
        .query_map(params![table], |row| row.get::<_, String>(0))
        .map_err(|e| format!("读取索引失败：{e}"))?;
    for origin in origins {
        let origin = origin.map_err(|e| format!("读取索引失败：{e}"))?;
        if origin == "u" {
            return Ok(Some("UNIQUE".to_string()));
        }
    }
    Ok(None)
}

fn unique_temp_table(conn: &Connection) -> Result<String, String> {
    for i in 0..1000 {
        let name = format!("__dbw_rebuild_{i}");
        if !table_exists(conn, &name)? {
            return Ok(name);
        }
    }
    Err("找不到可用的临时表名".to_string())
}

/// 编辑表：一次事务里完成改名 / 增删字段 / 改字段名 / 改类型 / 改主键 / 改非空。
/// - 只改名、增删改列名：走原生 ALTER TABLE（索引、触发器、外键引用都自动跟着走）。
/// - 改已有字段的类型 / 主键 / 非空：SQLite 没有原生语句，走「建临时表 → 拷数据 →
///   换名 → 重建索引/触发器」；原表带 UNIQUE/CHECK/外键等约束时拒绝重建，避免丢约束。
/// 任何一步失败整笔回滚，原表不动。
#[tauri::command]
pub fn canvas_db_alter_table(
    id: String,
    rel: String,
    linked: bool,
    old_table: String,
    new_table: String,
    columns: Vec<DbEditColumn>,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let path = resolve_db_path(&state, &id, &rel, linked)?;
    let old_name = old_table.trim().to_string();
    let new_name = validate_table_name(&new_table)?;
    if columns.is_empty() {
        return Err("至少保留一列".to_string());
    }
    let mut conn = open_sqlite(&path, false)?;
    if !table_exists(&conn, &old_name)? {
        return Err(format!("没有找到表：{old_name}"));
    }
    let table_renamed = old_name != new_name;
    if table_renamed && !old_name.eq_ignore_ascii_case(&new_name) && table_exists(&conn, &new_name)? {
        return Err(format!("已经有叫「{new_name}」的表了"));
    }
    let current = read_current_cols(&conn, &old_name)?;
    if current.is_empty() {
        return Err(format!("没有找到表：{old_name}"));
    }

    let mut seen_names = std::collections::HashSet::new();
    let mut seen_originals = std::collections::HashSet::new();
    let mut desired: Vec<DesiredCol> = Vec::with_capacity(columns.len());
    for col in &columns {
        let cname = col.name.trim().to_string();
        if cname.is_empty() {
            return Err("列名不能为空".to_string());
        }
        if cname.chars().any(|c| c.is_control()) {
            return Err(format!("列名「{cname}」里有不能用的字符"));
        }
        if !seen_names.insert(cname.to_ascii_lowercase()) {
            return Err(format!("列名重复：{cname}"));
        }
        let orig = col
            .original
            .as_ref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let cur = match &orig {
            Some(o) => {
                if !seen_originals.insert(o.to_ascii_lowercase()) {
                    return Err(format!("字段重复提交：{o}"));
                }
                let found = current
                    .iter()
                    .find(|cc| cc.name.eq_ignore_ascii_case(o))
                    .ok_or_else(|| format!("表 {old_name} 里没有字段：{o}"))?;
                Some(found)
            }
            None => None,
        };
        if cur.is_none() && col.pk {
            return Err("新加的字段不能设为主键".to_string());
        }
        let cur_type = cur.map(|cc| cc.col_type.trim().to_ascii_uppercase()).unwrap_or_default();
        let want_raw = col.col_type.trim().to_ascii_uppercase();
        let want_type = if cur.is_some() && want_raw == cur_type {
            cur_type.clone()
        } else {
            normalize_col_type(&col.col_type)?.to_string()
        };
        let type_changed = cur.is_some() && want_type != cur_type;
        desired.push(DesiredCol {
            original: cur.map(|cc| cc.name.clone()),
            name: cname,
            col_type: want_type,
            pk: col.pk,
            not_null: col.not_null,
            dflt: cur.and_then(|cc| cc.dflt.clone()),
            type_changed,
            pk_changed: cur.map(|cc| cc.pk != col.pk).unwrap_or(false),
            not_null_changed: cur.map(|cc| cc.not_null != col.not_null).unwrap_or(false),
        });
    }
    let needs_rebuild = desired
        .iter()
        .any(|d| d.type_changed || d.pk_changed || d.not_null_changed);

    if needs_rebuild {
        if let Some(kw) = extra_table_constraint(&conn, &old_name)? {
            return Err(format!(
                "这张表带有 {kw} 约束，不能直接修改已有字段的类型/主键/非空（重建表会丢掉该约束）；可以改字段名、增删字段"
            ));
        }
        /* 新加的字段若设了非空又没有默认值，原表已有数据时拷不进去，提前给清楚的提示 */
        let has_rows: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM {}", quote_ident(&old_name)), [], |r| r.get(0))
            .unwrap_or(0);
        if has_rows > 0 {
            if let Some(bad) = desired
                .iter()
                .find(|d| d.original.is_none() && d.not_null && d.dflt.is_none())
            {
                return Err(format!(
                    "表里已有数据，新增字段「{}」不能设为非空（SQLite 要求有默认值）；取消勾选非空再试",
                    bad.name
                ));
            }
        }
        let tx = conn.transaction().map_err(|e| format!("开启事务失败：{e}"))?;
        /* 改名放在事务里：SQLite 会同步改写索引/触发器 SQL 里的表名，后面重建照抄就行；
           中途任何一步失败整笔回滚，连表名也不会留下改了一半的状态 */
        if table_renamed {
            tx.execute(
                &format!(
                    "ALTER TABLE {} RENAME TO {}",
                    quote_ident(&old_name),
                    quote_ident(&new_name)
                ),
                [],
            )
            .map_err(|e| format!("重命名表失败：{e}"))?;
        }
        let table = new_name.clone();
        let mut aux: Vec<String> = Vec::new();
        {
            let mut stmt = tx
                .prepare(
                    "SELECT sql FROM sqlite_master WHERE tbl_name = ?1 AND type IN ('index','trigger') AND sql IS NOT NULL",
                )
                .map_err(|e| format!("读取索引/触发器失败：{e}"))?;
            let rows = stmt
                .query_map(params![table], |row| row.get::<_, String>(0))
                .map_err(|e| format!("读取索引/触发器失败：{e}"))?;
            for sql in rows {
                aux.push(sql.map_err(|e| format!("读取索引/触发器失败：{e}"))?);
            }
        }
        let tmp = unique_temp_table(&tx)?;
        let mut defs: Vec<String> = Vec::new();
        let mut pk_cols: Vec<String> = Vec::new();
        for d in &desired {
            let mut def = format!("{} {}", quote_ident(&d.name), d.col_type);
            if d.not_null {
                def.push_str(" NOT NULL");
            }
            if let Some(df) = &d.dflt {
                def.push_str(&format!(" DEFAULT {df}"));
            }
            defs.push(def);
            if d.pk {
                pk_cols.push(quote_ident(&d.name));
            }
        }
        if !pk_cols.is_empty() {
            defs.push(format!("PRIMARY KEY ({})", pk_cols.join(", ")));
        }
        tx.execute(
            &format!("CREATE TABLE {} (\n  {}\n)", quote_ident(&tmp), defs.join(",\n  ")),
            [],
        )
        .map_err(|e| format!("重建表失败（建新表）：{e}"))?;
        let existing: Vec<(&DesiredCol, &CurrentCol)> = desired
            .iter()
            .filter_map(|d| {
                let orig = d.original.as_ref()?;
                current
                    .iter()
                    .find(|cc| cc.name.eq_ignore_ascii_case(orig))
                    .map(|cc| (d, cc))
            })
            .collect();
        if !existing.is_empty() {
            let target_cols = existing
                .iter()
                .map(|(d, _)| quote_ident(&d.name))
                .collect::<Vec<_>>()
                .join(", ");
            let src_cols = existing
                .iter()
                .map(|(_, c)| quote_ident(&c.name))
                .collect::<Vec<_>>()
                .join(", ");
            tx.execute(
                &format!(
                    "INSERT INTO {} ({}) SELECT {} FROM {}",
                    quote_ident(&tmp),
                    target_cols,
                    src_cols,
                    quote_ident(&table)
                ),
                [],
            )
            .map_err(|e| format!("拷贝数据失败：{e}"))?;
        } else {
            let count: i64 = tx
                .query_row(&format!("SELECT COUNT(*) FROM {}", quote_ident(&table)), [], |r| r.get(0))
                .unwrap_or(0);
            for _ in 0..count {
                tx.execute(&format!("INSERT INTO {} DEFAULT VALUES", quote_ident(&tmp)), [])
                    .map_err(|e| format!("拷贝数据失败：{e}"))?;
            }
        }
        tx.execute(&format!("DROP TABLE {}", quote_ident(&table)), [])
            .map_err(|e| format!("替换旧表失败：{e}"))?;
        tx.execute(
            &format!(
                "ALTER TABLE {} RENAME TO {}",
                quote_ident(&tmp),
                quote_ident(&table)
            ),
            [],
        )
        .map_err(|e| format!("替换旧表失败：{e}"))?;
        for sql in &aux {
            tx.execute_batch(sql)
                .map_err(|e| format!("重建索引/触发器失败：{e}"))?;
        }
        tx.commit().map_err(|e| format!("提交失败：{e}"))?;
        return Ok(());
    }

    /* 只需改名 / 改列名 / 增删字段：原生 ALTER，失败整笔回滚 */
    let tx = conn.transaction().map_err(|e| format!("开启事务失败：{e}"))?;
    let mut table = old_name.clone();
    if table_renamed {
        tx.execute(
            &format!(
                "ALTER TABLE {} RENAME TO {}",
                quote_ident(&old_name),
                quote_ident(&new_name)
            ),
            [],
        )
        .map_err(|e| format!("重命名表失败：{e}"))?;
        table = new_name.clone();
    }
    for d in &desired {
        if let Some(orig) = &d.original {
            if orig != &d.name {
                tx.execute(
                    &format!(
                        "ALTER TABLE {} RENAME COLUMN {} TO {}",
                        quote_ident(&table),
                        quote_ident(orig),
                        quote_ident(&d.name)
                    ),
                    [],
                )
                .map_err(|e| format!("重命名字段「{orig}」失败：{e}"))?;
            }
        }
    }
    /* 先删后加：删掉旧字段再加同名字段才不会撞名 */
    for cc in &current {
        let kept = desired.iter().any(|d| {
            d.original
                .as_ref()
                .map(|o| o.eq_ignore_ascii_case(&cc.name))
                .unwrap_or(false)
        });
        if !kept {
            tx.execute(
                &format!(
                    "ALTER TABLE {} DROP COLUMN {}",
                    quote_ident(&table),
                    quote_ident(&cc.name)
                ),
                [],
            )
            .map_err(|e| format!("删除字段「{}」失败：{e}", cc.name))?;
        }
    }
    for d in &desired {
        if d.original.is_none() {
            let mut sql = format!(
                "ALTER TABLE {} ADD COLUMN {} {}",
                quote_ident(&table),
                quote_ident(&d.name),
                d.col_type
            );
            if d.not_null {
                sql.push_str(" NOT NULL");
            }
            tx.execute(&sql, [])
                .map_err(|e| format!("新增字段「{}」失败：{e}", d.name))?;
        }
    }
    tx.commit().map_err(|e| format!("提交失败：{e}"))?;
    Ok(())
}

/// 保存一张表的修改：事务内整表替换（DELETE + 逐行 INSERT）。失败回滚，原文件不动。
#[tauri::command]
pub fn canvas_db_save_table(
    id: String,
    rel: String,
    linked: bool,
    table: String,
    columns: Vec<String>,
    rows: Vec<Vec<Value>>,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let path = resolve_db_path(&state, &id, &rel, linked)?;
    if rows.len() > MAX_ROWS {
        return Err(format!("这张表超过 {MAX_ROWS} 行，工作台只读浏览，不整表重写"));
    }
    let mut conn = open_sqlite(&path, false)?;
    let schema_cols = table_columns(&conn, &table)?;
    if schema_cols.is_empty() {
        return Err(format!("没有找到表：{table}"));
    }
    /* 列名必须与真实 schema 对得上（顺序随意，但传进来的每一列都要在表里，
       且不能少列——少列整表重写会把那一列的数据抹掉） */
    let real_names: Vec<String> = schema_cols.iter().map(|c| c.name.clone()).collect();
    if columns.len() != real_names.len() {
        return Err("字段和表结构对不上，请关闭数据库重新打开再试".to_string());
    }
    let mut seen = std::collections::HashSet::new();
    for col in &columns {
        if !real_names.contains(col) {
            return Err(format!("表 {table} 里没有字段：{col}"));
        }
        if !seen.insert(col.clone()) {
            return Err(format!("字段重复：{col}"));
        }
    }
    for (i, row) in rows.iter().enumerate() {
        if row.len() != columns.len() {
            return Err(format!("第 {} 行列数和字段数不一致", i + 1));
        }
    }
    let qtable = quote_ident(&table);
    let qcols: Vec<String> = columns.iter().map(|c| quote_ident(c)).collect();
    let placeholders: Vec<String> = (1..=columns.len()).map(|i| format!("?{i}")).collect();
    let insert_sql = format!(
        "INSERT INTO {qtable} ({}) VALUES ({})",
        qcols.join(", "),
        placeholders.join(", ")
    );

    /* 整表替换（DELETE + INSERT）会在一瞬间把被外键引用的行删掉，触发即时外键
       报错。先开 defer_foreign_keys，把外键检查推迟到提交那一刻：只要最终
       （重插后的）数据满足引用完整性，就没事；真删了还被引用的行，提交时才报
       错，给用户一句清楚的中文提示。 */
    conn.execute_batch("PRAGMA defer_foreign_keys = ON;")
        .map_err(|e| format!("设置外键延迟失败：{e}"))?;

    let tx = conn
        .transaction()
        .map_err(|e| format!("开启事务失败：{e}"))?;
    tx.execute(&format!("DELETE FROM {qtable}"), [])
        .map_err(|e| format!("清空旧数据失败：{e}"))?;
    {
        let mut stmt = tx
            .prepare(&insert_sql)
            .map_err(|e| format!("准备写入语句失败：{e}"))?;
        for (i, row) in rows.iter().enumerate() {
            let values: Vec<SqlValue> = row.iter().map(json_to_sql).collect();
            let refs: Vec<&dyn rusqlite::ToSql> =
                values.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
            stmt.execute(refs.as_slice())
                .map_err(|e| format!("写入第 {} 行失败：{e}", i + 1))?;
        }
    }
    tx.commit().map_err(|e| format!("提交失败：{e}"))?;
    Ok(())
}
