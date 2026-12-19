//! 公众号文章「我的元素」：自定义元素存成数据根下的本地文件，不塞 localStorage / IndexedDB。
//!
//!   wx-elements/
//!     index.json           元素清单（id / name / type / safe / note / sig / createdAt）
//!     <id>/block.html      块 HTML；内联图片改写成 wxelimg://<id>/<文件名> 占位
//!     <id>/<n>.<ext>       从 data URL 解码出来的图片文件
//!
//! 前端拿到 / 传出的 html 仍是内联 base64（和文章正文一致，插入 / 复制不用再转），
//! 落盘时才拆成文件、读取时再拼回去。这样清单和 HTML 很小，图片在资源管理器里可见、
//! 可备份，也不会受 localStorage 5MB 限制。

use crate::store::{DataRoot, WX_ELEMENTS_DIR};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// 多个窗口 / MCP 同时写清单时串行一下
static LOCK: Mutex<()> = Mutex::new(());
const INDEX_FILE: &str = "index.json";
const BLOCK_FILE: &str = "block.html";
const PLACEHOLDER_PREFIX: &str = "wxelimg://";
/// 单个元素 html 上限（字符数），只挡明显异常的误存（如把整篇正文存成元素）；
/// 拼图式卡片（多张大图 + 装饰图）也可能上千万字符，留足空间
const MAX_HTML_CHARS: usize = 80_000_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WxElementMeta {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub safe: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub sig: String,
    /// 用户自定义分类（空 = 未分类）
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WxElement {
    #[serde(flatten)]
    pub meta: WxElementMeta,
    pub html: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WxElementInput {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub safe: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub sig: String,
    #[serde(default)]
    pub category: String,
    pub html: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct IndexFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    items: Vec<WxElementMeta>,
}

fn root_dir(data_root: &DataRoot) -> PathBuf {
    data_root.dir(WX_ELEMENTS_DIR)
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn read_index(dir: &Path) -> IndexFile {
    let path = dir.join(INDEX_FILE);
    let Ok(text) = fs::read_to_string(&path) else {
        return IndexFile::default();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn write_index(dir: &Path, index: &IndexFile) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("创建元素目录失败：{e}"))?;
    let text = serde_json::to_string_pretty(index).map_err(|e| format!("写元素清单失败：{e}"))?;
    let tmp = dir.join("index.json.tmp");
    let target = dir.join(INDEX_FILE);
    fs::write(&tmp, text).map_err(|e| format!("写元素清单失败：{e}"))?;
    if fs::rename(&tmp, &target).is_err() {
        let _ = fs::remove_file(&target);
        fs::rename(&tmp, &target).map_err(|e| format!("写元素清单失败：{e}"))?;
    }
    Ok(())
}

/// 元素 id 会拼进目录名：只收 ASCII 字母数字、-、_，防止路径穿越
fn clean_id(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Ok(String::new());
    }
    if s.len() > 64 || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("元素 id 不合法".to_string());
    }
    Ok(s.to_string())
}

fn new_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("ce{:x}", nanos)
}

fn mime_ext(subtype: &str) -> Option<&'static str> {
    match subtype.trim().to_ascii_lowercase().as_str() {
        "png" => Some("png"),
        "jpeg" | "jpg" => Some("jpg"),
        "gif" => Some("gif"),
        "webp" => Some("webp"),
        "svg+xml" => Some("svg"),
        "bmp" => Some("bmp"),
        "x-icon" | "vnd.microsoft.icon" => Some("ico"),
        "avif" => Some("avif"),
        _ => None,
    }
}

fn ext_mime(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => "image/png",
    }
}

/// 把 html 里的 data:image/...;base64,... 拆成文件，原地换成 wxelimg://<id>/<文件名> 占位
fn split_data_urls(html: &str, id: &str, dir: &Path) -> Result<String, String> {
    let mut out = String::with_capacity(html.len());
    let mut files: Vec<String> = Vec::new();
    let mut seen: HashMap<String, String> = HashMap::new();
    let mut i = 0usize;
    let marker = "data:image/";
    while let Some(rel) = html[i..].find(marker) {
        let start = i + rel;
        let after = start + marker.len();
        out.push_str(&html[i..start]);
        let tail = &html[after..];
        let Some(semi_rel) = tail.find(';') else {
            out.push_str(marker);
            i = after;
            continue;
        };
        if semi_rel > 40 || !tail[semi_rel..].starts_with(";base64,") {
            out.push_str(marker);
            i = after;
            continue;
        }
        let subtype = &tail[..semi_rel];
        let payload_start = after + semi_rel + ";base64,".len();
        let mut payload_end = payload_start;
        for (off, ch) in html[payload_start..].char_indices() {
            let ok = ch.is_ascii_alphanumeric() || ch == '+' || ch == '/' || ch == '=';
            if !ok {
                break;
            }
            payload_end = payload_start + off + ch.len_utf8();
        }
        let payload = &html[payload_start..payload_end];
        let ext = mime_ext(subtype).filter(|_| payload.len() >= 4);
        let Some(ext) = ext else {
            out.push_str(&html[start..payload_end]);
            i = payload_end;
            continue;
        };
        let name = if let Some(existing) = seen.get(payload) {
            existing.clone()
        } else {
            match base64::engine::general_purpose::STANDARD.decode(payload) {
                Ok(bytes) if !bytes.is_empty() => {
                    let n = format!("{}.{}", files.len(), ext);
                    fs::write(dir.join(&n), &bytes)
                        .map_err(|e| format!("保存元素图片失败：{e}"))?;
                    seen.insert(payload.to_string(), n.clone());
                    files.push(n.clone());
                    n
                }
                _ => {
                    out.push_str(&html[start..payload_end]);
                    i = payload_end;
                    continue;
                }
            }
        };
        out.push_str(PLACEHOLDER_PREFIX);
        out.push_str(id);
        out.push('/');
        out.push_str(&name);
        i = payload_end;
    }
    out.push_str(&html[i..]);
    Ok(out)
}

/// 读取时把 wxelimg://<id>/<文件名> 占位还原成 data URL
fn expand_placeholders(html: &str, id: &str, dir: &Path) -> String {
    let prefix = format!("{PLACEHOLDER_PREFIX}{id}/");
    if !html.contains(&prefix) {
        return html.to_string();
    }
    let mut out = String::with_capacity(html.len());
    let mut i = 0usize;
    while let Some(rel) = html[i..].find(&prefix) {
        let start = i + rel;
        out.push_str(&html[i..start]);
        let after = start + prefix.len();
        let tail = &html[after..];
        let mut end = after;
        for (off, ch) in tail.char_indices() {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' {
                end = after + off + ch.len_utf8();
            } else {
                break;
            }
        }
        let name = &html[after..end];
        if name.is_empty() || name.contains("..") {
            out.push_str(&html[start..end]);
            i = end;
            continue;
        }
        match fs::read(dir.join(name)) {
            Ok(bytes) if !bytes.is_empty() => {
                let ext = Path::new(name)
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("png");
                let mime = ext_mime(ext);
                let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                out.push_str(&format!("data:{mime};base64,{b64}"));
            }
            _ => out.push_str(&html[start..end]),
        }
        i = end;
    }
    out.push_str(&html[i..]);
    out
}

/// 列出「我的元素」：读 index.json，逐项把图片占位还原成 data URL 返回
#[tauri::command]
pub fn wx_elements_list(data_root: tauri::State<'_, DataRoot>) -> Result<Vec<WxElement>, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = root_dir(&data_root);
    let index = read_index(&dir);
    let mut out = Vec::with_capacity(index.items.len());
    for meta in index.items {
        let item_dir = dir.join(&meta.id);
        let html = fs::read_to_string(item_dir.join(BLOCK_FILE)).unwrap_or_default();
        if html.is_empty() {
            continue;
        }
        out.push(WxElement {
            html: expand_placeholders(&html, &meta.id, &item_dir),
            meta,
        });
    }
    Ok(out)
}

/// 保存（新增或覆盖）一个自定义元素：html 里的图片拆成文件，清单写 index.json
#[tauri::command]
pub fn wx_elements_save(
    data_root: tauri::State<'_, DataRoot>,
    item: WxElementInput,
) -> Result<WxElement, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let html = String::from(item.html);
    if html.trim().is_empty() {
        return Err("元素内容为空".to_string());
    }
    if html.chars().count() > MAX_HTML_CHARS {
        return Err("这个元素太大，存不了".to_string());
    }
    let dir = root_dir(&data_root);
    fs::create_dir_all(&dir).map_err(|e| format!("创建元素目录失败：{e}"))?;
    let mut id = clean_id(&item.id)?;
    if id.is_empty() {
        id = new_id();
    }
    let item_dir = dir.join(&id);
    if item_dir.exists() {
        fs::remove_dir_all(&item_dir).map_err(|e| format!("清理旧元素文件失败：{e}"))?;
    }
    fs::create_dir_all(&item_dir).map_err(|e| format!("创建元素目录失败：{e}"))?;
    let stored_html = split_data_urls(&html, &id, &item_dir)?;
    fs::write(item_dir.join(BLOCK_FILE), stored_html)
        .map_err(|e| format!("保存元素失败：{e}"))?;

    let mut index = read_index(&dir);
    let old_created = index
        .items
        .iter()
        .find(|m| m.id == id)
        .map(|m| m.created_at)
        .unwrap_or(0);
    let name = item.name.trim().chars().take(40).collect::<String>();
    let meta = WxElementMeta {
        id: id.clone(),
        name: if name.is_empty() { "我的元素".to_string() } else { name },
        kind: if item.kind.trim().is_empty() { "card".to_string() } else { item.kind.trim().to_string() },
        safe: if item.safe == "ok" { "ok".to_string() } else { "warn".to_string() },
        note: item.note,
        sig: item.sig,
        category: item.category.trim().chars().take(20).collect::<String>(),
        created_at: if old_created > 0 { old_created } else { now_millis() },
    };
    if let Some(slot) = index.items.iter_mut().find(|m| m.id == id) {
        *slot = meta.clone();
    } else {
        index.items.push(meta.clone());
    }
    index.version = 1;
    write_index(&dir, &index)?;
    Ok(WxElement { meta, html })
}

/// 只改元素的名称 / 分类：不重写 html 和图片文件
#[tauri::command]
pub fn wx_elements_update(
    data_root: tauri::State<'_, DataRoot>,
    id: String,
    name: String,
    category: String,
) -> Result<WxElementMeta, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let id = clean_id(&id)?;
    if id.is_empty() {
        return Err("元素 id 不能为空".to_string());
    }
    let dir = root_dir(&data_root);
    let mut index = read_index(&dir);
    let Some(meta) = index.items.iter_mut().find(|m| m.id == id) else {
        return Err("元素不存在".to_string());
    };
    let trimmed = name.trim().chars().take(40).collect::<String>();
    if !trimmed.is_empty() {
        meta.name = trimmed;
    }
    meta.category = category.trim().chars().take(20).collect::<String>();
    let out = meta.clone();
    index.version = 1;
    write_index(&dir, &index)?;
    Ok(out)
}

/// 删除一个自定义元素：删目录 + 从清单移除
#[tauri::command]
pub fn wx_elements_delete(data_root: tauri::State<'_, DataRoot>, id: String) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let id = clean_id(&id)?;
    if id.is_empty() {
        return Err("元素 id 不能为空".to_string());
    }
    let dir = root_dir(&data_root);
    let item_dir = dir.join(&id);
    if item_dir.exists() {
        let _ = fs::remove_dir_all(&item_dir);
    }
    let mut index = read_index(&dir);
    let before = index.items.len();
    index.items.retain(|m| m.id != id);
    if index.items.len() != before {
        write_index(&dir, &index)?;
    }
    Ok(())
}
