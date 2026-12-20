//! 公众号文章「我的模板」：整篇正文快照存成数据根下的本地文件，不塞 localStorage
//! （图片多的时候 base64 会把 localStorage 的 ~5MB 配额撑爆，写失败还会被静默吞掉）。
//!
//!   wx-templates/
//!     index.json            模板清单（id / name / title / extendLink / blocks / createdAt）
//!     <id>/template.json    正文快照 {version,name,title,extendLink,blocks:[...]}，
//!                           内联图片改写成 wxtpl://<id>/<文件名> 占位
//!     <id>/<n>.<ext>        从 data URL 解码出来的图片文件
//!
//! 前端拿到 / 传出的 blocks 仍是内联 base64（和文章正文一致，套用后可直接渲染），
//! 保存时拆成文件、读取时再拼回去；换数据文件夹时 wx-templates/ 跟着搬。

use crate::store::{DataRoot, WX_TEMPLATES_DIR};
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
const TEMPLATE_FILE: &str = "template.json";
const PLACEHOLDER_PREFIX: &str = "wxtpl://";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WxTemplateMeta {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub extend_link: String,
    /// 正文块数（不是数组，列表轻量用）
    #[serde(default)]
    pub blocks: usize,
    #[serde(default)]
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WxTemplate {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub extend_link: String,
    #[serde(default)]
    pub blocks: Vec<serde_json::Value>,
    #[serde(default)]
    pub created_at: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WxTemplateInput {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub extend_link: String,
    #[serde(default)]
    pub blocks: Vec<serde_json::Value>,
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct IndexFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    items: Vec<WxTemplateMeta>,
}

fn root_dir(data_root: &DataRoot) -> PathBuf {
    data_root.dir(WX_TEMPLATES_DIR)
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
    fs::create_dir_all(dir).map_err(|e| format!("创建模板目录失败：{e}"))?;
    let text = serde_json::to_string_pretty(index).map_err(|e| format!("写模板清单失败：{e}"))?;
    let tmp = dir.join("index.json.tmp");
    let target = dir.join(INDEX_FILE);
    fs::write(&tmp, text).map_err(|e| format!("写模板清单失败：{e}"))?;
    if fs::rename(&tmp, &target).is_err() {
        let _ = fs::remove_file(&target);
        fs::rename(&tmp, &target).map_err(|e| format!("写模板清单失败：{e}"))?;
    }
    Ok(())
}

/// 模板 id 会拼进目录名：只收 ASCII 字母数字、-、_，防止路径穿越
fn clean_id(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Ok(String::new());
    }
    if s.len() > 64 || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("模板 id 不合法".to_string());
    }
    Ok(s.to_string())
}

fn new_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("wtpl{:x}", nanos)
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

/// 把 JSON 文本里嵌的 data:image/...;base64,... 拆成文件，原地换成 wxtpl://<id>/<文件名> 占位
fn split_data_urls(text: &str, id: &str, dir: &Path) -> Result<String, String> {
    let mut out = String::with_capacity(text.len());
    let mut files: Vec<String> = Vec::new();
    let mut seen: HashMap<String, String> = HashMap::new();
    let mut i = 0usize;
    let marker = "data:image/";
    while let Some(rel) = text[i..].find(marker) {
        let start = i + rel;
        let after = start + marker.len();
        out.push_str(&text[i..start]);
        let tail = &text[after..];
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
        for (off, ch) in text[payload_start..].char_indices() {
            let ok = ch.is_ascii_alphanumeric() || ch == '+' || ch == '/' || ch == '=';
            if !ok {
                break;
            }
            payload_end = payload_start + off + ch.len_utf8();
        }
        let payload = &text[payload_start..payload_end];
        let ext = mime_ext(subtype).filter(|_| payload.len() >= 4);
        let Some(ext) = ext else {
            out.push_str(&text[start..payload_end]);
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
                        .map_err(|e| format!("保存模板图片失败：{e}"))?;
                    seen.insert(payload.to_string(), n.clone());
                    files.push(n.clone());
                    n
                }
                _ => {
                    out.push_str(&text[start..payload_end]);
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
    out.push_str(&text[i..]);
    Ok(out)
}

/// 读取时把 wxtpl://<id>/<文件名> 占位还原成 data URL
fn expand_placeholders(text: &str, id: &str, dir: &Path) -> String {
    let prefix = format!("{PLACEHOLDER_PREFIX}{id}/");
    if !text.contains(&prefix) {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut i = 0usize;
    while let Some(rel) = text[i..].find(&prefix) {
        let start = i + rel;
        out.push_str(&text[i..start]);
        let after = start + prefix.len();
        let tail = &text[after..];
        let mut end = after;
        for (off, ch) in tail.char_indices() {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' {
                end = after + off + ch.len_utf8();
            } else {
                break;
            }
        }
        let name = &text[after..end];
        if name.is_empty() || name.contains("..") {
            out.push_str(&text[start..end]);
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
            _ => out.push_str(&text[start..end]),
        }
        i = end;
    }
    out.push_str(&text[i..]);
    out
}

/// 列出模板（最新在前）：只读 index.json 并过滤掉正文文件已丢失的项
#[tauri::command]
pub fn wx_template_list(data_root: tauri::State<'_, DataRoot>) -> Result<Vec<WxTemplateMeta>, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = root_dir(&data_root);
    let index = read_index(&dir);
    let mut out = Vec::with_capacity(index.items.len());
    for meta in index.items {
        if !dir.join(&meta.id).join(TEMPLATE_FILE).is_file() {
            continue;
        }
        out.push(meta);
    }
    Ok(out)
}

/// 读取一个模板的完整正文快照（图片占位还原成 data URL）
#[tauri::command]
pub fn wx_template_read(data_root: tauri::State<'_, DataRoot>, id: String) -> Result<WxTemplate, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let id = clean_id(&id)?;
    if id.is_empty() {
        return Err("模板 id 不能为空".to_string());
    }
    let dir = root_dir(&data_root).join(&id);
    let text = fs::read_to_string(dir.join(TEMPLATE_FILE))
        .map_err(|_| "模板不存在或文件已丢失".to_string())?;
    let expanded = expand_placeholders(&text, &id, &dir);
    let mut tpl: WxTemplate =
        serde_json::from_str(&expanded).map_err(|e| format!("模板文件损坏：{e}"))?;
    tpl.id = id;
    Ok(tpl)
}

/// 保存（新增）一个模板：正文快照写 <id>/template.json，内联图片拆成同目录图片文件
#[tauri::command]
pub fn wx_template_save(
    data_root: tauri::State<'_, DataRoot>,
    item: WxTemplateInput,
) -> Result<WxTemplateMeta, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = root_dir(&data_root);
    fs::create_dir_all(&dir).map_err(|e| format!("创建模板目录失败：{e}"))?;
    let id = new_id();
    let item_dir = dir.join(&id);
    if item_dir.exists() {
        fs::remove_dir_all(&item_dir).map_err(|e| format!("清理旧模板文件失败：{e}"))?;
    }
    fs::create_dir_all(&item_dir).map_err(|e| format!("创建模板目录失败：{e}"))?;
    let name = if item.name.trim().is_empty() {
        "未命名模板".to_string()
    } else {
        item.name.trim().chars().take(80).collect::<String>()
    };
    let created_at = now_millis();
    let block_count = item.blocks.len();
    let tpl = WxTemplate {
        id: id.clone(),
        name: name.clone(),
        title: item.title,
        extend_link: item.extend_link,
        blocks: item.blocks,
        created_at,
    };
    let json = serde_json::to_string(&tpl).map_err(|e| format!("序列化模板失败：{e}"))?;
    let stored = split_data_urls(&json, &id, &item_dir)?;
    fs::write(item_dir.join(TEMPLATE_FILE), stored).map_err(|e| format!("保存模板失败：{e}"))?;
    let meta = WxTemplateMeta {
        id: id.clone(),
        name,
        title: tpl.title,
        extend_link: tpl.extend_link,
        blocks: block_count,
        created_at,
    };
    let mut index = read_index(&dir);
    index.items.retain(|m| m.id != id);
    index.items.insert(0, meta.clone()); /* 最新保存的在最前，和原来列表顺序一致 */
    index.version = 1;
    write_index(&dir, &index)?;
    Ok(meta)
}

/// 删除一个模板：删目录 + 从清单移除
#[tauri::command]
pub fn wx_template_delete(data_root: tauri::State<'_, DataRoot>, id: String) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let id = clean_id(&id)?;
    if id.is_empty() {
        return Err("模板 id 不能为空".to_string());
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
