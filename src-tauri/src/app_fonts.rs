//! 用户自定义字体：把选中的字体文件存进数据目录下的 fonts/，
//! 后端授权文件并返回绝对路径，前端用 convertFileSrc 注册 @font-face。字体跟数据目录走（换目录一起搬），
//! 不塞 localStorage（几 MB 的字体存不下，也不该存）。
//!
//! 家族名用固定前缀 + 文件名 stem，前端据此注册 @font-face：
//!   @font-face { font-family: "InspaceFont_<id>"; src: url(<url>); }
//! 应用时正文栈和标题栈都换成这个家族名。

use crate::store::{DataRoot, FONT_DIR};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const FONT_EXTS: &[&str] = &["ttf", "otf", "woff", "woff2"];
const MAX_FONT_BYTES: u64 = 60 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontRecord {
    /// 稳定 id：文件名 stem（前端 @font-face 的家族名 = InspaceFont_<id>）
    pub id: String,
    /// 展示名：原始文件名（去扩展名）
    pub name: String,
    /// 相对路径 fonts/<文件名>（清单里存这个，换机器/换窗口都靠它重算）
    pub rel: String,
    /// 扩展名（小写作 format 提示）
    pub ext: String,
    /// 已授权的绝对路径，前端用 convertFileSrc 转成 asset:// 塞进 @font-face
    pub path: String,
}

fn fonts_dir(root: &DataRoot) -> PathBuf {
    root.dir(FONT_DIR)
}

fn safe_ext(path: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if FONT_EXTS.contains(&ext.as_str()) {
        Ok(ext)
    } else {
        Err("只支持 ttf / otf / woff / woff2 字体文件".to_string())
    }
}

/// 把磁盘上的字体路径转成前端可用的 asset URL：授权 + convertFileSrc。
fn to_record(app: &AppHandle, root: &DataRoot, rel: &str, name: &str, ext: &str) -> Result<FontRecord, String> {
    let path = root.dir(FONT_DIR).join(rel);
    if !path.is_file() {
        return Err("字体文件不在了".to_string());
    }
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| format!("字体授权失败：{e}"))?;
    let id = Path::new(rel)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(rel)
        .to_string();
    Ok(FontRecord {
        id,
        name: name.to_string(),
        rel: rel.to_string(),
        ext: ext.to_string(),
        path: path.to_string_lossy().to_string(),
    })
}

/// 列出已导入字体。清单存 fonts/manifest.json；老版本没有清单时扫目录兜底。
#[tauri::command]
pub fn app_fonts_list(app: AppHandle, data_root: tauri::State<'_, DataRoot>) -> Result<Vec<FontRecord>, String> {
    let dir = fonts_dir(&data_root);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    #[derive(Deserialize)]
    struct Entry {
        rel: String,
        name: String,
        ext: String,
    }
    let manifest = dir.join("manifest.json");
    let entries: Vec<Entry> = if manifest.is_file() {
        let text = fs::read_to_string(&manifest).map_err(|e| format!("读字体清单失败：{e}"))?;
        serde_json::from_str(&text).unwrap_or_default()
    } else {
        // 兜底：目录里有什么就算什么（展示名 = 文件名）
        fs::read_dir(&dir)
            .map_err(|e| format!("读字体目录失败：{e}"))?
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().to_string();
                let ext = Path::new(&name).extension()?.to_str()?.to_ascii_lowercase();
                if FONT_EXTS.contains(&ext.as_str()) {
                    Some(Entry {
                        rel: name.clone(),
                        name: Path::new(&name).file_stem()?.to_str()?.to_string(),
                        ext,
                    })
                } else {
                    None
                }
            })
            .collect()
    };

    let mut out = Vec::new();
    for entry in entries {
        match to_record(&app, &data_root, &entry.rel, &entry.name, &entry.ext) {
            Ok(r) => out.push(r),
            Err(_) => continue, // 单个字体文件丢了就跳过，不影响其它
        }
    }
    Ok(out)
}

/// 弹系统对话框选字体文件（跑在线程池，别阻塞主线程）。
#[tauri::command]
pub async fn app_fonts_pick(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let picked = window
        .app_handle()
        .dialog()
        .file()
        .set_title("选择字体文件")
        .set_parent(&window)
        .add_filter("字体文件", FONT_EXTS)
        .blocking_pick_file();
    Ok(picked.map(|p| p.into_path().map(|x| x.to_string_lossy().to_string()).unwrap_or_default()).filter(|s| !s.is_empty()))
}

fn write_manifest(dir: &Path, entries: &[(String, String, String)]) -> Result<(), String> {
    #[derive(Serialize)]
    struct Entry<'a> {
        rel: &'a str,
        name: &'a str,
        ext: &'a str,
    }
    let list: Vec<Entry> = entries
        .iter()
        .map(|(rel, name, ext)| Entry { rel, name, ext })
        .collect();
    let text = serde_json::to_string_pretty(&list).map_err(|e| format!("写字体清单失败：{e}"))?;
    fs::write(dir.join("manifest.json"), text).map_err(|e| format!("写字体清单失败：{e}"))?;
    Ok(())
}

fn read_manifest(dir: &Path) -> Vec<(String, String, String)> {
    #[derive(Deserialize)]
    struct Entry {
        rel: String,
        name: String,
        ext: String,
    }
    let path = dir.join("manifest.json");
    let text = match fs::read_to_string(&path) {
        Ok(t) => t,
        Err(_) => return Vec::new(),
    };
    let entries: Vec<Entry> = serde_json::from_str(&text).unwrap_or_default();
    entries.into_iter().map(|e| (e.rel, e.name, e.ext)).collect()
}

/// 导入字体：校验扩展名和大小，复制到 fonts/（同名覆盖，避免重复文件堆积），
/// 更新清单，返回可直接用的记录。
#[tauri::command]
pub async fn app_fonts_import(
    path: String,
    app: AppHandle,
    data_root: tauri::State<'_, DataRoot>,
) -> Result<FontRecord, String> {
    let src = PathBuf::from(&path);
    if !src.is_file() {
        return Err("字体文件不存在".to_string());
    }
    let ext = safe_ext(&src)?;
    let meta = fs::metadata(&src).map_err(|e| format!("读字体文件失败：{e}"))?;
    if meta.len() == 0 {
        return Err("字体文件是空的".to_string());
    }
    if meta.len() > MAX_FONT_BYTES {
        return Err("字体太大（超过 60MB）".to_string());
    }

    let display = src
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("自定义字体")
        .to_string();
    // 文件名 stem 做 id：只留安全的 ASCII，中文名用时间戳；重名直接覆盖同一槽位
    let ascii_ok: String = display
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() % 1_000_000;
    let id = format!("{}_{:06}", ascii_ok.trim_matches('_'), stamp);
    let file_name = format!("{id}.{ext}");

    let dir = fonts_dir(&data_root);
    fs::create_dir_all(&dir).map_err(|e| format!("创建字体目录失败：{e}"))?;
    fs::copy(&src, dir.join(&file_name)).map_err(|e| format!("保存字体失败：{e}"))?;

    let mut entries = read_manifest(&dir);
    entries.retain(|(rel, _, _)| rel != &file_name);
    entries.push((file_name.clone(), display.clone(), ext.clone()));
    write_manifest(&dir, &entries)?;

    to_record(&app, &data_root, &file_name, &display, &ext)
}

/// 删除字体：删文件 + 更新清单。
#[tauri::command]
pub fn app_fonts_delete(
    id: String,
    data_root: tauri::State<'_, DataRoot>,
) -> Result<(), String> {
    let dir = fonts_dir(&data_root);
    let mut entries = read_manifest(&dir);
    let Some(pos) = entries.iter().position(|(rel, _, _)| {
        Path::new(rel).file_stem().and_then(|s| s.to_str()) == Some(id.as_str())
    }) else {
        return Ok(()); // 已经不在了，幂等
    };
    let rel = entries[pos].0.clone();
    let _ = fs::remove_file(dir.join(&rel));
    entries.remove(pos);
    write_manifest(&dir, &entries)
}
