/* canvas::files —— 从原 canvas.rs 拆出的子模块。 */

use super::video::{VIDEO_DIR, clear_parts, copy_stream, part_path, video_path};
use super::*;

// ---------- 文件块 ----------

/// 图片/音频/视频之外的都算文件：一律拷进画布 files/，双击交给系统默认程序打开。
/// 这一层不认格式、不装解析器，先保证「任何文件拖进来都有个落点，原文件删了也还在」。
pub(super) const FILE_DIR: &str = "files";
/// 视频和文件共用这根进度事件：同一时刻只跑一个后台拷贝，两根进度条会打架。
pub(super) const COPY_EVENT: &str = "canvas-video-copy";
/// 到这个体积以内同步拷完直接返回，更大的走后台进度拷贝，界面不至于像卡住了
const SYNC_FILE_BYTES: u64 = 32 * 1024 * 1024;
/// Markdown 拖进来是当笔记块用的，正文抄进 items.json，太大的抄进去也没法看
const MAX_TEXT_BYTES: u64 = 4 * 1024 * 1024;
/// 全屏阅读器里可编辑正文的上限。编辑态整份文本驻留 textarea、每次保存整份写回，
/// 比阅读态的分块读重，但不至于读不了——长篇小说十几 MB 是常事，放宽到 20MB。
const MAX_EDIT_BYTES: u64 = 20 * 1024 * 1024;
/// 公众号文章正文是一份 JSON，图片全部内联 base64，长图文导入后轻松几十 MB；
/// 读取时单独放宽上限（普通文本仍按 MAX_EDIT_BYTES 卡住）
const MAX_WXARTICLE_BYTES: u64 = 256 * 1024 * 1024;
/// 预览只读文件头这么多字节：20MB 的日志整份塞进 DOM 会把画布卡死
const PREVIEW_BYTES: u64 = 512 * 1024;
const MARKDOWN_EXTS: [&str; 2] = ["md", "markdown"];

/// 这些扩展名按文本看待：卡片里直接给只读预览。白名单而不是嗅探内容，
/// 是因为 GB18030 这类编码对任意字节都能「解成功」，嗅探会把二进制当文章。
const TEXT_EXTS: &[&str] = &[
    // 纯文本与日志
    "txt",
    "text",
    "log",
    "nfo",
    "asc",
    "srt",
    "vtt",
    "sub",
    // 公众号 / 头条文章：正文是一份 JSON，落在 files/ 下当文本块读写；双击进专用排版层
    "wxarticle",
    "ttarticle",
    "diff",
    "patch",
    "eml",
    "bib",
    "tex",
    // 配置
    "ini",
    "conf",
    "cfg",
    "env",
    "properties",
    "props",
    "settings",
    "theme",
    "desktop",
    "service",
    "editorconfig",
    "gitignore",
    "gitattributes",
    "dockerfile",
    "makefile",
    "cmake",
    "mk",
    // 数据与标记
    "json",
    "jsonc",
    "json5",
    "ndjson",
    "jsonl",
    "geojson",
    "yaml",
    "yml",
    "toml",
    "xml",
    "csv",
    "tsv",
    "rss",
    "atom",
    "gpx",
    "plist",
    "svg",
    "html",
    "htm",
    "xhtml",
    "ics",
    "vcf",
    "md",
    "markdown",
    // 代码
    "js",
    "mjs",
    "cjs",
    "ts",
    "jsx",
    "tsx",
    "rs",
    "go",
    "py",
    "pyi",
    "java",
    "kt",
    "kts",
    "scala",
    "c",
    "h",
    "cc",
    "cpp",
    "cxx",
    "hpp",
    "cs",
    "vb",
    "rb",
    "php",
    "swift",
    "dart",
    "lua",
    "pl",
    "pm",
    "r",
    "m",
    "mm",
    "groovy",
    "gradle",
    "clj",
    "ex",
    "exs",
    "erl",
    "hs",
    "nim",
    "zig",
    "v",
    "sql",
    "sh",
    "bash",
    "zsh",
    "fish",
    "bat",
    "cmd",
    "ps1",
    "awk",
    "tcl",
    "css",
    "scss",
    "sass",
    "less",
    "graphql",
    "gql",
    "proto",
    "thrift",
    "tf",
    "hcl",
    "vue",
    "svelte",
];

/// 数据库文件：双击进数据库工作台（SQLite）。新建时按空 SQLite 库落盘。
/// 不放进 TEXT_EXTS——二进制库不能被当文本预览/编辑。
const DB_EXTS: [&str; 3] = ["db", "sqlite", "sqlite3"];

fn is_markdown_ext(ext: &str) -> bool {
    let ext = ext.to_ascii_lowercase();
    MARKDOWN_EXTS.contains(&ext.as_str())
}

fn is_text_ext(ext: &str) -> bool {
    let ext = ext.to_ascii_lowercase();
    TEXT_EXTS.contains(&ext.as_str())
}

fn is_db_ext(ext: &str) -> bool {
    let ext = ext.to_ascii_lowercase();
    DB_EXTS.contains(&ext.as_str())
}

fn file_path(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    media_path(dir, rel, FILE_DIR, "文件")
}

/// 副本的相对路径自己带目录名（images/、audio/、video/、files/），
/// 问「还在吗」和「在文件夹中显示」要按开头的目录挑对应的校验通道。
fn copy_source_path(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    let first = rel
        .replace('\\', "/")
        .split('/')
        .next()
        .unwrap_or("")
        .to_string();
    match first.as_str() {
        IMAGE_DIR => image_path(dir, rel),
        AUDIO_DIR => audio_path(dir, rel),
        VIDEO_DIR => video_path(dir, rel),
        _ => file_path(dir, rel),
    }
}

/// 副本的文件名只保留字母数字，别的扩展名一律当 .bin 收：
/// 块上另有原始文件名，这里只要保证落盘的名字不会搞出路径花样。
fn safe_file_ext(raw: &str) -> String {
    let cleaned: String = raw
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(16)
        .collect();
    if cleaned.is_empty() {
        return "bin".to_string();
    }
    cleaned
}

/// 拖入/选择到的文件信息，前端据此决定走同步还是进度拷贝、卡片上写什么。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub ext: String,
    /// 是不是 Markdown：是的话抄正文当笔记块，不当附件卡片
    pub markdown: bool,
    /// 能不能当文本预览：白名单扩展名，卡片里给几行只读正文
    pub text: bool,
    /// 超过同步阈值，得走后台拷贝报进度
    pub big: bool,
}

fn describe_file(path: &Path) -> Result<FileInfo, String> {
    let meta = fs::metadata(path).map_err(|_| "文件不在了".to_string())?;
    if !meta.is_file() {
        return Err("只能拖文件，文件夹请先压成 zip".to_string());
    }
    if meta.len() == 0 {
        return Err("文件是空的".to_string());
    }
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "未命名文件".to_string());
    Ok(FileInfo {
        path: path.to_string_lossy().to_string(),
        name,
        size: meta.len(),
        markdown: is_markdown_ext(&ext),
        text: is_text_ext(&ext),
        big: meta.len() > SYNC_FILE_BYTES,
        ext,
    })
}

#[tauri::command]
pub fn canvas_file_info(path: String) -> Result<FileInfo, String> {
    describe_file(Path::new(&path))
}

/// 在画布 files/ 下新建一个空文本文件：右键菜单「创建文件」用，
/// 扩展名限白名单里的文本格式，建完块就是拷贝态、可以直接在画布里编辑。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedTextFile {
    pub rel: String,
    pub name: String,
    pub size: u64,
    pub ext: String,
    pub text: bool,
    pub markdown: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTypeOption {
    pub ext: String,
    pub label: String,
    pub group: String,
}

/* 新建文件时菜单里能选的类型：分组 + 可读名，顺序就是菜单顺序。
白名单本身（TEXT_EXTS/MARKDOWN_EXTS）还是唯一裁判，这张表只负责怎么展示。 */
const FILE_TYPE_TABLE: &[(&str, &str, &str)] = &[
    ("md", "Markdown", "Markdown"),
    ("txt", "纯文本", "文本"),
    ("log", "日志", "文本"),
    ("srt", "字幕", "文本"),
    ("vtt", "字幕", "文本"),
    ("diff", "差异", "文本"),
    ("patch", "补丁", "文本"),
    ("eml", "邮件", "文本"),
    ("bib", "文献 BibTeX", "文本"),
    ("tex", "LaTeX", "文本"),
    ("db", "SQLite 数据库", "数据"),
    ("json", "JSON", "数据"),
    ("jsonc", "JSONC", "数据"),
    ("json5", "JSON5", "数据"),
    ("jsonl", "JSON Lines", "数据"),
    ("ndjson", "NDJSON", "数据"),
    ("geojson", "GeoJSON", "数据"),
    ("yaml", "YAML", "数据"),
    ("yml", "YAML", "数据"),
    ("toml", "TOML", "数据"),
    ("xml", "XML", "数据"),
    ("csv", "CSV", "数据"),
    ("tsv", "TSV", "数据"),
    ("ics", "日历 ICS", "数据"),
    ("vcf", "名片 VCF", "数据"),
    ("gpx", "GPS 轨迹 GPX", "数据"),
    ("plist", "Plist", "数据"),
    ("rss", "RSS", "数据"),
    ("atom", "Atom", "数据"),
    ("html", "HTML", "网页"),
    ("htm", "HTML", "网页"),
    ("xhtml", "XHTML", "网页"),
    ("svg", "SVG", "网页"),
    ("css", "CSS", "网页"),
    ("scss", "SCSS", "网页"),
    ("sass", "Sass", "网页"),
    ("less", "Less", "网页"),
    ("vue", "Vue", "网页"),
    ("svelte", "Svelte", "网页"),
    ("js", "JavaScript", "代码"),
    ("mjs", "JavaScript", "代码"),
    ("cjs", "JavaScript", "代码"),
    ("ts", "TypeScript", "代码"),
    ("jsx", "JSX", "代码"),
    ("tsx", "TSX", "代码"),
    ("py", "Python", "代码"),
    ("rs", "Rust", "代码"),
    ("go", "Go", "代码"),
    ("java", "Java", "代码"),
    ("kt", "Kotlin", "代码"),
    ("c", "C", "代码"),
    ("h", "C 头文件", "代码"),
    ("cpp", "C++", "代码"),
    ("hpp", "C++ 头文件", "代码"),
    ("cs", "C#", "代码"),
    ("rb", "Ruby", "代码"),
    ("php", "PHP", "代码"),
    ("swift", "Swift", "代码"),
    ("dart", "Dart", "代码"),
    ("lua", "Lua", "代码"),
    ("r", "R", "代码"),
    ("sql", "SQL", "代码"),
    ("graphql", "GraphQL", "代码"),
    ("proto", "Protobuf", "代码"),
    ("tf", "Terraform", "代码"),
    ("zig", "Zig", "代码"),
    ("sh", "Shell", "脚本"),
    ("bash", "Bash", "脚本"),
    ("zsh", "Zsh", "脚本"),
    ("fish", "Fish", "脚本"),
    ("bat", "批处理", "脚本"),
    ("cmd", "批处理", "脚本"),
    ("ps1", "PowerShell", "脚本"),
    ("ini", "INI", "配置"),
    ("conf", "配置", "配置"),
    ("cfg", "配置", "配置"),
    ("env", "环境变量", "配置"),
    ("properties", "Properties", "配置"),
    ("editorconfig", "EditorConfig", "配置"),
    ("gitignore", "Git Ignore", "配置"),
    ("dockerfile", "Dockerfile", "配置"),
    ("makefile", "Makefile", "配置"),
    ("cmake", "CMake", "配置"),
];

/// 新建文件菜单能选的全部类型（分组与顺序由 FILE_TYPE_TABLE 决定，白名单外的剔除）。
#[tauri::command]
pub fn canvas_file_types() -> Vec<FileTypeOption> {
    FILE_TYPE_TABLE
        .iter()
        .filter(|(ext, _, _)| is_text_ext(ext) || is_markdown_ext(ext) || is_db_ext(ext))
        .map(|(ext, label, group)| FileTypeOption {
            ext: ext.to_string(),
            label: label.to_string(),
            group: group.to_string(),
        })
        .collect()
}

/// 新建一份空 SQLite 数据库：0 字节文件 SQLite 当合法空库，但 sqlite.rs 的
/// open_sqlite 要求首部是「SQLite format 3」才认，所以用 VACUUM 把库页写出来，
/// 建完就是一份标准空库（4096 字节，没有表）。
fn create_empty_sqlite(path: &Path) -> Result<(), String> {
    let conn = rusqlite::Connection::open(path).map_err(|e| format!("建数据库失败：{e}"))?;
    conn.execute_batch("VACUUM;").map_err(|e| format!("建数据库失败：{e}"))?;
    Ok(())
}

/// 新建一个空文件：文件名和拷贝进来的附件同一套逻辑（毫秒时间戳 + 扩展名），
/// 建完返回存储相对路径。文本文件落成空文本、前端直接进画布内编辑；
/// 数据库（.db）落成一份合法空 SQLite 库、text 为 false，前端落卡后进数据库工作台。
#[tauri::command]
pub fn canvas_create_file(
    id: String,
    ext: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<CreatedTextFile, String> {
    let dir = resolve_dir(&state, &id)?;
    let ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    let db = is_db_ext(&ext);
    if !db && !is_text_ext(&ext) && !is_markdown_ext(&ext) {
        return Err(format!(".{ext} 不是可创建的文本格式"));
    }
    let target_dir = dir.join(FILE_DIR);
    fs::create_dir_all(&target_dir).map_err(|e| format!("创建文件目录失败：{e}"))?;
    let path = unique_media_path(&target_dir, &safe_file_ext(&ext));
    if db {
        create_empty_sqlite(&path)?;
    } else {
        fs::write(&path, b"").map_err(|e| format!("建文件失败：{e}"))?;
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "文件名不合法".to_string())?;
    let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    Ok(CreatedTextFile {
        rel: format!("{FILE_DIR}/{name}"),
        name,
        size,
        ext: ext.clone(),
        text: !db,
        markdown: is_markdown_ext(&ext),
    })
}

/// 文本文件块的改名：只改复制进画布的那份（files/ 下），引用态的原文件不动；
/// 扩展名固定沿用，前端只递交主体名。返回新的文件名和相对路径，由前端更新块并落盘。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamedFile {
    pub name: String,
    pub src: String,
}

#[tauri::command]
pub fn canvas_rename_file(
    id: String,
    item_id: String,
    name: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<RenamedFile, String> {
    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    if linked {
        return Err("引用的是原文件，改不了名字；先「复制进画布」再改".to_string());
    }
    let rel = src.replace('\\', "/");
    if !rel.starts_with(&format!("{FILE_DIR}/")) || rel.contains("..") {
        return Err("这块的文件不在画布里".to_string());
    }
    let old_path = dir.join(&rel);
    if !old_path.is_file() {
        return Err("文件已经不在画布目录里了".to_string());
    }
    let ext = old_path
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();

    /* 输入框可能带着扩展名回来：和原扩展名相同就先摘掉，避免 a.md.md */
    let mut stem = name.trim().trim_matches('.').to_string();
    if !ext.is_empty() {
        let suffix = format!(".{ext}");
        if stem.to_lowercase().ends_with(&suffix.to_lowercase()) {
            stem = stem[..stem.len() - suffix.len()]
                .trim()
                .trim_matches('.')
                .to_string();
        }
    }
    if stem.is_empty() {
        return Err("文件名不能为空".to_string());
    }
    if stem.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    }) {
        return Err("文件名里有不能用的字符".to_string());
    }
    if stem.chars().count() > 80 {
        return Err("文件名太长了".to_string());
    }
    let new_name = if ext.is_empty() {
        stem
    } else {
        format!("{stem}.{ext}")
    };
    let new_rel = format!("{FILE_DIR}/{new_name}");
    let new_path = old_path
        .parent()
        .map(|p| p.join(&new_name))
        .ok_or_else(|| "路径不对".to_string())?;
    if new_path == old_path {
        return Ok(RenamedFile {
            name: new_name,
            src: rel,
        });
    }
    if new_path.exists() {
        return Err(format!("已经有叫「{new_name}」的文件了"));
    }
    fs::rename(&old_path, &new_path).map_err(|e| format!("改名失败：{e}"))?;
    Ok(RenamedFile {
        name: new_name,
        src: new_rel,
    })
}

/// 系统文件框选一个文件，不加扩展名过滤（什么格式都收）。取消返回 null。
#[tauri::command]
pub async fn canvas_pick_file(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<FileInfo>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("选择文件")
        .set_parent(&window)
        .blocking_pick_file();
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("无法解析所选文件：{e}"))?;
    describe_file(&path).map(Some)
}

/// 系统文件框选一份 CSV（清单导入用）。取消返回 null。
#[tauri::command]
pub async fn canvas_pick_csv(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("选择 CSV 表格")
        .set_parent(&window)
        .add_filter("CSV 表格", &["csv", "txt"])
        .blocking_pick_file();
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("无法解析所选文件：{e}"))?;
    Ok(Some(path.to_string_lossy().to_string()))
}

/// 拷进画布之后的落点，卡片上的名字和体积都从这里来。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedFile {
    pub rel: String,
    pub name: String,
    pub size: u64,
    pub ext: String,
}

#[tauri::command]
pub fn canvas_import_file(
    id: String,
    path: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<PickedFile, String> {
    let dir = resolve_dir(&state, &id)?;
    import_file(&dir, Path::new(&path))
}

fn import_file(dir: &Path, path: &Path) -> Result<PickedFile, String> {
    let info = describe_file(path)?;
    if info.big {
        return Err("文件较大，请走进度拷贝".to_string());
    }
    let bytes = fs::read(path).map_err(|e| format!("读取文件失败：{e}"))?;
    let ext = safe_file_ext(&info.ext);
    let file_dir = dir.join(FILE_DIR);
    fs::create_dir_all(&file_dir).map_err(|e| format!("创建文件目录失败：{e}"))?;
    let dest = unique_media_path(&file_dir, &ext);
    fs::write(&dest, bytes).map_err(|e| format!("保存文件失败：{e}"))?;
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(PickedFile {
        rel: format!("{FILE_DIR}/{name}"),
        name: info.name,
        size: info.size,
        ext: info.ext,
    })
}

/// 大文件走后台拷贝：进度、取消、半截 .part 一律删掉，全部沿用视频那套。
#[tauri::command]
pub fn canvas_copy_file(
    id: String,
    path: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
    jobs: tauri::State<'_, Arc<VideoCopyJobs>>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let src = PathBuf::from(&path);
    let info = describe_file(&src)?;
    if !info.big {
        return Err("这个体积不用后台拷贝".to_string());
    }
    let file_dir = dir.join(FILE_DIR);
    fs::create_dir_all(&file_dir).map_err(|e| format!("创建文件目录失败：{e}"))?;
    clear_parts(&file_dir);
    let ext = safe_file_ext(&info.ext);
    let dest = unique_media_path(&file_dir, &ext);
    let job = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "文件名不合法".to_string())?;
    let rel = format!("{FILE_DIR}/{job}");
    let flag = jobs.register(&job);
    let jobs = Arc::clone(&*jobs);
    let part = part_path(&dest);
    let total = info.size;
    let name = info.name;
    let thread_job = job.clone();
    std::thread::spawn(move || {
        copy_stream(
            &app,
            &src,
            &part,
            &dest,
            &thread_job,
            &rel,
            &name,
            total,
            &flag,
            "文件",
        );
        jobs.finish(&thread_job);
    });
    Ok(job)
}

/// 复制一块的时候，把源块那份文件原样再拷一份，落进目标画布的同一个子目录，
/// 返回新的相对路径。路径不从嘴里信：只认源画布 items.json 里那条记录。
/// 引用态那块也一样收：src 是用户原文件的绝对路径，从那儿拷进画布，
/// 粘出来的新块从此自己带一份副本，删它不会碰到用户那份原文件。
/// 命令放在 async 上，视频几十 GB 也只是占住一个工作线程，不堵命令线程。
#[tauri::command]
pub async fn canvas_duplicate_media(
    id: String,
    item_id: String,
    to_id: String,
    to_item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<Value, String> {
    let from_dir = resolve_dir(&state, &id)?;
    let to_dir = resolve_dir(&state, &to_id)?;
    let items = read_items(&from_dir)?;
    let item = items
        .as_array()
        .and_then(|list| {
            list.iter()
                .find(|it| it.get("id").and_then(Value::as_str) == Some(item_id.as_str()))
        })
        .ok_or_else(|| "这块已经不在画布上了".to_string())?;
    let (sub, missing) = match item.get("type").and_then(Value::as_str).unwrap_or_default() {
        "image" => (IMAGE_DIR, "图片"),
        "audio" => (AUDIO_DIR, "音频"),
        "video" => (VIDEO_DIR, "视频"),
        "file" | "ebook" | "wxarticle" | "ttarticle" => (FILE_DIR, "文件"),
        _ => return Err("这种块没有副本可拷".to_string()),
    };
    let src_rel = item
        .get("src")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "这块没记文件在哪".to_string())?;
    let linked = item.get("linked").and_then(Value::as_bool) == Some(true);
    let src = media_source_path(&state, &id, src_rel, linked, sub, missing)?;
    let rel = store_copy(&to_dir, &src, sub)?;

    let mut out = json!({ "rel": rel });
    // 公众号 / 头条文章的正文图片外置在 <asset-dir>/<块id>/ 下：
    // 复制文章时连图片目录一起搬一份，新块才能独立打开（否则正文里的图片占位全成死链）
    if let Some(kind) = item.get("type").and_then(Value::as_str) {
        let asset_root = match kind {
            "wxarticle" => Some(WX_ASSET_DIR),
            "ttarticle" => Some(TT_ASSET_DIR),
            _ => None,
        };
        if let Some(asset_root) = asset_root {
            let from_assets = from_dir.join(asset_root).join(&item_id);
            let to_assets = to_dir.join(asset_root).join(&to_item_id);
            if from_assets.is_dir() {
                super::copy_dir_all(&from_assets, &to_assets)?;
            }
        }
    }
    // 视频转出来的那条 AAC 音轨是副本的副本，跟着一起搬，不然粘过去没声音
    if let Some(track) = item
        .get("audioRel")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        let from = copy_source_path(&from_dir, track)?;
        let track_sub = track
            .replace('\\', "/")
            .split('/')
            .next()
            .unwrap_or(AUDIO_DIR)
            .to_string();
        out["audioRel"] = json!(store_copy(&to_dir, &from, &track_sub)?);
    }
    if item.get("type").and_then(Value::as_str) == Some("audio") {
        duplicate_audio_lyrics(&from_dir, &item_id, &to_dir, &to_item_id)?;
    }
    Ok(out)
}

/// 画面块里垫的那张位图：按 src 直接拷一份进目标画布的 images/，回新文件名。
/// 画面块的指令住在 pictures/<块id>.json，items.json 里查不到那张图，所以这条不走
/// canvas_duplicate_media 的「按块 id 从 items.json 认文件」，src 由前端从指令里读出来直给；
/// 抄来的 src 出不了源画布目录（media_path 自己会拦），引用态那条本来就是原文件的绝对路径。
#[tauri::command]
pub async fn canvas_duplicate_picture_image(
    id: String,
    src: String,
    linked: bool,
    to_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let from = media_source_path(&state, &id, &src, linked, IMAGE_DIR, "图片")?;
    let to_dir = resolve_dir(&state, &to_id)?;
    store_copy(&to_dir, &from, IMAGE_DIR)
}

/// 把一份已经在盘上的副本按新名字收进 `<目标画布>/<子目录>/`，返回带目录名的相对路径。
/// 扩展名只收字母数字（名字由我们自己写，别把花样带进新文件），撞名靠 unique_media_path 让号。
fn store_copy(dir: &Path, src: &Path, sub: &str) -> Result<String, String> {
    let target_dir = dir.join(sub);
    fs::create_dir_all(&target_dir).map_err(|e| format!("创建副本目录失败：{e}"))?;
    let ext = src
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    let dest = unique_media_path(&target_dir, &safe_file_ext(&ext));
    fs::copy(src, &dest).map_err(|e| format!("拷贝副本失败：{e}"))?;
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "文件名不合法".to_string())?;
    Ok(format!("{sub}/{name}"))
}

/// 取文件块的可读绝对路径（前端 convertFileSrc 成 asset 地址），顺手开一次读权限。
/// PDF 预览要的是文件本身，走这条比把整本 base64 塞进内存划算。
#[tauri::command]
pub fn canvas_file_url(
    id: String,
    src: String,
    linked: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    media_url(&state, &app, &id, &src, linked, FILE_DIR, "文件")
}

/// 抄 Markdown 正文进笔记块用，编码解不出来就别抄。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileText {
    pub text: String,
    pub encoding: &'static str,
    /// 引用态的块要把这两个记在图元上，写回原文件时才知道还原成什么样子
    pub format: &'static str,
    pub crlf: bool,
}

/// 读 Markdown 正文：只认 .md/.markdown。抄进块里就不再看原文件，引用态则每次现读。
#[tauri::command]
pub fn canvas_file_text(path: String) -> Result<FileText, String> {
    let file = Path::new(&path);
    let ext = file
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    if !is_markdown_ext(&ext) {
        return Err("只有 Markdown 文件能当笔记抄进来".to_string());
    }
    let info = describe_file(file)?;
    if info.size > MAX_TEXT_BYTES {
        return Err(format!("Markdown 太大了（超过 {}MB）", MAX_TEXT_BYTES / 1024 / 1024));
    }
    let bytes = fs::read(file).map_err(|e| format!("读取失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    Ok(FileText {
        encoding: encoding_label(decoded.format),
        format: decoded.format,
        crlf: decoded.crlf,
        text: decoded.text,
    })
}

/// 读一份纯文本（CSV 清单导入用）：编码按 UTF-8/UTF-16/GB18030 自动认。
#[tauri::command]
pub fn canvas_read_text_file(path: String) -> Result<String, String> {
    let file = Path::new(&path);
    let meta = fs::metadata(file).map_err(|e| format!("读不到这个文件：{e}"))?;
    if !meta.is_file() {
        return Err("这个路径不是文件".to_string());
    }
    if meta.len() > 8 * 1024 * 1024 {
        return Err("文件太大了（超过 8MB）".to_string());
    }
    let bytes = fs::read(file).map_err(|e| format!("读取失败：{e}"))?;
    Ok(decode_text(&bytes)?.text)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreview {
    pub text: String,
    pub encoding: &'static str,
    pub size: u64,
    /// 文件比预览上限大，前端据此提示「只看得到开头」
    pub truncated: bool,
}

/// 只读文件开头给卡片当预览，20MB 的日志不至于整个进内存。
/// 引用态 rel 就是原文件绝对路径，画布里没有副本。
#[tauri::command]
pub fn canvas_file_preview(
    id: String,
    rel: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<FilePreview, String> {
    let path = file_source_path(&state, &id, &rel, linked)?;
    let meta = fs::metadata(&path).map_err(|_| "文件不在了".to_string())?;
    let mut file = fs::File::open(&path).map_err(|e| format!("读取失败：{e}"))?;
    let mut bytes = Vec::new();
    Read::by_ref(&mut file)
        .take(PREVIEW_BYTES)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    Ok(FilePreview {
        encoding: encoding_label(decoded.format),
        text: decoded.text,
        size: meta.len(),
        truncated: meta.len() > PREVIEW_BYTES,
    })
}

/// 全屏阅读用的分块读取：按字节区间取正文，长文件不必整份塞进 DOM。
/// offset 是字节位置，length 是本次最多读多少；返回真实读到的长度和文件总大小，
/// 前端据此判断还有没有下一块。UTF-8 尾部切断一个多字节序列由 decode_text 兜住。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTextChunk {
    pub text: String,
    pub offset: u64,
    pub size: u64,
    pub done: bool,
}

#[tauri::command]
pub fn canvas_file_text_chunk(
    id: String,
    rel: String,
    linked: bool,
    offset: u64,
    length: u64,
    state: tauri::State<'_, CanvasState>,
) -> Result<FileTextChunk, String> {
    let path = file_source_path(&state, &id, &rel, linked)?;
    let meta = fs::metadata(&path).map_err(|_| "文件不在了".to_string())?;
    let size = meta.len();
    let from = offset.min(size);
    let want = length.clamp(16 * 1024, 1024 * 1024);
    let mut file = fs::File::open(&path).map_err(|e| format!("读取失败：{e}"))?;
    use std::io::Seek;
    /* 起点先对齐到上一行的开头：offset 常常落在某个汉字的中间，
    从那儿往后读，开头就是残缺的字节序列，decode_text 一嗅探就会
    把整块 UTF-8 当成 GB18030 解，通篇乱码。往前最多回退 4KB 找换行，
    找不到（这行本来就超长）就保持原样，交给尾部的容错。 */
    let mut lead = 0u64;
    if from > 0 {
        let back = from.min(4096);
        file.seek(std::io::SeekFrom::Start(from - back))
            .map_err(|e| format!("定位失败：{e}"))?;
        let mut pre = vec![0u8; back as usize];
        if Read::by_ref(&mut file).read_exact(&mut pre).is_ok() {
            if let Some(at) = pre.iter().rposition(|b| *b == b'\n') {
                lead = back - (at as u64 + 1);
            }
        }
    }
    let start = from + lead;
    file.seek(std::io::SeekFrom::Start(start))
        .map_err(|e| format!("定位失败：{e}"))?;
    let mut bytes = Vec::new();
    Read::by_ref(&mut file)
        .take(want)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取失败：{e}"))?;
    /* 按整行截断：0x0A 不会落在 UTF-8 / GB18030 的多字节序列中间，
    这样每块边界都落在完整字符上，不会在两块接缝处解出乱码。
    找不到换行（一整行超过一块）就退回整段，交给 decode_text 的尾部容错。 */
    let cut = bytes
        .iter()
        .rposition(|b| *b == b'\n')
        .map(|i| i + 1)
        .unwrap_or(bytes.len());
    bytes.truncate(cut);
    let read = bytes.len() as u64;
    let text = if bytes.is_empty() {
        String::new()
    } else {
        /* 编码按整个文件探一次，块内照着解。
        之前是每块自己嗅探：块从半个汉字开头时，UTF-8 解码失败 →
        退到 GB18030 → 而这个分支几乎什么字节都能"解成功"，
        于是整块都变成乱码。小说 txt 里常有上万字不换行的段落，
        靠"对齐到上一个换行"也救不回来。 */
        let decoded = decode_chunk(&bytes, probe_encoding(&path));
        /* 块起点正好落在汉字中间时，开头会多出 1-2 个替换符：那不是内容，抹掉 */
        if start > 0 {
            decoded.trim_start_matches('\u{FFFD}').to_string()
        } else {
            decoded
        }
    };
    Ok(FileTextChunk {
        text,
        offset: start + read,
        size,
        done: start + read >= size,
    })
}

/// 整个文件是什么编码：读头部一小段探一次。块与块之间必须用同一个答案，
/// 否则接缝处会一半正常一半乱码。
fn probe_encoding(path: &Path) -> &'static str {
    let mut head = Vec::new();
    let Ok(mut file) = fs::File::open(path) else {
        return "utf8";
    };
    if Read::by_ref(&mut file)
        .take(8192)
        .read_to_end(&mut head)
        .is_err()
    {
        return "utf8";
    }
    match decode_text(&head) {
        Ok(decoded) => decoded.format,
        Err(_) => "utf8",
    }
}

/// 按已知编码解一块。UTF-8 的块尾可能正好切断一个多字节序列，
/// 用 lossy 收尾比整块失败强——那半个字本来也不该出现在界面上。
fn decode_chunk(bytes: &[u8], format: &str) -> String {
    match format {
        "gb18030" => gb18030_text(bytes)
            .map(|text| text.replace("\r\n", "\n"))
            .unwrap_or_else(|| String::from_utf8_lossy(bytes).replace("\r\n", "\n")),
        "utf16le" | "utf16be" => decode_text(bytes)
            .map(|decoded| decoded.text)
            .unwrap_or_else(|_| String::new()),
        _ => {
            let raw = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
            String::from_utf8_lossy(raw).replace("\r\n", "\n")
        }
    }
}

/// 整篇覆盖用户自己的文件不能一步写：先落到旁边的 .tmp 再换过去。
/// 直接 fs::write 摊在中间崩一次，那份文件就成半截甚至 0 字节了。
pub(super) fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut tmp_name = path
        .file_name()
        .ok_or_else(|| "文件名不合法".to_string())?
        .to_os_string();
    tmp_name.push(".tmp");
    let tmp = path.with_file_name(tmp_name);
    fs::write(&tmp, bytes).map_err(|e| format!("写入失败：{e}"))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("替换文件失败：{e}")
    })?;
    Ok(())
}

/// 从 items.json 里挖出这块「文本文件块」，返回它自己记着的 (路径, 是不是引用)。
/// 读写都只认这一条：前端递个路径进来就能改盘上任何文件，那不行。
fn editable_text_item(dir: &Path, item_id: &str) -> Result<(String, bool), String> {
    let items = read_items(dir)?;
    let item = items
        .as_array()
        .and_then(|list| {
            list.iter()
                .find(|it| it.get("id").and_then(Value::as_str) == Some(item_id))
        })
        .ok_or_else(|| "这块已经不在画布上了".to_string())?;
    let kind = item.get("type").and_then(Value::as_str).unwrap_or("");
    if (kind != "file" && kind != "wxarticle" && kind != "ttarticle")
        || item.get("text").and_then(Value::as_bool) != Some(true)
    {
        return Err("只有文本文件块能这样编辑".to_string());
    }
    let src = item
        .get("src")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "这块没记文件在哪".to_string())?;
    let linked = item.get("linked").and_then(Value::as_bool) == Some(true);
    Ok((src.to_string(), linked))
}

/// 这份文件现在的样子。编辑前拿一次、写回前再拿一次，对不上就是被别的程序动过。
fn file_stamp(path: &Path) -> String {
    fs::metadata(path)
        .map(|meta| format!("{}:{}", file_mtime(path), meta.len()))
        .unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileBody {
    pub text: String,
    pub encoding: &'static str,
    /// 写回时按这两个还原字节形态，跟笔记块那对口径一样
    pub format: &'static str,
    pub crlf: bool,
    pub stamp: String,
}

/// 块内编辑器要的那份正文：整份读，不像预览那样掐头。
/// 超过 4MB 直接拒——这么大一份正文塞进输入框，编辑器本身就先卡死了，
/// 而且改一个字就要重写几 MB，不如让用户去原文件里改。
#[tauri::command]
pub fn canvas_file_body(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<FileBody, String> {
    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    let meta = fs::metadata(&path).map_err(|_| "文件不在了".to_string())?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let limit = if ext == "wxarticle" || ext == "ttarticle" { MAX_WXARTICLE_BYTES } else { MAX_EDIT_BYTES };
    if meta.len() > limit {
        return Err(format!(
            "这份文本超过 {}MB，画布里只读不改，请到原文件里编辑",
            limit / 1024 / 1024
        ));
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    Ok(FileBody {
        stamp: file_stamp(&path),
        text: decoded.text,
        encoding: encoding_label(decoded.format),
        format: decoded.format,
        crlf: decoded.crlf,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteBackResult {
    /// 原文件在编辑期间被别的程序改过：没有直接盖上去，等用户点头
    pub conflict: bool,
    pub size: u64,
    /// 落盘之后这份文件的样子，给下一次保存当基线
    pub stamp: String,
}

/// 文本块写回它自己记着的那份文件。GBK 存的中文文件还按 GB18030 落盘，
/// CRLF 的文件别因为画布改了一次就整篇换行大改。
#[tauri::command]
pub fn canvas_file_write_back(
    id: String,
    item_id: String,
    text: String,
    format: String,
    crlf: bool,
    stamp: String,
    force: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<WriteBackResult, String> {
    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    if !is_text_ext(&ext) {
        return Err("这份文件不在文本白名单里，不往它上面写".to_string());
    }
    let now = file_stamp(&path);
    if !force && !stamp.is_empty() && now != stamp {
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        return Ok(WriteBackResult {
            conflict: true,
            size,
            stamp: now,
        });
    }
    let bytes = encode_text(&text, &format, crlf)?;
    write_bytes_atomic(&path, &bytes)?;
    Ok(WriteBackResult {
        conflict: false,
        size: bytes.len() as u64,
        stamp: file_stamp(&path),
    })
}

pub(super) struct DecodedText {
    pub(super) text: String,
    /// 记的是具体哪一种字节形态（utf8 / utf8bom / gb18030 / utf16le / utf16be），
    /// 写回原文件时照它还原，不能只凭给人看的那个标签。
    pub(super) format: &'static str,
    pub(super) crlf: bool,
}

/// 卡片上给人看的编码名。UTF-8 家族合成一个，正常态前端根本不显示这行。
fn encoding_label(format: &str) -> &'static str {
    match format {
        "gb18030" => "GB18030",
        "utf16le" | "utf16be" => "UTF-16",
        _ => "UTF-8",
    }
}

/// 文本解码：BOM 说了算，没 BOM 先严格 UTF-8，解不动再让系统按 GB18030 解一遍。
/// 两样都对不上就直说，别把乱码当正文塞进块里。
pub(super) fn decode_text(bytes: &[u8]) -> Result<DecodedText, String> {
    if let Some(raw) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16_text(raw, "utf16le", true);
    }
    if let Some(raw) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return utf16_text(raw, "utf16be", false);
    }
    let (raw, format) = match bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        Some(body) => (body, "utf8bom"),
        None => (bytes, "utf8"),
    };
    match String::from_utf8(raw.to_vec()) {
        Ok(text) => Ok(decoded_text(text, format)),
        Err(err) => {
            let up_to = err.utf8_error().valid_up_to();
            /* 预览是掐着字节读的，末尾正好切断一个多字节序列不算编码不对 */
            if raw.len() - up_to <= 3 {
                let text = String::from_utf8_lossy(&raw[..up_to]).into_owned();
                return Ok(decoded_text(text, format));
            }
            match gb18030_text(raw) {
                Some(text) => Ok(decoded_text(text, "gb18030")),
                None => {
                    Err("这个文件不是 UTF-8 也不是 GB18030，先另存为 UTF-8 再拖进来".to_string())
                }
            }
        }
    }
}

fn decoded_text(text: String, format: &'static str) -> DecodedText {
    let crlf = text.contains("\r\n");
    DecodedText {
        text: text.replace("\r\n", "\n"),
        format,
        crlf,
    }
}

/// 写回原文件时把读上来时记下的编码和换行还原回去：
/// GBK 存的中文笔记不该因为画布改了一次就变 UTF-8，CRLF 的文件别整篇换行大改。
pub(super) fn encode_text(text: &str, format: &str, crlf: bool) -> Result<Vec<u8>, String> {
    let normalized = if crlf {
        text.replace('\n', "\r\n")
    } else {
        text.to_string()
    };
    let bytes = match format {
        "utf8bom" => {
            let mut body = vec![0xEF, 0xBB, 0xBF];
            body.extend_from_slice(normalized.as_bytes());
            body
        }
        "gb18030" => gb18030_bytes(&normalized)?,
        "utf16le" => utf16_bytes(&normalized, true),
        "utf16be" => utf16_bytes(&normalized, false),
        _ => normalized.into_bytes(),
    };
    Ok(bytes)
}

fn utf16_bytes(text: &str, little: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() * 2 + 2);
    let bom: [u8; 2] = if little { [0xFF, 0xFE] } else { [0xFE, 0xFF] };
    out.extend_from_slice(&bom);
    for unit in text.encode_utf16() {
        let pair = if little {
            unit.to_le_bytes()
        } else {
            unit.to_be_bytes()
        };
        out.extend_from_slice(&pair);
    }
    out
}

fn utf16_text(raw: &[u8], format: &'static str, little: bool) -> Result<DecodedText, String> {
    let mut units: Vec<u16> = raw
        .chunks_exact(2)
        .map(|pair| {
            if little {
                u16::from_le_bytes([pair[0], pair[1]])
            } else {
                u16::from_be_bytes([pair[0], pair[1]])
            }
        })
        .collect();
    let text = String::from_utf16(&units)
        /* 预览可能正好切断一个代理对，退掉末尾那个落单的高代理再试 */
        .or_else(|_| {
            units.pop();
            String::from_utf16(&units)
        })
        .map_err(|_| "UTF-16 内容解不出来".to_string())?;
    Ok(decoded_text(text, format))
}

/// GB18030 是 Windows 自带的代码页 54936，直接叫系统解，不用为这一个功能带一张几百 KB 的表。
/// 实测 GBK 正文和 GB18030 的四字节生僻字（镈鍳）都能正确解出来；代价是只认 Windows。
#[cfg(target_os = "windows")]
fn gb18030_text(bytes: &[u8]) -> Option<String> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MultiByteToWideChar(
            code_page: u32,
            flags: u32,
            src: *const u8,
            src_len: i32,
            dst: *mut u16,
            dst_len: i32,
        ) -> i32;
    }
    const GB18030: u32 = 54936;
    /* 截断读来的尾巴可能剩半个四字节序列，从后让出最多三个字节再试 */
    for shave in 0..4usize {
        let Some(len) = bytes.len().checked_sub(shave) else {
            continue;
        };
        if len == 0 {
            return None;
        }
        let count = unsafe {
            MultiByteToWideChar(
                GB18030,
                0,
                bytes.as_ptr(),
                len as i32,
                std::ptr::null_mut(),
                0,
            )
        };
        if count <= 0 {
            continue;
        }
        let mut wide = vec![0u16; count as usize];
        let written = unsafe {
            MultiByteToWideChar(
                GB18030,
                0,
                bytes.as_ptr(),
                len as i32,
                wide.as_mut_ptr(),
                count,
            )
        };
        if written <= 0 {
            continue;
        }
        wide.truncate(written as usize);
        return Some(String::from_utf16_lossy(&wide));
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn gb18030_text(_bytes: &[u8]) -> Option<String> {
    None
}

/// 反向走一遍：写回 GB18030 文件时还按 GB18030 落盘，别把用户的中文笔记换成 UTF-8。
/// GB18030 覆盖整个 Unicode，所以这里不存在编不出字的字符。
#[cfg(target_os = "windows")]
fn gb18030_bytes(text: &str) -> Result<Vec<u8>, String> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn WideCharToMultiByte(
            code_page: u32,
            flags: u32,
            src: *const u16,
            src_len: i32,
            dst: *mut u8,
            dst_len: i32,
            default_char: *const u8,
            used_default: *mut i32,
        ) -> i32;
    }
    const GB18030: u32 = 54936;
    let wide: Vec<u16> = text.encode_utf16().collect();
    let need = unsafe {
        WideCharToMultiByte(
            GB18030,
            0,
            wide.as_ptr(),
            wide.len() as i32,
            std::ptr::null_mut(),
            0,
            std::ptr::null(),
            std::ptr::null_mut(),
        )
    };
    if need <= 0 {
        return Err("这份 GB18030 文件写不回去，先另存为 UTF-8 再改".to_string());
    }
    let mut out = vec![0u8; need as usize];
    let written = unsafe {
        WideCharToMultiByte(
            GB18030,
            0,
            wide.as_ptr(),
            wide.len() as i32,
            out.as_mut_ptr(),
            need,
            std::ptr::null(),
            std::ptr::null_mut(),
        )
    };
    if written <= 0 {
        return Err("这份 GB18030 文件写不回去，先另存为 UTF-8 再改".to_string());
    }
    out.truncate(written as usize);
    Ok(out)
}

#[cfg(not(target_os = "windows"))]
fn gb18030_bytes(_text: &str) -> Result<Vec<u8>, String> {
    Err("这份 GB18030 文件写不回去，先另存为 UTF-8 再改".to_string())
}

/// 引用态 rel 就是原文件绝对路径，拷贝态按画布目录下的相对路径找。
pub(super) fn file_source_path(
    state: &CanvasState,
    id: &str,
    rel: &str,
    linked: bool,
) -> Result<PathBuf, String> {
    if linked {
        let path = PathBuf::from(rel);
        if !path.is_file() {
            return Err("原文件不在了".to_string());
        }
        return Ok(path);
    }
    let dir = resolve_dir(state, id)?;
    file_path(&dir, rel)
}

#[tauri::command]
pub fn canvas_reveal_file(
    id: String,
    rel: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    /* 故意不校验「文件还在不在」：副本没了更要带用户去那个文件夹，好让他把东西放回去。 */
    let path = if linked {
        PathBuf::from(rel)
    } else {
        copy_source_path(&resolve_dir(&state, &id)?, &rel)?
    };
    reveal_path(&path);
    Ok(())
}

/// 用系统默认关联程序打开这份文件（画布里的副本，或引用块的原文件）。
/// 路径只从画布 id + rel + linked 解析，前端开不出画布目录以外的东西。
#[tauri::command]
pub fn canvas_open_file(
    id: String,
    rel: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    /* 按 rel 开头的目录（images/audio/video/files）挑校验通道：
    音频/图片/视频副本并不在 files/ 下，用 file_path 会误报「文件路径不合法」。 */
    let path = if linked {
        PathBuf::from(&rel)
    } else {
        copy_source_path(&resolve_dir(&state, &id)?, &rel)?
    };
    if !path.is_file() {
        return Err("文件不在了".to_string());
    }
    open_with_picker(&path)
}

/// 弹出系统的「打开方式」对话框让用户自己挑程序，而不是直接用默认关联程序。
/// Windows 经独立 cmd 进程的 start 拉起 rundll32，避免系统对话框继承 Tauri
/// 的窗口/COM 上下文后在真实鼠标点击时退回 E_INVALIDARG。
#[cfg(target_os = "windows")]
fn open_with_picker(path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let script = concat!(
        "$ErrorActionPreference = 'Stop'; ",
        "$path = $env:INSPACE_OPEN_WITH_PATH; ",
        "$shell = New-Object -ComObject Shell.Application; ",
        "$folder = $shell.Namespace([IO.Path]::GetDirectoryName($path)); ",
        "$item = $folder.ParseName([IO.Path]::GetFileName($path)); ",
        "if (-not $item) { throw '文件不在' }; ",
        "$item.InvokeVerb('openas')"
    );
    std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            script,
        ])
        .env("INSPACE_OPEN_WITH_PATH", path)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("打不开这个文件：{error}"))
}

#[cfg(not(target_os = "windows"))]
fn open_with_picker(path: &Path) -> Result<(), String> {
    open::that(path).map_err(|e| format!("打不开这个文件：{e}"))
}

/// 引用块只断链接，原文件是用户自己的东西，不动它一根手指。
#[tauri::command]
pub fn canvas_delete_file(
    id: String,
    rel: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    if linked {
        return Ok(());
    }
    let dir = resolve_dir(&state, &id)?;
    let path = file_path(&dir, &rel)?;
    recycle_path(&path).map_err(|e| format!("删除文件失败：{e}"))
}

/// 块指向的那份文件还在吗，拷贝态和引用态都问；不在了前端就把整块换成丢文件卡。
#[tauri::command]
pub fn canvas_file_exists(
    id: String,
    rel: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> bool {
    if linked {
        return PathBuf::from(&rel).is_file();
    }
    match resolve_dir(&state, &id) {
        Ok(dir) => copy_source_path(&dir, &rel).is_ok(),
        Err(_) => false,
    }
}

/// 书往画布上放之前先整本预读一遍目录：DRM、KF8 这类读不了的在这里就报错，
/// 免得用户先拷了 20MB 再发现打不开。
#[tauri::command]
pub async fn canvas_ebook_info(path: String) -> Result<crate::ebook::Book, String> {
    crate::ebook::open(Path::new(&path))
}

/// 重开画布时只想拿目录，不重新弹一次「这书多大」：直接按块记的路径读。
#[tauri::command]
pub async fn canvas_ebook_toc(
    id: String,
    rel: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<crate::ebook::Book, String> {
    let path = file_source_path(&state, &id, &rel, linked)?;
    crate::ebook::open(&path)
}

#[tauri::command]
pub async fn canvas_ebook_chapter(
    id: String,
    rel: String,
    linked: bool,
    index: usize,
    state: tauri::State<'_, CanvasState>,
) -> Result<crate::ebook::Chapter, String> {
    let path = file_source_path(&state, &id, &rel, linked)?;
    crate::ebook::chapter(&path, index)
}

/// 引用态的笔记块写回原 .md。路径不从嘴裡信：只认 items.json 里确实记着
/// 「这块是引用、原文件是哪份」的那一条，免得前端递个路径就能写盘上任何文件。
#[tauri::command]
pub fn canvas_note_write_back(
    id: String,
    item_id: String,
    text: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let items = read_items(&dir)?;
    let item = items
        .as_array()
        .and_then(|list| {
            list.iter()
                .find(|it| it.get("id").and_then(Value::as_str) == Some(item_id.as_str()))
        })
        .ok_or_else(|| "这块已经不在画布上了".to_string())?;
    let is_linked_note = item.get("type").and_then(Value::as_str) == Some("note")
        && item.get("linked").and_then(Value::as_bool) == Some(true);
    if !is_linked_note {
        return Err("只有引用原文件的笔记块能写回去".to_string());
    }
    let path = item
        .get("path")
        .and_then(Value::as_str)
        .ok_or_else(|| "这块没记原文件在哪".to_string())?;
    let file = Path::new(path);
    let ext = file
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    if !is_markdown_ext(&ext) {
        return Err("引用写回只认 Markdown 文件".to_string());
    }
    if !file.is_file() {
        return Err("原文件不在了，先另存一份再改".to_string());
    }
    let format = item
        .get("sourceFormat")
        .and_then(Value::as_str)
        .unwrap_or("utf8");
    let crlf = item
        .get("sourceCrlf")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let bytes = encode_text(&text, format, crlf)?;
    write_bytes_atomic(file, &bytes)
}

// ---------- 封面缓存 ----------

/// 封面存在画布目录的 covers/ 下，和 items.json 一起被打进 .inspace 包：
/// 换台机器导入进来，书架还是那些封面，不用把每本 EPUB 重新解一遍。
/// 目录名带点会让 Windows 资源管理器当成隐藏项，这里不用点前缀，就叫 covers。
pub(super) const COVER_DIR: &str = "covers";
/// 单张封面最多留这么大：超过的基本是整页扫描件，塞进画布目录不划算
const COVER_MAX_BYTES: usize = 8 * 1024 * 1024;
/// 缩略图最长边：卡片本身撑死三四百像素，存原图纯粹是浪费
const COVER_MAX_SIDE: u32 = 560;

#[derive(serde::Serialize)]
pub struct CoverMeta {
    pub key: String,
    pub title: String,
    pub author: String,
}

/// 只收平坦的文件名：前端给什么都不能变成目录穿越，也不能覆盖 covers/ 之外的东西
pub(super) fn cover_name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 96
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
}

pub(super) fn cover_dir_of(dir: &Path) -> Result<PathBuf, String> {
    let covers = dir.join(COVER_DIR);
    fs::create_dir_all(&covers).map_err(|e| format!("建封面目录失败：{e}"))?;
    Ok(covers)
}

/// 先写临时文件再改名：写到一半断了也不会在画布目录里留半张图
fn write_cover_bytes(covers: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    let tmp = covers.join(format!(".tmp-{name}"));
    fs::write(&tmp, bytes).map_err(|e| format!("写封面失败：{e}"))?;
    let target = covers.join(name);
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存封面失败：{e}")
    })
}

/// 缩到最长边 COVER_MAX_SIDE 再存 JPEG：1200×1800 的封面从 800KB 掉到 60KB 左右
fn shrink_to_jpeg(bytes: &[u8]) -> Option<Vec<u8>> {
    let img = image::load_from_memory(bytes).ok()?;
    let thumb = img.thumbnail(COVER_MAX_SIDE, COVER_MAX_SIDE);
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    thumb.write_to(&mut cursor, image::ImageFormat::Jpeg).ok()?;
    Some(out)
}

fn mime_ext(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "image/svg+xml" => "svg",
        _ => "jpg",
    }
}

/// 从 EPUB 里抽封面并存成缩略图。返回的 key 要让前端记到块上，
/// 下次进画布直接按 key 取文件，不重新解包。
#[tauri::command]
pub fn canvas_cover_epub(
    id: String,
    rel: String,
    linked: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<CoverMeta>, String> {
    let path = file_source_path(&state, &id, &rel, linked)?;
    let Some(cover) = crate::ebook::cover(&path)? else {
        return Ok(None);
    };
    let dir = resolve_dir(&state, &id)?;
    let covers = cover_dir_of(&dir)?;

    /* 名字里混进源文件的大小和修改时间：书换版本时封面自动换新，
    老图片变成孤儿，下次开画布被 prune 收走 */
    let stamp = fs::metadata(&path).ok();
    let size = stamp.as_ref().map(|m| m.len()).unwrap_or(0);
    let mtime = stamp
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    {
        use std::hash::Hash;
        rel.hash(&mut hasher);
        size.hash(&mut hasher);
        mtime.hash(&mut hasher);
    }
    let tag = {
        use std::hash::Hasher as _;
        hasher.finish()
    };

    /* 能解码就转 JPEG；webp/gif 这类 image crate 不支持的，原样落盘，
    浏览器自己会显示——总比干脆没有封面强 */
    let (key, body) = match shrink_to_jpeg(&cover.bytes) {
        Some(jpeg) => (format!("e{tag:016x}.jpg"), jpeg),
        None => (
            format!("e{tag:016x}.{}", mime_ext(&cover.mime)),
            cover.bytes.clone(),
        ),
    };
    if body.len() > COVER_MAX_BYTES {
        return Ok(None);
    }
    write_cover_bytes(&covers, &key, &body)?;

    /* 书名作者顺带带回去，前端就不必为了这两行字再解一次书 */
    let (title, author) = match crate::ebook::open(&path) {
        Ok(book) => (book.title, book.author),
        Err(_) => (String::new(), String::new()),
    };
    Ok(Some(CoverMeta { key, title, author }))
}

/// 把一份图片字节缩成缩略图写进画布 covers/，返回封面 key。
fn save_cover_bytes(covers: &Path, item: &str, bytes: &[u8]) -> Result<String, String> {
    let jpeg =
        shrink_to_jpeg(bytes).ok_or_else(|| "这张图解不出来，换 JPG/PNG 试试".to_string())?;
    if jpeg.len() > COVER_MAX_BYTES {
        return Err("这张图太大了，换个尺寸小一点的".to_string());
    }
    let safe = item
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(12)
        .collect::<String>();
    let key = format!(
        "custom-{}-{}.jpg",
        if safe.is_empty() { "item" } else { &safe },
        now_ms()
    );
    write_cover_bytes(covers, &key, &jpeg)?;
    Ok(key)
}

/// 自定义封面：用户挑一张本地图片，后端读进来缩成缩略图存进画布 covers/。
///
/// 不走 asset 协议：图片可能是任意路径（不在资源协议范围内），
/// 交给 Rust 读字节再缩图，前端只拿 key，和图块、书封同一套落盘方式。
#[tauri::command]
pub fn canvas_cover_from_path(
    id: String,
    path: String,
    item: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let covers = cover_dir_of(&dir)?;
    let bytes = fs::read(&path).map_err(|e| format!("读不到这张图：{e}"))?;
    save_cover_bytes(&covers, &item, &bytes)
}

/// 用画布自己的图片当封面：原图已经由 importCanvasImage 拷进 images/，
/// 这里从那份副本缩封面。导出的 .inspace 里原图和缩略图都在，
/// 换台机器打开也不依赖当初那张外部文件。
#[tauri::command]
pub fn canvas_cover_from_image(
    id: String,
    item: String,
    src: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let path = image_path(&dir, &src)?;
    let bytes = fs::read(&path).map_err(|e| format!("读不到画布里的图片：{e}"))?;
    let covers = cover_dir_of(&dir)?;
    save_cover_bytes(&covers, &item, &bytes)
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// 前端自己画好的封面（PDF 首页、文字封面）：data URL 进来，缩略图存盘。
#[tauri::command]
pub fn canvas_cover_put(
    id: String,
    key: String,
    data: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    if !cover_name_ok(&key) {
        return Err("封面文件名不对".to_string());
    }
    let (_head, payload) = data
        .split_once(',')
        .ok_or_else(|| "封面数据不完整".to_string())?;
    let bytes = BASE64
        .decode(payload.as_bytes())
        .map_err(|e| format!("封面数据解不开：{e}"))?;
    if bytes.len() > COVER_MAX_BYTES {
        return Err("封面太大了".to_string());
    }
    let dir = resolve_dir(&state, &id)?;
    let covers = cover_dir_of(&dir)?;
    write_cover_bytes(&covers, &key, &bytes)?;
    Ok(key)
}

/// 删掉一张不再被引用的封面。一块只留一张，换封面时旧的那张立刻收掉，
/// 不用等 prune 攒够一轮。文件本来就不在也算成功。
#[tauri::command]
pub fn canvas_cover_remove(
    id: String,
    key: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    if !cover_name_ok(&key) {
        return Err("封面文件名不对".to_string());
    }
    let dir = resolve_dir(&state, &id)?;
    let path = dir.join(COVER_DIR).join(&key);
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("删封面失败：{error}")),
    }
}

/// 封面文件在磁盘上的绝对路径；前端把它换成 asset 地址直接当 img.src
#[tauri::command]
pub fn canvas_cover_path(
    id: String,
    key: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    if !cover_name_ok(&key) {
        return Err("封面文件名不对".to_string());
    }
    let dir = resolve_dir(&state, &id)?;
    let path = dir.join(COVER_DIR).join(&key);
    if !path.is_file() {
        return Err("封面还没生成".to_string());
    }
    Ok(path.to_string_lossy().to_string())
}

/// 导出用：把封面读成 data URL。
/// 封面住在 covers/ 里，走不了「图片只认 images/」那条路；而 asset 地址是跨源的，
/// 塞进导出用的 SVG 会被浏览器丢掉——视频卡导出后就只剩一块黑底。
#[tauri::command]
pub fn canvas_cover_data(
    id: String,
    key: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    if !cover_name_ok(&key) {
        return Err("封面文件名不对".to_string());
    }
    let dir = resolve_dir(&state, &id)?;
    let path = dir.join(COVER_DIR).join(&key);
    if !path.is_file() {
        return Err("封面还没生成".to_string());
    }
    image_data_url(&path, "封面不在了")
}

/// 清孤儿：只保留 items.json 里还认的那几个 key。
/// 至少留 50 张才动手，避免每开一次画布都扫一遍目录。
#[tauri::command]
pub fn canvas_cover_prune(
    id: String,
    keep: Vec<String>,
    state: tauri::State<'_, CanvasState>,
) -> Result<usize, String> {
    let dir = resolve_dir(&state, &id)?;
    let covers = dir.join(COVER_DIR);
    if !covers.is_dir() {
        return Ok(0);
    }
    let keep: std::collections::HashSet<&str> = keep.iter().map(|s| s.as_str()).collect();
    let mut seen = 0usize;
    let mut doomed: Vec<PathBuf> = Vec::new();
    let entries = fs::read_dir(&covers).map_err(|e| format!("读封面目录失败：{e}"))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(".tmp-") {
            doomed.push(entry.path());
            continue;
        }
        seen += 1;
        if !keep.contains(name.as_str()) {
            doomed.push(entry.path());
        }
    }
    if seen <= 50 {
        return Ok(0);
    }
    let mut removed = 0usize;
    for path in doomed {
        if fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

// ---------- 公众号文章：正文 JSON 与图片分离 ----------
//
// .wxarticle 里只存 {version,title,blocks} 的 JSON；块 html 里的内联 data:image
// 落盘前拆成 <画布>/wx-assets/<块id>/<文件名> 图片文件，html 里换成 wxasset:// 占位。
// 这样 80 多 MB 的长图文，文件本身只剩几百 KB，每次保存不再搬几十 MB 过 IPC / 写盘；
// 前端打开时再把图片还原成 data URL，编辑、预览、复制仍是一份自包含 html。
// 旧文件（图片还内联在 JSON 里）读到时会自动拆一次并把 JSON 改小。

const WX_ASSET_DIR: &str = "wx-assets";
pub(super) const WX_ASSET_PREFIX: &str = "wxasset://";
/* 头条文章与公众号同一套「正文 JSON + 图片外置」方案，资源目录/占位前缀各用各的，
   互不干扰；文件名沿用 wx 的老标识只是历史包袱，tt 这边严格按 ext 选目录与前缀。 */
const TT_ASSET_DIR: &str = "tt-assets";
pub(super) const TT_ASSET_PREFIX: &str = "ttasset://";

fn article_asset_root(ext: &str) -> &'static str {
    if ext == "ttarticle" {
        TT_ASSET_DIR
    } else {
        WX_ASSET_DIR
    }
}

/// data:image/<subtype> 的 subtype -> 文件扩展名
fn asset_ext_for_subtype(subtype: &str) -> Option<&'static str> {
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

/// 图片文件扩展名 -> 还原 data URL 用的 mime
fn asset_mime_for_ext(ext: &str) -> &'static str {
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

fn article_asset_dir(dir: &Path, item_id: &str, ext: &str) -> Result<PathBuf, String> {
    if item_id.is_empty()
        || item_id.len() > 64
        || !item_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("块 id 不合法".to_string());
    }
    Ok(dir.join(article_asset_root(ext)).join(item_id))
}

fn wx_asset_dir(dir: &Path, item_id: &str) -> Result<PathBuf, String> {
    article_asset_dir(dir, item_id, "wxarticle")
}

fn tt_asset_dir(dir: &Path, item_id: &str) -> Result<PathBuf, String> {
    article_asset_dir(dir, item_id, "ttarticle")
}

/// 把文本里的 data:image/...;base64,... 拆成文件，原地换成 wxasset://<文件名> 占位。
/// 返回 (替换后的文本, 拆出来的图片张数)。
fn split_data_urls_to_files(text: &str, asset_dir: &Path, prefix: &str) -> Result<(String, usize), String> {
    let marker = "data:image/";
    if !text.contains(marker) {
        return Ok((text.to_string(), 0));
    }
    fs::create_dir_all(asset_dir).map_err(|e| format!("创建文章图片目录失败：{e}"))?;
    let mut out = String::with_capacity(text.len());
    let mut seen: HashMap<String, String> = HashMap::new();
    let mut files = 0usize;
    let mut i = 0usize;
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
        let ext = asset_ext_for_subtype(subtype).filter(|_| payload.len() >= 4);
        let Some(ext) = ext else {
            out.push_str(&text[start..payload_end]);
            i = payload_end;
            continue;
        };
        let name = if let Some(existing) = seen.get(payload) {
            existing.clone()
        } else {
            match BASE64.decode(payload) {
                Ok(bytes) if !bytes.is_empty() => {
                    let n = format!("img_{}.{}", files, ext);
                    fs::write(asset_dir.join(&n), &bytes)
                        .map_err(|e| format!("保存文章图片失败：{e}"))?;
                    files += 1;
                    seen.insert(payload.to_string(), n.clone());
                    n
                }
                _ => {
                    out.push_str(&text[start..payload_end]);
                    i = payload_end;
                    continue;
                }
            }
        };
        out.push_str(prefix);
        out.push_str(&name);
        i = payload_end;
    }
    out.push_str(&text[i..]);
    Ok((out, files))
}

/// 打开公众号文章：读 .wxarticle。旧文件里图片还内联在 JSON 里的话，顺手拆成图片文件
/// 并把 JSON 改小落盘（只此一次），返回给前端的已经是带占位的小 JSON。
#[tauri::command]
pub fn wx_article_read(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<FileBody, String> {
    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    let meta = fs::metadata(&path).map_err(|_| "文件不在了".to_string())?;
    if meta.len() > MAX_WXARTICLE_BYTES {
        return Err(format!(
            "这份文章超过 {}MB，太大了打不开",
            MAX_WXARTICLE_BYTES / 1024 / 1024
        ));
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    let format = decoded.format;
    let crlf = decoded.crlf;
    let mut text = decoded.text;
    if text.contains("data:image/") {
        let asset_dir = wx_asset_dir(&dir, &item_id)?;
        let (small, n) = split_data_urls_to_files(&text, &asset_dir, WX_ASSET_PREFIX)?;
        if n > 0 {
            let out_bytes = encode_text(&small, format, crlf)?;
            write_bytes_atomic(&path, &out_bytes)?;
            text = small;
        }
    }
    Ok(FileBody {
        stamp: file_stamp(&path),
        text,
        encoding: encoding_label(format),
        format,
        crlf,
    })
}

/// 读出这篇文章的全部图片文件：占位（wxasset://<名>）-> data URL
#[tauri::command]
pub fn wx_article_assets(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<HashMap<String, String>, String> {
    let dir = resolve_dir(&state, &id)?;
    let _ = editable_text_item(&dir, &item_id)?;
    let asset_dir = wx_asset_dir(&dir, &item_id)?;
    let mut out: HashMap<String, String> = HashMap::new();
    let Ok(entries) = fs::read_dir(&asset_dir) else {
        return Ok(out);
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Ok(bytes) = fs::read(&p) else {
            continue;
        };
        if bytes.is_empty() {
            continue;
        }
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("png");
        out.insert(
            format!("{WX_ASSET_PREFIX}{name}"),
            format!("data:{};base64,{}", asset_mime_for_ext(ext), BASE64.encode(&bytes)),
        );
    }
    Ok(out)
}

/// 保存公众号文章：text 是带 wxasset 占位的小 JSON；assets 是这次新增的图片
/// （占位 -> data URL），只写新文件；旧图片文件按 text 里是否还引用做一次回收。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn wx_article_save(
    id: String,
    item_id: String,
    text: String,
    assets: HashMap<String, String>,
    format: String,
    crlf: bool,
    stamp: String,
    force: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<WriteBackResult, String> {
    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "wxarticle" {
        return Err("只能写公众号文章文件".to_string());
    }
    let now = file_stamp(&path);
    if !force && !stamp.is_empty() && now != stamp {
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        return Ok(WriteBackResult {
            conflict: true,
            size,
            stamp: now,
        });
    }
    let asset_dir = wx_asset_dir(&dir, &item_id)?;
    let mut text = text;
    /* 兜底：调用方还给的是内联图片的大 JSON（老前端 / 别的入口），这里自己拆一遍 */
    if text.contains("data:image/") {
        let (small, _) = split_data_urls_to_files(&text, &asset_dir, WX_ASSET_PREFIX)?;
        text = small;
    }
    if !assets.is_empty() {
        fs::create_dir_all(&asset_dir).map_err(|e| format!("创建文章图片目录失败：{e}"))?;
        for (token, data_url) in &assets {
            let Some(name) = token.strip_prefix(WX_ASSET_PREFIX) else {
                continue;
            };
            let ok_name = !name.is_empty()
                && name.len() <= 120
                && !name.contains("..")
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-');
            if !ok_name {
                continue;
            }
            let Some((meta_part, payload)) = data_url.split_once(',') else {
                continue;
            };
            if !meta_part.starts_with("data:image/") || !meta_part.ends_with(";base64") {
                continue;
            }
            if let Ok(bytes) = BASE64.decode(payload.trim()) {
                if !bytes.is_empty() {
                    fs::write(asset_dir.join(name), &bytes)
                        .map_err(|e| format!("保存文章图片失败：{e}"))?;
                }
            }
        }
    }
    let bytes = encode_text(&text, &format, crlf)?;
    write_bytes_atomic(&path, &bytes)?;
    /* 回收已经没有块引用的图片文件（删块 / 换图之后） */
    if let Ok(entries) = fs::read_dir(&asset_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !text.contains(&format!("{WX_ASSET_PREFIX}{name}")) {
                let _ = fs::remove_file(&p);
            }
        }
    }
    Ok(WriteBackResult {
        conflict: false,
        size: bytes.len() as u64,
        stamp: file_stamp(&path),
    })
}

// ---------- 导出公众号文章：HTML 源码 + 原图文件（GIF 保持 GIF） ----------
// 用户把导出的 .html 源码粘进公众号草稿，图片在编辑器里一张张手动上传。
// 图片全部以原格式写到 images/ 下，绝不重编码，GIF 动图原样保留。

/// 从一段 html 里收集图片：wxasset:// 占位从 wx-assets 目录取原文件，
/// data:image/...;base64 则解码成原文件。返回 (替换成相对路径的 html, 写出的图片数)。
fn export_html_images(
    html: &str,
    asset_dir: &Path,
    img_dir: &Path,
    seen: &mut HashMap<String, String>,
    counter: &mut usize,
) -> Result<String, String> {
    let mut out = String::with_capacity(html.len());
    let mut i = 0usize;
    loop {
        let a = html[i..].find(WX_ASSET_PREFIX).map(|p| i + p);
        let b = html[i..].find("data:image/").map(|p| i + p);
        let (start, is_asset) = match (a, b) {
            (Some(x), Some(y)) => if x <= y { (x, true) } else { (y, false) },
            (Some(x), None) => (x, true),
            (None, Some(y)) => (y, false),
            (None, None) => break,
        };
        out.push_str(&html[i..start]);
        let (token, end, bytes, ext): (String, usize, Vec<u8>, String) = if is_asset {
            let after = start + WX_ASSET_PREFIX.len();
            let mut end = after;
            for (off, ch) in html[after..].char_indices() {
                if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' || ch == '/' {
                    end = after + off + ch.len_utf8();
                } else {
                    break;
                }
            }
            let name = &html[after..end];
            let token = format!("{WX_ASSET_PREFIX}{name}");
            let file = name.split('/').last().unwrap_or("");
            let ext = Path::new(file)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("png")
                .to_string();
            let bytes = fs::read(asset_dir.join(file)).unwrap_or_default();
            (token, end, bytes, ext)
        } else {
            let after = start + "data:image/".len();
            let semi = html[after..].find(';').map(|p| after + p);
            let Some(semi) = semi else {
                out.push_str("data:image/");
                i = after;
                continue;
            };
            let subtype = &html[after..semi];
            if !html[semi..].starts_with(";base64,") {
                out.push_str(&html[start..semi]);
                i = semi;
                continue;
            }
            let payload_start = semi + ";base64,".len();
            let mut end = payload_start;
            for (off, ch) in html[payload_start..].char_indices() {
                if ch.is_ascii_alphanumeric() || ch == '+' || ch == '/' || ch == '=' {
                    end = payload_start + off + ch.len_utf8();
                } else {
                    break;
                }
            }
            let ext = asset_ext_for_subtype(subtype).unwrap_or("png").to_string();
            let bytes = BASE64.decode(&html[payload_start..end]).unwrap_or_default();
            (html[start..end].to_string(), end, bytes, ext)
        };
        let name = if let Some(existing) = seen.get(&token) {
            existing.clone()
        } else {
            *counter += 1;
            let n = format!("{}.{}", counter, ext);
            if !bytes.is_empty() {
                fs::write(img_dir.join(&n), &bytes)
                    .map_err(|e| format!("写出图片失败：{e}"))?;
            }
            seen.insert(token, n.clone());
            n
        };
        out.push_str("images/");
        out.push_str(&name);
        i = end;
    }
    out.push_str(&html[i..]);
    Ok(out)
}

/// 导出用的 index.html 模板：顶部一个复制按钮，点击把正文（图片换成占位标记）
/// 作为渲染结果复制进剪贴板，粘到公众号就是排版好的正文。
const WX_EXPORT_HTML_TEMPLATE: &str = r##"<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>__TITLE__</title>
<style>
body { max-width:677px; margin:0 auto; padding:20px; font-family:system-ui,sans-serif; line-height:1.75; }
.wxa-copy-bar { position:sticky; top:0; z-index:9; padding:12px; margin-bottom:16px; background:#f5f5f5; border:1px solid #ddd; border-radius:8px; }
.wxa-copy-btn { padding:8px 16px; font-size:14px; cursor:pointer; border:1px solid #25677c; border-radius:6px; background:#25677c; color:#fff; }
.wxa-copy-tip { margin-left:10px; color:#888; font-size:12px; }
</style>
</head>
<body>
<div class="wxa-copy-bar">
<button type="button" class="wxa-copy-btn" id="wxaCopy">复制正文</button>
<span class="wxa-copy-tip" id="wxaTip">复制后到公众号正文 Ctrl+V，图片位置显示占位标记，对照 images 文件夹手动上传</span>
</div>
<div id="wxaArticle">
__BODY__
</div>
<script>
document.getElementById('wxaCopy').addEventListener('click', function () {
  var src = document.getElementById('wxaArticle');
  var box = src.cloneNode(true);
  var seen = {}, n = 0;
  var imgs = box.querySelectorAll('img');
  for (var i = 0; i < imgs.length; i++) {
    var img = imgs[i];
    var key = img.getAttribute('src') || '';
    var label = seen[key];
    if (!label) { n++; label = '【图片' + n + '】'; seen[key] = label; }
    var mark = document.createElement('span');
    mark.textContent = label;
    mark.style.cssText = 'color:#c0392b;background:#fff3cd;padding:2px 6px;border:1px dashed #c0392b;font-size:13px;';
    img.parentNode.replaceChild(mark, img);
  }
  document.body.appendChild(box);
  box.style.cssText = 'position:fixed;left:0;top:0;width:677px;z-index:-1;pointer-events:none;background:#fff';
  var range = document.createRange();
  range.selectNodeContents(box);
  var sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);
  var ok = false;
  try { ok = document.execCommand('copy'); } catch (e) {}
  sel.removeAllRanges(); box.remove();
  document.getElementById('wxaTip').textContent = ok ? '已复制 · 去公众号 Ctrl+V' : '复制失败，请手动全选正文复制';
});
</script>
</body>
</html>"##;

/// 删除公众号文章块时，把它外置的图片目录一起收掉（进回收站，可恢复）。
/// 图片目录按块 id 隔离，只属于这一块，块没了就没人再用。
#[tauri::command]
pub fn wx_article_delete_assets(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let assets = wx_asset_dir(&dir, &item_id)?;
    if assets.is_dir() {
        recycle_path(&assets).map_err(|e| format!("删除文章图片失败：{e}"))?;
    }
    Ok(())
}


// ---------- 头条文章：与公众号同一套「正文 JSON + 图片外置」，资源目录/占位前缀各自独立 ----------

#[tauri::command]
pub fn tt_article_read(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<FileBody, String> {
    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    let actual_ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if actual_ext != "ttarticle" {
        return Err("只能读取头条文章文件".to_string());
    }
    let meta = fs::metadata(&path).map_err(|_| "文件不在了".to_string())?;
    if meta.len() > MAX_WXARTICLE_BYTES {
        return Err(format!(
            "这份文章超过 {}MB，太大了打不开",
            MAX_WXARTICLE_BYTES / 1024 / 1024
        ));
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    let format = decoded.format;
    let crlf = decoded.crlf;
    let mut text = decoded.text;
    if text.contains("data:image/") {
        let asset_dir = tt_asset_dir(&dir, &item_id)?;
        let (small, n) = split_data_urls_to_files(&text, &asset_dir, TT_ASSET_PREFIX)?;
        if n > 0 {
            let out_bytes = encode_text(&small, format, crlf)?;
            write_bytes_atomic(&path, &out_bytes)?;
            text = small;
        }
    }
    Ok(FileBody {
        stamp: file_stamp(&path),
        text,
        encoding: encoding_label(format),
        format,
        crlf,
    })
}

#[tauri::command]
pub fn tt_article_assets(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<HashMap<String, String>, String> {
    let dir = resolve_dir(&state, &id)?;
    let _ = editable_text_item(&dir, &item_id)?;
    let asset_dir = tt_asset_dir(&dir, &item_id)?;
    let mut out: HashMap<String, String> = HashMap::new();
    let Ok(entries) = fs::read_dir(&asset_dir) else {
        return Ok(out);
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Ok(bytes) = fs::read(&p) else {
            continue;
        };
        if bytes.is_empty() {
            continue;
        }
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("png");
        out.insert(
            format!("{TT_ASSET_PREFIX}{name}"),
            format!("data:{};base64,{}", asset_mime_for_ext(ext), BASE64.encode(&bytes)),
        );
    }
    Ok(out)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn tt_article_save(
    id: String,
    item_id: String,
    text: String,
    assets: HashMap<String, String>,
    format: String,
    crlf: bool,
    stamp: String,
    force: bool,
    state: tauri::State<'_, CanvasState>,
) -> Result<WriteBackResult, String> {
    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "ttarticle" {
        return Err("只能写头条文章文件".to_string());
    }
    let now = file_stamp(&path);
    if !force && !stamp.is_empty() && now != stamp {
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        return Ok(WriteBackResult {
            conflict: true,
            size,
            stamp: now,
        });
    }
    let asset_dir = tt_asset_dir(&dir, &item_id)?;
    let mut text = text;
    /* 兜底：调用方还给的是内联图片的大 JSON（老前端 / 别的入口），这里自己拆一遍 */
    if text.contains("data:image/") {
        let (small, _) = split_data_urls_to_files(&text, &asset_dir, TT_ASSET_PREFIX)?;
        text = small;
    }
    if !assets.is_empty() {
        fs::create_dir_all(&asset_dir).map_err(|e| format!("创建文章图片目录失败：{e}"))?;
        for (token, data_url) in &assets {
            let Some(name) = token.strip_prefix(TT_ASSET_PREFIX) else {
                continue;
            };
            let ok_name = !name.is_empty()
                && name.len() <= 120
                && !name.contains("..")
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-');
            if !ok_name {
                continue;
            }
            let Some((meta_part, payload)) = data_url.split_once(',') else {
                continue;
            };
            if !meta_part.starts_with("data:image/") || !meta_part.ends_with(";base64") {
                continue;
            }
            if let Ok(bytes) = BASE64.decode(payload.trim()) {
                if !bytes.is_empty() {
                    fs::write(asset_dir.join(name), &bytes)
                        .map_err(|e| format!("保存文章图片失败：{e}"))?;
                }
            }
        }
    }
    let bytes = encode_text(&text, &format, crlf)?;
    write_bytes_atomic(&path, &bytes)?;
    /* 回收已经没有块引用的图片文件（删块 / 换图之后） */
    if let Ok(entries) = fs::read_dir(&asset_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !text.contains(&format!("{TT_ASSET_PREFIX}{name}")) {
                let _ = fs::remove_file(&p);
            }
        }
    }
    Ok(WriteBackResult {
        conflict: false,
        size: bytes.len() as u64,
        stamp: file_stamp(&path),
    })
}

#[tauri::command]
pub fn tt_article_delete_assets(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let assets = tt_asset_dir(&dir, &item_id)?;
    if assets.is_dir() {
        recycle_path(&assets).map_err(|e| format!("删除文章图片失败：{e}"))?;
    }
    Ok(())
}

/// 导出用的 index.html 模板：顶部按钮复制正文（含内嵌图片），下面保留标题/扩展链接提示。
const TT_EXPORT_HTML_TEMPLATE: &str = r##"<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>__TITLE__</title>
<style>
body { max-width:660px; margin:0 auto; padding:20px 16px 60px; background:#fff; color:#222; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",Arial,sans-serif; font-size:17px; line-height:1.75; -webkit-font-smoothing:antialiased; }
.tta-bar { position:sticky; top:0; z-index:9; display:flex; flex-wrap:wrap; align-items:center; gap:10px; padding:12px; margin:0 0 16px; background:#f7f7f7; border:1px solid #e3e3e3; border-radius:8px; }
.tta-copy-btn { padding:8px 18px; font-size:14px; cursor:pointer; border:1px solid #f04142; border-radius:6px; background:#f04142; color:#fff; }
.tta-copy-btn:hover { filter:brightness(1.06); }
.tta-tip { color:#888; font-size:12px; line-height:1.6; }
.tta-head { margin:8px 0 18px; padding-bottom:14px; border-bottom:1px solid #eee; }
.tta-head h1 { margin:0 0 8px; font-size:26px; line-height:1.4; color:#222; }
.tta-head p { margin:0; font-size:13px; color:#999; }
.tta-ext { margin-top:26px; padding:12px 14px; background:#fafafa; border:1px solid #eee; border-radius:8px; font-size:14px; color:#666; word-break:break-all; }
#ttaArticle img { max-width:100%; height:auto; }
</style>
</head>
<body>
<div class="tta-bar">
<button type="button" class="tta-copy-btn" id="ttaCopy">复制正文</button>
<span class="tta-tip" id="ttaTip">点按钮复制正文 → 到头条后台正文区 Ctrl+V；标题与扩展链接请用「发布信息.txt」里的内容单独填写</span>
</div>
<div class="tta-head">
<h1>__TITLE__</h1>
<p>标题与扩展链接在头条后台单独填写；下面的正文用「复制正文」按钮复制。</p>
</div>
<div id="ttaArticle">
__BODY__
</div>
<div class="tta-ext">扩展链接：__EXTEND__</div>
<script>
document.getElementById('ttaCopy').addEventListener('click', function () {
  var src = document.getElementById('ttaArticle');
  var range = document.createRange();
  range.selectNodeContents(src);
  var sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  var ok = false;
  try { ok = document.execCommand('copy'); } catch (e) {}
  sel.removeAllRanges();
  document.getElementById('ttaTip').textContent = ok
    ? '已复制 · 去头条后台正文区 Ctrl+V；个别图片没带过去时对照 images 文件夹手动上传'
    : '复制失败，请手动全选正文复制';
});
</script>
</body>
</html>"##;

fn html_escape_basic(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// 把导出正文里的 ttasset:// 占位展开成内嵌 data URL（index.html 自包含、可直接复制），
/// 同时把其中每张图按出现顺序写一份原图到 images/ 备份。
fn tt_export_inline_images(
    html: &str,
    asset_dir: &Path,
    img_dir: &Path,
    seen: &mut HashMap<String, String>,
    counter: &mut usize,
) -> String {
    let mut out = String::with_capacity(html.len());
    let mut i = 0usize;
    loop {
        let a = html[i..].find(TT_ASSET_PREFIX).map(|p| i + p);
        let b = html[i..].find("data:image/").map(|p| i + p);
        let (start, is_asset) = match (a, b) {
            (Some(x), Some(y)) => if x <= y { (x, true) } else { (y, false) },
            (Some(x), None) => (x, true),
            (None, Some(y)) => (y, false),
            (None, None) => break,
        };
        out.push_str(&html[i..start]);
        if is_asset {
            let after = start + TT_ASSET_PREFIX.len();
            let mut end = after;
            for (off, ch) in html[after..].char_indices() {
                if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' {
                    end = after + off + ch.len_utf8();
                } else {
                    break;
                }
            }
            let name = &html[after..end];
            let token = format!("{TT_ASSET_PREFIX}{name}");
            let file = name.split('/').last().unwrap_or("");
            let ext = Path::new(file)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("png")
                .to_string();
            let bytes = fs::read(asset_dir.join(file)).unwrap_or_default();
            if bytes.is_empty() {
                // 图丢了：保留原占位文本，不展开死链
                out.push_str(&token);
            } else {
                if !seen.contains_key(&token) {
                    *counter += 1;
                    let n = format!("{}.{}", counter, ext);
                    let _ = fs::write(img_dir.join(&n), &bytes);
                    seen.insert(token.clone(), n);
                }
                let mime = asset_mime_for_ext(&ext);
                out.push_str("data:");
                out.push_str(mime);
                out.push_str(";base64,");
                out.push_str(&BASE64.encode(&bytes));
            }
            i = end;
        } else {
            let after = start + "data:image/".len();
            let Some(semi_rel) = html[after..].find(';') else {
                out.push_str("data:image/");
                i = after;
                continue;
            };
            let semi = after + semi_rel;
            if semi - after > 40 || !html[semi..].starts_with(";base64,") {
                out.push_str("data:image/");
                i = after;
                continue;
            }
            let subtype = &html[after..semi];
            let payload_start = semi + ";base64,".len();
            let mut end = payload_start;
            for (off, ch) in html[payload_start..].char_indices() {
                if ch.is_ascii_alphanumeric() || ch == '+' || ch == '/' || ch == '=' {
                    end = payload_start + off + ch.len_utf8();
                } else {
                    break;
                }
            }
            let token = html[start..end].to_string();
            if !seen.contains_key(&token) {
                if let Ok(bytes) = BASE64.decode(&html[payload_start..end]) {
                    if !bytes.is_empty() {
                        let ext = asset_ext_for_subtype(subtype).unwrap_or("png");
                        *counter += 1;
                        let n = format!("{}.{}", counter, ext);
                        let _ = fs::write(img_dir.join(&n), &bytes);
                        seen.insert(token.clone(), n);
                    }
                }
            }
            out.push_str(&html[start..end]);
            i = end;
        }
    }
    out.push_str(&html[i..]);
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TtExportResult {
    pub dir: String,
    pub title: String,
    pub images: usize,
    pub covers: usize,
    pub extend_link: String,
}

/// 导出头条文章到数据根 exports/头条文章/<标题>/：
/// index.html（过滤后正文，图片内嵌可直接复制）+ images/ 原图备份 +
/// cover.jpg / cover-2.jpg / cover-3.jpg（前端裁好的 16:9 封面）+ 发布信息.txt
#[tauri::command]
pub fn tt_article_export(
    id: String,
    item_id: String,
    html: Option<String>,
    covers: Option<Vec<String>>,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<TtExportResult>, String> {
    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    if path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        != "ttarticle"
    {
        return Err("只有头条文章能这样导出".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取文章失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    let data: Value = serde_json::from_str(&decoded.text)
        .map_err(|e| format!("解析文章失败：{e}"))?;
    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("头条文章")
        .trim()
        .to_string();
    let title = if title.is_empty() { "头条文章".to_string() } else { title };
    let extend_link = data
        .get("extendLink")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let blocks = data
        .get("blocks")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if blocks.is_empty() {
        return Err("文章还没有正文可导出".to_string());
    }

    let safe: String = title
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .take(48)
        .collect();
    let safe = if safe.trim().is_empty() {
        "头条文章".to_string()
    } else {
        safe.trim().to_string()
    };
    let out_dir = state.data_root().dir("exports").join("头条文章").join(safe);
    let img_dir = out_dir.join("images");
    fs::create_dir_all(&img_dir).map_err(|e| format!("创建导出目录失败：{e}"))?;

    let asset_dir = tt_asset_dir(&dir, &item_id)?;
    let raw_html = match html.filter(|h| !h.trim().is_empty()) {
        Some(h) => h,
        None => {
            let mut body = String::new();
            for block in &blocks {
                body.push_str(block.get("html").and_then(|v| v.as_str()).unwrap_or(""));
                body.push('\n');
            }
            body
        }
    };
    let mut seen: HashMap<String, String> = HashMap::new();
    let mut counter = 0usize;
    let body = tt_export_inline_images(&raw_html, &asset_dir, &img_dir, &mut seen, &mut counter);

    /* 16:9 封面（前端按正文前 3 张图裁好传过来）：cover.jpg / cover-2.jpg / cover-3.jpg */
    let mut cover_files: Vec<String> = Vec::new();
    if let Some(list) = covers {
        for (idx, data_url) in list.into_iter().take(3).enumerate() {
            let Some((meta_part, payload)) = data_url.split_once(',') else {
                continue;
            };
            if !meta_part.starts_with("data:image/") || !meta_part.ends_with(";base64") {
                continue;
            }
            let subtype = meta_part
                .trim_start_matches("data:image/")
                .trim_end_matches(";base64")
                .to_ascii_lowercase();
            let ext = match subtype.as_str() {
                "png" => "png",
                "webp" => "webp",
                _ => "jpg",
            };
            let Ok(raw) = BASE64.decode(payload.trim()) else {
                continue;
            };
            if raw.is_empty() {
                continue;
            }
            let name = if idx == 0 {
                format!("cover.{ext}")
            } else {
                format!("cover-{}.{ext}", idx + 1)
            };
            if fs::write(out_dir.join(&name), &raw).is_ok() {
                cover_files.push(name);
            }
        }
    }

    let title_esc = html_escape_basic(&title);
    let extend_html = if extend_link.is_empty() {
        "（未填写）".to_string()
    } else {
        html_escape_basic(&extend_link)
    };
    let html_out = TT_EXPORT_HTML_TEMPLATE
        .replace("__TITLE__", &title_esc)
        .replace("__BODY__", &body)
        .replace("__EXTEND__", &extend_html);
    fs::write(out_dir.join("index.html"), html_out)
        .map_err(|e| format!("写出 index.html 失败：{e}"))?;

    let covers_note = if cover_files.is_empty() {
        "未生成封面（正文里没有可用图片）。请到头条后台手动上传封面（建议 16:9，至少 660×370）"
            .to_string()
    } else {
        format!(
            "已生成 {} 张 16:9 封面：{}（单图封面用 cover；三图封面依次用 cover、cover-2、cover-3）",
            cover_files.len(),
            cover_files.join("、")
        )
    };
    let note = format!(
        "头条文章发布信息\n\n\
标题（{}/30 字，复制到头条后台标题栏）：\n{}\n\n\
扩展链接（复制到头条后台「扩展链接」字段）：\n{}\n\n\
封面：\n{}\n\n\
正文：\n\
- 正文字块 {} 个；正文图片 {} 张（原图备份在 images/ 文件夹，按出现顺序编号）。\n\
- 用浏览器打开 index.html，点顶部「复制正文」按钮，排版好的正文就进了剪贴板。\n\
- 到头条后台正文区按 Ctrl+V 粘贴；个别图片若没带过去，对照 images/ 手动上传。\n\n\
文件说明：\n\
- index.html：可复制正文的页面（图片已内嵌，浏览器里可直接看排版）\n\
- images/：正文原图备份\n\
- 发布信息.txt：本文件\n",
        title.chars().count(),
        title,
        if extend_link.is_empty() { "（未填写）" } else { &extend_link },
        covers_note,
        blocks.len(),
        counter
    );
    fs::write(out_dir.join("发布信息.txt"), note)
        .map_err(|e| format!("写出发布信息失败：{e}"))?;

    Ok(Some(TtExportResult {
        dir: out_dir.to_string_lossy().to_string(),
        title,
        images: counter,
        covers: cover_files.len(),
        extend_link,
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TtDocxExportResult {
    pub dir: String,
    pub docx_path: String,
    pub docx_name: String,
    pub size: u64,
    pub title: String,
    pub images: usize,
    pub covers: usize,
    pub extend_link: String,
}

/// 导出头条文章为 Word 文档（.docx），给头条号后台「文档导入」直接用：
/// 弹窗让用户选父目录，在其下建 <标题>/<标题>.docx + cover*.jpg（前端裁好的 16:9 封面）+ 发布信息.txt。
/// target 非空时直接用作父目录（MCP 调用 / 跳过选择框）。
#[tauri::command]
pub async fn tt_article_export_docx(
    id: String,
    item_id: String,
    doc: super::tt_docx::Document,
    covers: Option<Vec<String>>,
    target: Option<String>,
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<TtDocxExportResult>, String> {
    use tauri_plugin_dialog::DialogExt;

    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    if path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        != "ttarticle"
    {
        return Err("只有头条文章能这样导出".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取文章失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    let data: Value =
        serde_json::from_str(&decoded.text).map_err(|e| format!("解析文章失败：{e}"))?;
    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("头条文章")
        .trim()
        .to_string();
    let title = if title.is_empty() {
        "头条文章".to_string()
    } else {
        title
    };
    let extend_link = data
        .get("extendLink")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let stored_blocks = data
        .get("blocks")
        .and_then(|v| v.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    if doc.blocks.is_empty() || stored_blocks == 0 {
        return Err("文章还没有正文可导出".to_string());
    }

    let safe: String = title
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .take(48)
        .collect();
    let safe = if safe.trim().is_empty() {
        "头条文章".to_string()
    } else {
        safe.trim().to_string()
    };
    let parent = match target.filter(|one| !one.trim().is_empty()) {
        Some(p) => PathBuf::from(p),
        None => {
            /* 异步文件夹选择框：和公众号导出同一套，弹窗期间不冻住主线程 */
            let (tx, rx) = std::sync::mpsc::channel();
            app.dialog()
                .file()
                .set_title("选择导出位置")
                .set_parent(&window)
                .pick_folder(move |picked| {
                    let _ = tx.send(picked);
                });
            let picked = tauri::async_runtime::spawn_blocking(move || rx.recv())
                .await
                .map_err(|e| format!("等待选择目录失败：{e}"))?
                .map_err(|e| format!("接收目录失败：{e}"))?;
            let Some(picked) = picked else {
                return Ok(None);
            };
            picked
                .into_path()
                .map_err(|e| format!("无法解析目录：{e}"))?
        }
    };
    let out_dir = parent.join(&safe);
    fs::create_dir_all(&out_dir).map_err(|e| format!("创建导出目录失败：{e}"))?;

    let built = super::tt_docx::build_docx(&doc)?;
    let docx_name = format!("{safe}.docx");
    let docx_path = out_dir.join(&docx_name);
    fs::write(&docx_path, &built.bytes).map_err(|e| format!("写出 Word 文档失败：{e}"))?;
    let size = built.bytes.len() as u64;

    /* 16:9 封面（前端按正文前 3 张图裁好传过来）：cover.jpg / cover-2.jpg / cover-3.jpg */
    let mut cover_files: Vec<String> = Vec::new();
    if let Some(list) = covers {
        for (idx, data_url) in list.into_iter().take(3).enumerate() {
            let Some((meta_part, payload)) = data_url.split_once(',') else {
                continue;
            };
            if !meta_part.starts_with("data:image/") || !meta_part.ends_with(";base64") {
                continue;
            }
            let subtype = meta_part
                .trim_start_matches("data:image/")
                .trim_end_matches(";base64")
                .to_ascii_lowercase();
            let ext = match subtype.as_str() {
                "png" => "png",
                "webp" => "webp",
                _ => "jpg",
            };
            let Ok(raw) = BASE64.decode(payload.trim()) else {
                continue;
            };
            if raw.is_empty() {
                continue;
            }
            let name = if idx == 0 {
                format!("cover.{ext}")
            } else {
                format!("cover-{}.{ext}", idx + 1)
            };
            if fs::write(out_dir.join(&name), &raw).is_ok() {
                cover_files.push(name);
            }
        }
    }

    let covers_note = if cover_files.is_empty() {
        "未生成封面（正文里没有可用图片）。请到头条后台手动上传封面（建议 16:9，至少 660×370）"
            .to_string()
    } else {
        format!(
            "已生成 {} 张 16:9 封面：{}（单图封面用 cover；三图封面依次用 cover、cover-2、cover-3）",
            cover_files.len(),
            cover_files.join("、")
        )
    };
    let size_kb = (size as f64 / 1024.0).max(0.1);
    let size_warn = if size > 2 * 1024 * 1024 {
        "\n- ⚠ 当前文档超过 2MB，头条「文档导入」可能上传失败；请减少正文图片后重新导出，或把文档拆成两篇。"
    } else {
        ""
    };
    let note = format!(
        "头条文章发布信息\n\n\
标题（{}/30 字，导入文档后手动填到头条标题栏）：\n{}\n\n\
扩展链接（手动填到头条「扩展链接」字段）：\n{}\n\n\
正文导入（不用复制）：\n\
- 打开头条号后台「创作 → 图文」，点编辑器右上角（或「更多」菜单里）的「文档导入」，选择本文件夹里的 {docx_name}。\n\
- 文档大小：{size_kb:.0} KB（头条文档导入支持 doc / docx / pdf / txt，建议不超过 2MB）。{}\n\
- 文档只包含头条编辑器支持的格式：标题、正文、加粗/斜体/下划线/删除线、引用、有序/无序列表、代码块、图片；颜色、底色、边框在头条侧会被平台清洗，如需强调请在头条后台用工具栏补。\n\
- 正文共 {} 个块，内嵌图片 {} 张（图片已随 Word 文档导入，个别丢失时可在头条后台手动补传）。\n\
- 标题不会被自动带入（头条文档导入不会读文档标题），请按上面的标题内容手动填写。\n\n\
封面：\n{}\n\n\
文件说明：\n\
- {docx_name}：头条「文档导入」用文档\n\
- 发布信息.txt：本文件\n",
        title.chars().count(),
        title,
        if extend_link.is_empty() { "（未填写）" } else { &extend_link },
        size_warn,
        doc.blocks.len(),
        built.images,
        covers_note
    );
    fs::write(out_dir.join("发布信息.txt"), note)
        .map_err(|e| format!("写出发布信息失败：{e}"))?;

    Ok(Some(TtDocxExportResult {
        dir: out_dir.to_string_lossy().to_string(),
        docx_path: docx_path.to_string_lossy().to_string(),
        docx_name,
        size,
        title,
        images: built.images,
        covers: cover_files.len(),
        extend_link,
    }))
}

/// 导出文章文件夹：选择父目录后，在其下建「文章标题/」，
/// 里面是 源码.html（可直接粘进公众号草稿）+ images/（原图）+ 说明.txt。
#[tauri::command]
pub async fn wx_article_export(
    id: String,
    item_id: String,
    target: Option<String>,
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let dir = resolve_dir(&state, &id)?;
    let (src, linked) = editable_text_item(&dir, &item_id)?;
    let path = file_source_path(&state, &id, &src, linked)?;
    if path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase() != "wxarticle" {
        return Err("只有公众号文章能这样导出".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取文章失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    let data: Value = serde_json::from_str(&decoded.text)
        .map_err(|e| format!("解析文章失败：{e}"))?;
    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("公众号")
        .trim()
        .to_string();
    let blocks = data
        .get("blocks")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if blocks.is_empty() {
        return Err("文章还没有正文可导出".to_string());
    }

    let parent = match target.filter(|one| !one.trim().is_empty()) {
        Some(p) => PathBuf::from(p),
        None => {
            /* 必须用异步对话框：同步 blocking_pick_folder 会冻住整个 WebView 主线程，
               用户点导出后界面卡死，直到对话框关闭才恢复。异步版走回调，用 oneshot 桥接。 */
            let (tx, rx) = std::sync::mpsc::channel();
            app.dialog()
                .file()
                .set_title("选择导出位置")
                .set_parent(&window)
                .pick_folder(move |picked| {
                    let _ = tx.send(picked);
                });
            let picked = tauri::async_runtime::spawn_blocking(move || rx.recv())
                .await
                .map_err(|e| format!("等待选择目录失败：{e}"))?
                .map_err(|e| format!("接收目录失败：{e}"))?;
            let Some(picked) = picked else {
                return Ok(None);
            };
            picked
                .into_path()
                .map_err(|e| format!("无法解析目录：{e}"))?
        }
    };

    let safe: String = title
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .take(48)
        .collect();
    let safe = if safe.trim().is_empty() {
        "公众号文章".to_string()
    } else {
        safe
    };
    let out_dir = parent.join(safe);
    fs::create_dir_all(&out_dir).map_err(|e| format!("创建导出目录失败：{e}"))?;
    let img_dir = out_dir.join("images");
    fs::create_dir_all(&img_dir).map_err(|e| format!("创建图片目录失败：{e}"))?;

    let asset_dir = wx_asset_dir(&dir, &item_id)?;
    let mut seen: HashMap<String, String> = HashMap::new();
    let mut counter = 0usize;
    let mut body = String::new();
    for block in &blocks {
        let html = block.get("html").and_then(|v| v.as_str()).unwrap_or("");
        body.push_str(&export_html_images(
            html, &asset_dir, &img_dir, &mut seen, &mut counter,
        )?);
        body.push('\n');
    }

    let html = WX_EXPORT_HTML_TEMPLATE
        .replace("__TITLE__", &title)
        .replace("__BODY__", &body);
    fs::write(out_dir.join("index.html"), html)
        .map_err(|e| format!("写出 index.html 失败：{e}"))?;
    let note = format!(
        "导出说明\n\n1. 用浏览器打开 index.html（不要用文本编辑器，那样只会看到纯文本标签）。\n2. 点页面顶部的「复制正文」按钮，排版好的正文就进了剪贴板。\n3. 到公众号后台正文区按 Ctrl+V，得到带排版的正文；图片位置会显示「图片1」「图片2」这样的标记。\n4. 对照 images 文件夹，把每个标记替换成手动上传的同名图片。\n\n图片保持原格式（GIF 仍是原动图，未压缩未转码），共 {} 张，按出现顺序编号。\n\n标题：{}\n",
        counter, title
    );
    fs::write(out_dir.join("说明.txt"), note)
        .map_err(|e| format!("写出说明失败：{e}"))?;

    Ok(Some(out_dir.to_string_lossy().to_string()))
}
