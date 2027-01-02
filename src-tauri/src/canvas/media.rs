/* canvas::media —— 从原 canvas.rs 拆出的子模块。 */

use super::*;

#[tauri::command]
pub fn canvas_save_image(
    id: String,
    data: String,
    ext: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let bytes = BASE64
        .decode(data.as_bytes())
        .map_err(|e| format!("图片数据有误：{e}"))?;
    if bytes.is_empty() {
        return Err("图片是空的".to_string());
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(format!(
            "图片太大了（超过 {}MB）",
            MAX_IMAGE_BYTES / (1024 * 1024)
        ));
    }
    store_image(&dir, &bytes, &ext)
}

/// 用系统文件框选一张图片，只返回它的绝对路径（拷不拷由前端问用户）。取消返回 null。
/* 系统框会一直阻塞到用户选完：命令必须跑在线程池里，不能占着主线程。
主线程一停，Windows 就把窗口判成未响应，用户点一下就会盖上原生的白色标题栏。
挂在发起命令的窗口上，框开着的时候窗口照旧点不动，但帧还能正常刷。 */
#[tauri::command]
pub async fn canvas_pick_image(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("选择图片")
        .set_parent(&window)
        .add_filter("图片", &IMAGE_EXTS)
        .blocking_pick_file();
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("无法解析所选文件：{e}"))?;
    Ok(Some(path.to_string_lossy().to_string()))
}

/// 把资源管理器里拖进画布的图片存进 images/。
#[tauri::command]
pub fn canvas_import_image(
    id: String,
    path: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    import_image_file(&dir, Path::new(&path))
}

fn store_image(dir: &Path, bytes: &[u8], ext: &str) -> Result<String, String> {
    let ext = safe_image_ext(ext);
    let image_dir = dir.join(IMAGE_DIR);
    fs::create_dir_all(&image_dir).map_err(|e| format!("创建图片目录失败：{e}"))?;
    let path = unique_media_path(&image_dir, &ext);
    fs::write(&path, bytes).map_err(|e| format!("保存图片失败：{e}"))?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(format!("{IMAGE_DIR}/{name}"))
}

fn store_audio(dir: &Path, bytes: &[u8], ext: &str) -> Result<String, String> {
    let ext = safe_audio_ext(ext)?;
    let audio_dir = dir.join(AUDIO_DIR);
    fs::create_dir_all(&audio_dir).map_err(|e| format!("创建音频目录失败：{e}"))?;
    let path = unique_media_path(&audio_dir, &ext);
    fs::write(&path, bytes).map_err(|e| format!("保存音频失败：{e}"))?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(format!("{AUDIO_DIR}/{name}"))
}

/// 选择/拖入音频后返回存储相对路径和原始文件名（播放器显示歌名用）。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedAudio {
    pub rel: String,
    pub name: String,
}

/// 选文件/拖文件进画布前的共同一问：空的没什么可显示
fn require_non_empty(path: &Path, what: &str) -> Result<(), String> {
    let meta = fs::metadata(path).map_err(|_| format!("{what}不在了"))?;
    if meta.len() == 0 {
        return Err(format!("{what}是空的"));
    }
    Ok(())
}

/// 从磁盘整份拷进画布的某个媒体目录。走 fs::copy 不过 base64，
/// 所以这里不用像「前端递字节」那样卡体积：一部 200MB 的片子也是边读边写。
fn copy_media(dir: &Path, src: &Path, sub_dir: &str, ext: &str) -> Result<String, String> {
    let target_dir = dir.join(sub_dir);
    fs::create_dir_all(&target_dir).map_err(|e| format!("创建{sub_dir}目录失败：{e}"))?;
    let dest = unique_media_path(&target_dir, ext);
    fs::copy(src, &dest).map_err(|e| format!("拷贝失败：{e}"))?;
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(format!("{sub_dir}/{name}"))
}

fn import_image_file(dir: &Path, path: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    if image_mime(&ext).is_none() {
        return Err("不是支持的图片格式".to_string());
    }
    require_non_empty(path, "图片")?;
    copy_media(dir, path, IMAGE_DIR, &safe_image_ext(&ext))
}

fn import_audio_file(dir: &Path, path: &Path) -> Result<PickedAudio, String> {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    if audio_mime(&ext).is_none() {
        return Err("不是支持的音频格式".to_string());
    }
    require_non_empty(path, "音频")?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "未命名音频".to_string());
    let rel = copy_media(dir, path, AUDIO_DIR, &safe_audio_ext(&ext)?)?;
    Ok(PickedAudio { rel, name })
}

/// 图片块的显示地址：拷贝态给画布 images/ 里那份，引用态给原文件。
/// （异步：路径检查要碰磁盘，别把 IPC 线程按在这儿）
#[tauri::command]
pub async fn canvas_image_url(
    id: String,
    src: String,
    linked: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    media_url(&state, &app, &id, &src, linked, IMAGE_DIR, "图片")
}

/// 批量版：画布上几百张图时逐个 IPC 会把队列排爆，一趟问完。
/// 单张失败的直接跳过，前端当它没有地址（和单张版抛错等价）。
#[derive(serde::Deserialize)]
pub struct ImageAsk {
    src: String,
    #[serde(default)]
    linked: bool,
}

#[derive(serde::Serialize)]
pub struct ImageAnswer {
    src: String,
    url: String,
}

#[tauri::command]
pub async fn canvas_image_urls(
    id: String,
    srcs: Vec<ImageAsk>,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<Vec<ImageAnswer>, String> {
    /* 先确认画布目录在，别为了几百个 src 反复解析同一个路径 */
    resolve_dir(&state, &id)?;
    let mut out = Vec::with_capacity(srcs.len());
    for one in srcs {
        if let Ok(url) = media_url(&state, &app, &id, &one.src, one.linked, IMAGE_DIR, "图片") {
            out.push(ImageAnswer { src: one.src, url });
        }
    }
    Ok(out)
}

/// 双击画布上那块图，用系统默认的看图工具打开：画布上那块太小，看不清原图时用。
///
/// 默认路径从 items.json 里那块自己算（前端递来的块 id 是唯一线索），
/// 所以这条命令开不出画布里没有的图片。引用态那块开的是原文件本身。
/// 生图面板里的参考图不是独立块，前端另传 src（images/ 下的相对路径）打开同一张图。
#[tauri::command]
pub fn canvas_open_image(
    id: String,
    item_id: String,
    src: Option<String>,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let path = if let Some(rel) = src.as_deref().filter(|s| !s.trim().is_empty()) {
        media_path(&dir, rel, IMAGE_DIR, "图片")?
    } else {
        let items = read_items(&dir)?;
        let found = items
            .as_array()
            .and_then(|list| {
                list.iter()
                    .find(|it| it.get("id").and_then(Value::as_str) == Some(item_id.as_str()))
            })
            .ok_or_else(|| "这块已经不在画布上了".to_string())?;
        let kind = found
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if kind != "image" && kind != "gen" {
            return Err("这块不是图片".to_string());
        }
        let item_src = found.get("src").and_then(Value::as_str).unwrap_or_default();
        if item_src.is_empty() {
            return Err("这块还没有图".to_string());
        }
        let linked =
            kind == "image" && found.get("linked").and_then(Value::as_bool) == Some(true);
        if linked {
            PathBuf::from(item_src)
        } else {
            media_path(&dir, item_src, IMAGE_DIR, "图片")?
        }
    };
    if !path.is_file() {
        return Err("图片不在了".to_string());
    }
    let ext = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err("这不是图片文件".to_string());
    }
    open::that(&path).map_err(|e| format!("打不开这张图：{e}"))
}

/// Markdown 正文里的相对路径图片：按几个可能的基准目录去找，找到就给一个能显示的地址。
///
/// 基准目录依次是：
///   1. 画布根目录 —— 画布自己的图床 images/ 就在这（贴图存下来的正是 images/<名>）
///   2. 画布的 files/ —— 拷进来的 .md 和它同目录
///   3. notes/<块id>/ —— Markdown 文件块自己的图床
///   4. 引用态时原 .md 所在的目录 —— 用户自己那份 md 的图片通常就躺在旁边
///
/// 绝对路径不给：正文是外部文件，指到哪儿不该由正文说了算。
/// ../ 这种上级目录放行，但最后要确认没跑出基准目录。
#[tauri::command]
pub fn canvas_markdown_image_url(
    id: String,
    item_id: String,
    rel: String,
    src: Option<String>,
    linked: Option<bool>,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let rel = rel.trim().replace('\\', "/");
    if rel.is_empty() {
        return Err("图片路径是空的".to_string());
    }
    if rel.starts_with('/') || Path::new(&rel).is_absolute() {
        return Err("图片路径不合法".to_string());
    }

    let items = read_items(&dir)?;
    let found = items.as_array().and_then(|list| {
        list.iter()
            .find(|it| it.get("id").and_then(Value::as_str) == Some(item_id.as_str()))
    });

    let mut bases: Vec<PathBuf> = vec![
        dir.clone(),
        dir.join(FILE_DIR),
        dir.join(NOTE_DIR).join(item_id.trim()),
    ];

    /* 这块自己的文件在哪：引用态是原文件的绝对路径，图片多半就躺在它旁边。
    前端手上就有这块的数据，直接用它的；它要是还没落进 items.json（刚摆上去），
    再回头查一次。 */
    let mut item_src = src.unwrap_or_default();
    let mut item_linked = linked.unwrap_or(false);
    if let Some(it) = found {
        if item_src.is_empty() {
            item_src = it
                .get("src")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
        }
        if !item_linked {
            item_linked = it.get("linked").and_then(Value::as_bool) == Some(true);
        }
    }
    if item_linked && !item_src.is_empty() {
        if let Some(parent) = Path::new(&item_src).parent() {
            bases.push(parent.to_path_buf());
        }
    }

    for base in bases {
        let Some(path) = resolve_under(&base, &rel) else {
            continue;
        };
        let ext = path
            .extension()
            .map(|value| value.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        if image_mime(&ext).is_none() {
            continue;
        }
        app.asset_protocol_scope()
            .allow_file(&path)
            .map_err(|e| format!("授权失败：{e}"))?;
        return Ok(path.to_string_lossy().to_string());
    }
    Err("图片不在了".to_string())
}

/// 把相对路径拼到基准目录上，并确认没跑出基准目录（../ 只在基准目录内部算数）。
pub(crate) fn resolve_under(base: &Path, rel: &str) -> Option<PathBuf> {
    let real = fs::canonicalize(base.join(rel)).ok()?;
    let real_base = fs::canonicalize(base).ok()?;
    if !real.starts_with(&real_base) {
        return None;
    }
    Some(strip_verbatim(&real))
}

/// canonicalize 在 Windows 上会带回 `\\?\` 前缀，
/// Tauri 的 asset 协议认不出这个形式，去掉它。
fn strip_verbatim(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path.to_path_buf()
}

/// 把图片块/生图面板上的图另存到用户挑的位置：只复制一份，画布里那份不动。
#[tauri::command]
pub async fn canvas_image_save_as(
    id: String,
    item_id: String,
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<String>, String> {
    let dir = resolve_dir(&state, &id)?;
    let items = read_items(&dir)?;
    let found = items
        .as_array()
        .and_then(|list| {
            list.iter()
                .find(|it| it.get("id").and_then(Value::as_str) == Some(item_id.as_str()))
        })
        .ok_or_else(|| "这块已经不在画布上了".to_string())?;
    let kind = found
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if kind != "image" && kind != "gen" {
        return Err("这块不是图片".to_string());
    }
    let src = found.get("src").and_then(Value::as_str).unwrap_or_default();
    if src.is_empty() {
        return Err("这块还没有图".to_string());
    }
    let linked = kind == "image" && found.get("linked").and_then(Value::as_bool) == Some(true);
    let source = if linked {
        PathBuf::from(src)
    } else {
        media_path(&dir, src, IMAGE_DIR, "图片")?
    };
    if !source.is_file() {
        return Err("图片不在了".to_string());
    }
    let name = source
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "image.png".to_string());
    let picked = app
        .dialog()
        .file()
        .set_title("图片另存为")
        .set_parent(&window)
        .set_file_name(&name)
        .add_filter("图片", &["png", "jpg", "jpeg", "webp"])
        .blocking_save_file();
    let Some(target) = picked.and_then(|value| value.into_path().ok()) else {
        return Ok(None);
    };
    fs::copy(&source, &target).map_err(|e| format!("保存失败：{e}"))?;
    Ok(Some(target.to_string_lossy().to_string()))
}

/// 删图片块：拷贝态把画布里那份副本送进回收站；引用态只断链接，原图是用户自己的东西。
#[tauri::command]
pub fn canvas_delete_image(
    id: String,
    src: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    if linked {
        return Ok(());
    }
    let dir = resolve_dir(&state, &id)?;
    let path = media_path_in(&dir, &src, IMAGE_DIR, "图片")?;
    /* 已经不在了：想做的事本来就已经做完了，不当成错 */
    if !path.is_file() {
        return Ok(());
    }
    recycle_path(&path).map_err(|e| format!("删除图片失败：{e}"))
}

/// Markdown 文件块正文里的图片副本：notes/<块id>/<时间戳>.<ext>。
/// 图片先读成 data URL，再由这里复制进来，之后怎么编辑都不碰原 .md。
#[tauri::command]
pub fn canvas_save_note_image(
    id: String,
    item_id: String,
    data: String,
    ext: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let target = note_item_dir(&dir, &item_id)?;
    let bytes = BASE64
        .decode(data.as_bytes())
        .map_err(|e| format!("图片数据有误：{e}"))?;
    if bytes.is_empty() {
        return Err("图片是空的".to_string());
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(format!(
            "图片太大了（超过 {}MB）",
            MAX_IMAGE_BYTES / (1024 * 1024)
        ));
    }
    let ext = safe_image_ext(&ext);
    fs::create_dir_all(&target).map_err(|e| format!("创建图片目录失败：{e}"))?;
    let path = unique_media_path(&target, &ext);
    fs::write(&path, &bytes).map_err(|e| format!("保存图片失败：{e}"))?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(format!("{NOTE_DIR}/{}/{name}", item_id.trim()))
}

/// 复制 Markdown 文件块（file 块）时把它贴图的图床 notes/<块id>/ 一起搬过去，
/// 并把副本正文里指向旧块目录的图片路径换成新块目录——删掉原块后副本的图不裂。
/// 正文位置用前端递来的新 rel（复制刚发生，目标画布的 items.json 可能还没落盘这块）。
#[tauri::command]
pub fn canvas_duplicate_file_assets(
    id: String,
    item_id: String,
    to_id: String,
    to_item_id: String,
    to_src: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let from_dir = resolve_dir(&state, &id)?;
    let to_dir = resolve_dir(&state, &to_id)?;
    let from_assets = note_item_dir(&from_dir, &item_id)?;
    let to_assets = note_item_dir(&to_dir, &to_item_id)?;
    if from_assets.is_dir() {
        copy_dir_all(&from_assets, &to_assets)?;
    }
    let rel = to_src.replace('\\', "/");
    let path = media_path_in(&to_dir, &rel, FILE_DIR, "文件")?;
    if !path.is_file() {
        return Ok(());
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取正文失败：{e}"))?;
    let decoded = super::files::decode_text(&bytes)?;
    let old = format!("notes/{}/", item_id.trim());
    if !decoded.text.contains(&old) {
        return Ok(());
    }
    let new = format!("notes/{}/", to_item_id.trim());
    let updated = decoded.text.replace(&old, &new);
    let out = super::files::encode_text(&updated, decoded.format, decoded.crlf)?;
    super::files::write_bytes_atomic(&path, &out)
}

// ---------- 画面块的绘制指令 ----------

/// 一幅画面最多收多少条指令，口径跟前端那条上限一致。
const MAX_PICTURE_CMDS: usize = 4000;
/// 素材表的个数：老文件还没这一项，读出来就是空表。
const MAX_PICTURE_SYMBOLS: usize = 200;

/// 只收 cmds 和 symbols 两样：条数掐到上限、非对象的条目丢掉。
/// 单条指令长什么样不在这里查——前端每读一次都会自己严格过一遍（认不了的整条丢），
/// 这儿挡的只是坏文件把盘和内存一起撑爆。
fn picture_of(raw: &Value) -> Value {
    let list: Vec<Value> = raw
        .get("cmds")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter(|cmd| cmd.is_object())
                .take(MAX_PICTURE_CMDS)
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let symbols = raw
        .get("symbols")
        .filter(|value| {
            value
                .as_object()
                .map_or(false, |map| map.len() <= MAX_PICTURE_SYMBOLS)
        })
        .cloned()
        .unwrap_or_else(|| json!({}));
    json!({ "cmds": list, "symbols": symbols, "updatedAt": now_ms() })
}

/// 这块画面的指令文件；还没落过盘返回 null，由前端拿块上残留的指令补写一次。
#[tauri::command]
pub fn canvas_read_picture(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<Value>, String> {
    let dir = resolve_dir(&state, &id)?;
    let path = picture_file(&dir, &item_id)?;
    read_json(&path).map(|value| value.map(|raw| picture_of(&raw)))
}

#[tauri::command]
pub fn canvas_write_picture(
    id: String,
    item_id: String,
    cmds: Value,
    symbols: Option<Value>,
    state: tauri::State<'_, CanvasState>,
) -> Result<Value, String> {
    let dir = resolve_dir(&state, &id)?;
    let path = picture_file(&dir, &item_id)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建画面目录失败：{e}"))?;
    }
    let value = picture_of(&json!({ "cmds": cmds, "symbols": symbols }));
    write_json_compact(&path, &value)?;
    Ok(value)
}

/// 删掉一块画面：它自己那份指令文件进系统回收站，画过的东西不留在盘上没人认领。
#[tauri::command]
pub fn canvas_delete_picture(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let path = picture_file(&dir, &item_id)?;
    if path.is_file() {
        recycle_path(&path).map_err(|e| format!("删除画面失败：{e}"))?;
    }
    prune_empty(&dir.join(PICTURE_DIR));
    Ok(())
}

// ---------- 生图面板的内容 ----------

/// 一块面板的提示词最长多少字：比一句提示词宽裕，但绝不让一份文件变成文章。
const GEN_TEXT_MAX: usize = 4000;

fn gen_text(raw: &Value, key: &str, max: usize) -> String {
    raw.get(key)
        .and_then(Value::as_str)
        .map(|text| text.chars().take(max).collect())
        .unwrap_or_default()
}

fn gen_int(raw: &Value, key: &str, fallback: i64, lo: i64, hi: i64) -> i64 {
    raw.get(key)
        .and_then(Value::as_f64)
        .map(|value| value.round().clamp(lo as f64, hi as f64) as i64)
        .unwrap_or(fallback)
}

/// 面板内嵌的参考图/重绘底图：只收画布 images/ 下的相对路径，挡掉空串、绝对路径和 .. 穿越。
fn gen_refs(raw: &Value) -> Vec<String> {
    raw.get("refs")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|src| {
                    !src.is_empty()
                        && src.len() <= 512
                        && !src.contains("..")
                        && !src.starts_with('/')
                        && !src.starts_with('\\')
                        && !src.contains(':')
                })
                .take(200)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// 只收这一份文件该收的字段：坏数据在这儿挡一次，读回来的就永远是能用的。
/// 出图状态（第几步、忙不忙）不落盘——那是这一轮运行时的东西，重开画布该回到「上次那张」。
fn gen_of(raw: &Value) -> Value {
    json!({
        "prompt": gen_text(raw, "prompt", GEN_TEXT_MAX),
        "negative": gen_text(raw, "negative", GEN_TEXT_MAX),
        "imageW": gen_int(raw, "imageW", 1024, 256, 4096),
        "imageH": gen_int(raw, "imageH", 1024, 256, 4096),
        /* 0 = 跟着当前模型走（Qwen 30 步 / H3 6 步）；只有真的写过步数才存正数 */
        "steps": gen_int(raw, "steps", 0, 0, 100),
        "cfg": raw
            .get("cfg")
            .and_then(Value::as_f64)
            .map(|value| value.clamp(0.0, 20.0))
            .unwrap_or(0.0),
        "seed": gen_int(raw, "seed", -1, -1, i64::MAX as i64),
        /* 出图那一档和改动幅度：认不出的一律回 auto / 0.75，
           别把写错的字符串原样存回去，下次读出来还是错的 */
        "mode": raw
            .get("mode")
            .and_then(Value::as_str)
            .filter(|value| matches!(*value, "auto" | "t2i" | "i2i" | "edit" | "upscale" | "inpaint"))
            .unwrap_or("auto"),
        /* 空串 = 跟随设置里的当前模型 */
        "model": raw
            .get("model")
            .and_then(Value::as_str)
            .filter(|value| matches!(*value, "qwen21" | "h3image"))
            .unwrap_or(""),
        "strength": raw
            .get("strength")
            .and_then(Value::as_f64)
            .map(|value| value.clamp(0.0, 1.0))
            .unwrap_or(0.75),
        /* 面板内嵌参考图/重绘底图（images/ 下的相对路径），图生图不限张数 */
        "refs": gen_refs(raw),
        "updatedAt": now_ms(),
    })
}

/// 这块面板的内容文件；还没落过盘返回 null，由前端拿块上残留的那份补写一次。
#[tauri::command]
pub fn canvas_read_gen(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<Value>, String> {
    let dir = resolve_dir(&state, &id)?;
    let path = gen_file(&dir, &item_id)?;
    read_json(&path).map(|value| value.map(|raw| gen_of(&raw)))
}

#[tauri::command]
pub fn canvas_write_gen(
    id: String,
    item_id: String,
    content: Value,
    state: tauri::State<'_, CanvasState>,
) -> Result<Value, String> {
    let dir = resolve_dir(&state, &id)?;
    let path = gen_file(&dir, &item_id)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建生图目录失败：{e}"))?;
    }
    let value = gen_of(&content);
    write_json_compact(&path, &value)?;
    Ok(value)
}

/// 删掉一块面板：那份内容文件进系统回收站。
/// 出的那张图不归这儿管——它已经落在 images/ 里，由 images 那套按引用清。
#[tauri::command]
pub fn canvas_delete_gen(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let path = gen_file(&dir, &item_id)?;
    if path.is_file() {
        recycle_path(&path).map_err(|e| format!("删除生图面板失败：{e}"))?;
    }
    prune_empty(&dir.join(GENPANEL_DIR));
    Ok(())
}

/// 清理 Markdown 文件块自己的图床目录 notes/<块id>/（块删除时调用）。
#[tauri::command]
pub fn canvas_delete_note_assets(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let assets = note_item_dir(&dir, &item_id)?;
    if assets.is_dir() {
        recycle_path(&assets).map_err(|e| format!("清理文件图片失败：{e}"))?;
    }
    prune_empty(&dir.join(NOTE_DIR));
    Ok(())
}

/// 退出 Markdown 编辑时清理本块图床 notes/<块id>/ 里不再被正文引用的图片副本。
/// 只在正文写回成功后调用：此时本次编辑的撤销栈已经收尾，不会出现撤销后图片没了。
/// 只处理本块私有目录；画布 images/、其他块目录、外部链接文件里的图片一律不碰。
#[tauri::command]
pub fn canvas_prune_note_assets(
    id: String,
    item_id: String,
    text: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<usize, String> {
    let dir = resolve_dir(&state, &id)?;
    let assets = note_item_dir(&dir, &item_id)?;
    if !assets.is_dir() {
        return Ok(0);
    }
    let refs = markdown_asset_refs(&text);
    let bases = [dir.clone(), dir.join(FILE_DIR), assets.clone()];
    let entries = fs::read_dir(&assets).map_err(|e| format!("读取文件图片目录失败：{e}"))?;
    let mut removed = 0usize;
    let mut first_err: Option<String> = None;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if image_mime(&ext).is_none() {
            continue;
        }
        let Ok(real) = fs::canonicalize(&path) else {
            continue;
        };
        let real = strip_verbatim(&real);
        if refs.iter().any(|raw| ref_hits_file(&bases, raw, &real)) {
            continue;
        }
        match recycle_path(&path) {
            Ok(()) => removed += 1,
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(format!("清理未引用图片失败：{e}"));
                }
            }
        }
    }
    prune_empty(&dir.join(NOTE_DIR));
    if let Some(err) = first_err {
        return Err(err);
    }
    Ok(removed)
}

/// 判断一条正文引用是否解析到本块图床里的某个文件。
/// 与显示端 canvas_markdown_image_url 用同样的基准目录，保证能显示出来的引用就不会被清。
fn ref_hits_file(bases: &[PathBuf], raw: &str, target_real: &Path) -> bool {
    let decoded = percent_decode(raw.trim());
    let rel = decoded.trim().replace('\\', "/");
    if rel.is_empty() || rel.starts_with('/') || Path::new(&rel).is_absolute() {
        return false;
    }
    let lower = rel.to_ascii_lowercase();
    if rel.contains("://") || lower.starts_with("data:") || lower.starts_with("asset:") || lower.starts_with("blob:") {
        return false;
    }
    bases.iter().any(|base| {
        resolve_under(base, &rel)
            .map(|path| path == target_real)
            .unwrap_or(false)
    })
}

/// 从 Markdown 正文里尽量宽松地收集图片/链接路径：内联 `[x](path)`、引用式定义
/// `[id]: path` 以及 HTML `<img src="path">`。宁可多留一张图，也不误删。
fn markdown_asset_refs(text: &str) -> Vec<String> {
    let bytes = text.as_bytes();
    let mut refs: Vec<String> = Vec::new();
    let mut push = |raw: &str| {
        let mut s = raw.trim();
        if s.starts_with('<') && s.ends_with('>') && s.len() >= 2 {
            s = &s[1..s.len() - 1];
        }
        let s = s.trim();
        if !s.is_empty() {
            refs.push(s.to_string());
        }
    };

    /* 内联链接与图片：![alt](dest) / [text](dest)，支持 <...> 与成对括号。 */
    let mut i = 0usize;
    while i + 1 < bytes.len() {
        if bytes[i] == b']' && bytes[i + 1] == b'(' {
            let mut j = i + 2;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'<' {
                j += 1;
                let start = j;
                while j < bytes.len() && bytes[j] != b'>' && bytes[j] != b'\n' {
                    j += 1;
                }
                if j < bytes.len() && bytes[j] == b'>' {
                    push(&text[start..j]);
                }
            } else {
                let start = j;
                let mut depth = 0i32;
                while j < bytes.len() {
                    let b = bytes[j];
                    if b == b'\\' && j + 1 < bytes.len() {
                        j += 2;
                        continue;
                    }
                    if b == b'(' {
                        depth += 1;
                    } else if b == b')' {
                        if depth == 0 {
                            break;
                        }
                        depth -= 1;
                    } else if b.is_ascii_whitespace() && depth == 0 {
                        break;
                    }
                    j += 1;
                }
                if j > start {
                    push(&text[start..j]);
                }
            }
            i += 2;
        } else {
            i += 1;
        }
    }

    /* 引用式定义：[id]: dest "title" */
    for line in text.lines() {
        let line = line.trim_start();
        if !line.starts_with('[') {
            continue;
        }
        let Some(close) = line.find("]:") else {
            continue;
        };
        let rest = line[close + 2..].trim_start();
        if rest.is_empty() {
            continue;
        }
        if rest.starts_with('<') {
            if let Some(end) = rest.find('>') {
                push(&rest[1..end]);
            }
        } else if let Some(dest) = rest.split_whitespace().next() {
            push(dest);
        }
    }

    /* HTML 图片标签：<img ... src="..."> */
    let lower = text.to_ascii_lowercase();
    let lbytes = lower.as_bytes();
    let mut i = 0usize;
    while i + 4 <= lbytes.len() {
        if &lbytes[i..i + 4] == b"<img" {
            let end = lbytes[i..]
                .iter()
                .position(|&b| b == b'>')
                .map(|p| i + p)
                .unwrap_or(bytes.len());
            if let Some(src) = html_attr(&text[i..end], "src") {
                push(&src);
            }
            i = end.max(i + 4);
        } else {
            i += 1;
        }
    }
    refs
}

fn html_attr(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let needle = name.as_bytes();
    let mut i = 0usize;
    while i + needle.len() <= bytes.len() {
        if &bytes[i..i + needle.len()] == needle {
            let prev_ok = i == 0
                || !(bytes[i - 1].is_ascii_alphanumeric()
                    || bytes[i - 1] == b'-'
                    || bytes[i - 1] == b'_');
            if prev_ok {
                let mut j = i + needle.len();
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j < bytes.len() && bytes[j] == b'=' {
                    j += 1;
                    while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                        j += 1;
                    }
                    if j < bytes.len() && (bytes[j] == b'"' || bytes[j] == b'\'') {
                        let quote = bytes[j];
                        j += 1;
                        let start = j;
                        while j < bytes.len() && bytes[j] != quote {
                            j += 1;
                        }
                        if j < bytes.len() {
                            return Some(tag[start..j].to_string());
                        }
                    } else {
                        let start = j;
                        while j < bytes.len() && !bytes[j].is_ascii_whitespace() && bytes[j] != b'>' {
                            j += 1;
                        }
                        if j > start {
                            return Some(tag[start..j].to_string());
                        }
                    }
                }
            }
        }
        i += 1;
    }
    None
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(hi * 16 + lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[tauri::command]
pub fn canvas_save_audio(
    id: String,
    data: String,
    ext: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let bytes = BASE64
        .decode(data.as_bytes())
        .map_err(|e| format!("音频数据有误：{e}"))?;
    if bytes.is_empty() {
        return Err("音频是空的".to_string());
    }
    if bytes.len() > MAX_AUDIO_BYTES {
        return Err("音频太大了（超过 50MB）".to_string());
    }
    store_audio(&dir, &bytes, &ext)
}

/// 用系统文件框选一个音频，只返回它的绝对路径（拷不拷由前端问用户）。取消返回 null。
#[tauri::command]
pub async fn canvas_pick_audio(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("选择音频")
        .set_parent(&window)
        .add_filter("音频", &AUDIO_EXTS)
        .blocking_pick_file();
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("无法解析所选文件：{e}"))?;
    Ok(Some(path.to_string_lossy().to_string()))
}

/// 把资源管理器里拖进画布的音频存进 audio/。
#[tauri::command]
pub fn canvas_import_audio(
    id: String,
    path: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<PickedAudio, String> {
    let dir = resolve_dir(&state, &id)?;
    import_audio_file(&dir, Path::new(&path))
}

/// 音频块的播放地址：拷贝态给画布 audio/ 里那份，引用态给原文件。
#[tauri::command]
pub fn canvas_audio_url(
    id: String,
    src: String,
    linked: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    media_url(&state, &app, &id, &src, linked, AUDIO_DIR, "音频")
}

/// 删音频块：拷贝态回收画布里那份副本；引用态只断链接，不动原文件。
#[tauri::command]
pub fn canvas_delete_audio(
    id: String,
    src: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    if linked {
        return Ok(());
    }
    let dir = resolve_dir(&state, &id)?;
    let path = audio_path(&dir, &src)?;
    recycle_path(&path).map_err(|e| format!("删除音频失败：{e}"))
}

/* ---------------- 画布歌单面板：歌单自己的一份音频、歌词与目录 ---------------- */

const PLAYLIST_DIR: &str = "playlists";
const PLAYLIST_AUDIO_SUBDIR: &str = "audio";
const PLAYLIST_LYRICS_SUBDIR: &str = "lyrics";

fn playlist_dir(dir: &Path, playlist_id: &str) -> Result<PathBuf, String> {
    Ok(dir.join(PLAYLIST_DIR).join(check_item_id(playlist_id)?))
}

fn playlist_audio_dir(dir: &Path, playlist_id: &str) -> Result<PathBuf, String> {
    let root = playlist_dir(dir, playlist_id)?;
    Ok(root.join(PLAYLIST_AUDIO_SUBDIR))
}

/// 歌单里存的 src 一律是 `playlists/<歌单块id>/audio/<文件>`，只允许落在画布自己的
/// playlists/ 目录下，防止前端传来乱七八糟的相对路径。
fn playlist_src_path(dir: &Path, src: &str) -> Result<PathBuf, String> {
    let path = resolve_under(dir, src).ok_or_else(|| "歌单音频不在了".to_string())?;
    let root = resolve_under(dir, PLAYLIST_DIR).ok_or_else(|| "歌单音频不在了".to_string())?;
    if !path.starts_with(&root) {
        return Err("歌单音频路径不合法".to_string());
    }
    Ok(path)
}

/// 系统文件框批量选音频（歌单面板的「本地音频」用）。
#[tauri::command]
pub async fn canvas_pick_audios(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Vec<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("选择音频（可多选）")
        .set_parent(&window)
        .add_filter("音频", &AUDIO_EXTS)
        .blocking_pick_files();
    let Some(files) = picked else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for file in files {
        if let Ok(path) = file.into_path() {
            out.push(path.to_string_lossy().to_string());
        }
    }
    Ok(out)
}

/// 把一份音频拷进歌单自己的 audio/ 目录，返回画布相对路径与原始文件名。
/// 歌单和单曲面板各存一份，删掉任意一边都不影响另一边。
#[tauri::command]
pub fn canvas_import_playlist_audio(
    id: String,
    playlist_id: String,
    path: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<PickedAudio, String> {
    let dir = resolve_dir(&state, &id)?;
    let source = Path::new(&path);
    let ext = source
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    let ext = safe_audio_ext(&ext)?;
    require_non_empty(source, "音频")?;
    let name = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "未命名音频".to_string());
    let audio_dir = playlist_audio_dir(&dir, &playlist_id)?;
    fs::create_dir_all(&audio_dir).map_err(|e| format!("创建歌单音频目录失败：{e}"))?;
    let dest = unique_media_path(&audio_dir, &ext);
    fs::copy(source, &dest).map_err(|e| format!("拷贝音频失败：{e}"))?;
    let file_name = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let safe_playlist = check_item_id(&playlist_id)?;
    Ok(PickedAudio {
        rel: format!("{PLAYLIST_DIR}/{safe_playlist}/{PLAYLIST_AUDIO_SUBDIR}/{file_name}"),
        name,
    })
}

/// 剪贴板粘贴进来的音频数据直接写进歌单自己的目录。
#[tauri::command]
pub fn canvas_save_playlist_audio(
    id: String,
    playlist_id: String,
    data: String,
    ext: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let bytes = BASE64
        .decode(data.as_bytes())
        .map_err(|e| format!("音频数据有误：{e}"))?;
    if bytes.is_empty() {
        return Err("音频是空的".to_string());
    }
    if bytes.len() > MAX_AUDIO_BYTES {
        return Err("音频太大了（超过 50MB）".to_string());
    }
    let ext = safe_audio_ext(&ext)?;
    let audio_dir = playlist_audio_dir(&dir, &playlist_id)?;
    fs::create_dir_all(&audio_dir).map_err(|e| format!("创建歌单音频目录失败：{e}"))?;
    let dest = unique_media_path(&audio_dir, &ext);
    fs::write(&dest, &bytes).map_err(|e| format!("保存音频失败：{e}"))?;
    let file_name = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let safe_playlist = check_item_id(&playlist_id)?;
    Ok(format!(
        "{PLAYLIST_DIR}/{safe_playlist}/{PLAYLIST_AUDIO_SUBDIR}/{file_name}"
    ))
}

/// 歌单音频的播放地址（只认画布 playlists/ 目录下的文件）。
#[tauri::command]
pub fn canvas_playlist_audio_url(
    id: String,
    src: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let path = playlist_src_path(&dir, &src)?;
    if !path.is_file() {
        return Err("歌单音频不在了".to_string());
    }
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| format!("授权失败：{e}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// 从歌单里删除一首歌：音频副本、该条目的歌词和来源标记一起清理。
#[tauri::command]
pub fn canvas_delete_playlist_track(
    id: String,
    playlist_id: String,
    track_id: String,
    src: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    if !src.trim().is_empty() {
        if let Ok(path) = playlist_src_path(&dir, &src) {
            if path.is_file() {
                recycle_path(&path).map_err(|e| format!("删除歌单音频失败：{e}"))?;
            }
        }
    }
    let safe_track = check_item_id(&track_id)?;
    let root = playlist_dir(&dir, &playlist_id)?;
    let lyric = root.join(PLAYLIST_LYRICS_SUBDIR).join(format!("{safe_track}.lrc"));
    if lyric.is_file() {
        let _ = recycle_path(&lyric);
    }
    let song = root
        .join(PLAYLIST_LYRICS_SUBDIR)
        .join(format!("{safe_track}.song"));
    if song.is_file() {
        let _ = fs::remove_file(song);
    }
    Ok(())
}

/// 删掉歌单面板时，整个歌单目录（音频副本、歌词）一起进回收站。
#[tauri::command]
pub fn canvas_delete_playlist(
    id: String,
    playlist_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let root = playlist_dir(&dir, &playlist_id)?;
    if root.is_dir() {
        recycle_path(&root).map_err(|e| format!("删除歌单目录失败：{e}"))?;
    }
    Ok(())
}

/// 复制/粘贴或跨画布复制歌单时，把整个歌单目录拷一份过去。
/// 返回 false 表示源目录不存在（空歌单或文件已丢）。
#[tauri::command]
pub fn canvas_duplicate_playlist(
    from_id: String,
    from_playlist: String,
    to_id: String,
    to_playlist: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<bool, String> {
    let from_dir = resolve_dir(&state, &from_id)?;
    let to_dir = resolve_dir(&state, &to_id)?;
    let source = playlist_dir(&from_dir, &from_playlist)?;
    if !source.is_dir() {
        return Ok(false);
    }
    let target = playlist_dir(&to_dir, &to_playlist)?;
    copy_dir_all(&source, &target).map_err(|e| format!("复制歌单失败：{e}"))?;
    Ok(true)
}
