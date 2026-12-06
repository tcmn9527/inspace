/* 本地朗读（听书）。引擎是 sherpa-onnx 的离线 TTS 命令行程序，
   和 mpv/ffmpeg 一样当附属程序带着走：不联网、不装 Python。

   目录约定（不放也可以在 %LOCALAPPDATA% 下自己放）：
     <resources>/tts/sherpa-onnx-offline-tts.exe   引擎本体
     <resources>/tts/ 下的 *.dll                   它要的 onnxruntime 等动态库
     <resources>/tts/models/<任意名字>/            一个模型一个目录（*.onnx + tokens.txt）
   模型也可以放在 %LOCALAPPDATA%\com.inspace.app\tts-models\<名字>\ 下。

   合成结果按「文本+音色+语速」哈希缓存到 %LOCALAPPDATA%\com.inspace.app\tts-cache，
   同一句话重听不再跑一遍引擎。 */

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Command;

use tauri::{AppHandle, Manager};

const EXE: &str = "sherpa-onnx-offline-tts.exe";
const ENGINE_SUB: &str = "tts";

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TtsVoice {
    /// 传给引擎的说话人编号
    pub sid: i32,
    /// 给界面看的名字
    pub label: String,
    /// 来自哪个模型目录
    pub model: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TtsStatus {
    pub ready: bool,
    /// 没装引擎/模型时给一句能看懂的原因
    pub problem: Option<String>,
    pub voices: Vec<TtsVoice>,
    pub engine: Option<String>,
    pub models: Vec<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TtsClip {
    /// 磁盘路径，前端 convertFileSrc 之后给 <audio>
    pub path: String,
    /// 走缓存命中的
    pub cached: bool,
}

/* ---------- 目录 ---------- */

fn app_data() -> PathBuf {
    std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("com.inspace.app")
}

fn cache_dir() -> PathBuf {
    app_data().join("tts-cache")
}

/// 引擎目录：先看环境变量（调试用），再看产物目录，再看开发目录，最后看用户目录。
fn engine_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(value) = std::env::var("INSPACE_TTS_DIR") {
        candidates.push(PathBuf::from(value));
    }
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join(ENGINE_SUB));
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join(ENGINE_SUB));
    /* 引擎和模型加起来几百兆，不适合塞进安装包：正式版让用户放在这里 */
    candidates.push(app_data().join(ENGINE_SUB));
    candidates
}

/// 在目录里找引擎。官方压缩包解出来是 bin/ + lib/ 两层，
/// 用户也可能把 exe 和 dll 直接摊平在一层，两种都认；再深就往下翻两层。
fn find_exe(root: &Path) -> Option<PathBuf> {
    let direct = root.join(EXE);
    if direct.is_file() {
        return Some(direct);
    }
    let bin = root.join("bin").join(EXE);
    if bin.is_file() {
        return Some(bin);
    }
    let mut stack = vec![root.to_path_buf()];
    let mut seen = 0;
    while let Some(dir) = stack.pop() {
        seen += 1;
        if seen > 64 {
            break;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.file_name().is_some_and(|name| name.eq_ignore_ascii_case(EXE)) {
                return Some(path);
            }
        }
    }
    None
}

/// (引擎目录, exe 路径)
fn engine_dir(app: &AppHandle) -> Option<(PathBuf, PathBuf)> {
    for root in engine_roots(app) {
        if let Some(exe) = find_exe(&root) {
            return Some((root, exe));
        }
    }
    None
}

fn model_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some((root, _)) = engine_dir(app) {
        roots.push(root.join("models"));
    }
    roots.push(app_data().join("tts-models"));
    roots
}

/// 一个模型目录得同时有 onnx 和 tokens.txt 才算能用。
fn model_files(dir: &Path) -> Option<(PathBuf, PathBuf)> {
    let tokens = dir.join("tokens.txt");
    if !tokens.is_file() {
        return None;
    }
    let preferred = dir.join("model.onnx");
    if preferred.is_file() {
        return Some((preferred, tokens));
    }
    let mut onnx: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("onnx")))
        .collect();
    onnx.sort();
    onnx.into_iter().next().map(|path| (path, tokens))
}

/// 扫出所有可用模型：名字 → 目录。
fn scan_models(app: &AppHandle) -> Vec<(String, PathBuf)> {
    let mut out: Vec<(String, PathBuf)> = Vec::new();
    for root in model_roots(app) {
        let Ok(entries) = std::fs::read_dir(&root) else {
            continue;
        };
        let mut dirs: Vec<PathBuf> = entries
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .collect();
        dirs.sort();
        for dir in dirs {
            let Some(name) = dir.file_name().map(|n| n.to_string_lossy().to_string()) else {
                continue;
            };
            if out.iter().any(|(seen, _)| seen == &name) {
                continue;
            }
            if model_files(&dir).is_some() {
                out.push((name, dir));
            }
        }
    }
    out
}

/// 多说话人模型（比如 vits-zh-hf-fanchen-C 有 187 个）按 sid 列出来；
/// 单说话人的就给一个「默认音色」。
fn voices_of(model: &str, dir: &Path) -> Vec<TtsVoice> {
    if is_kokoro(dir) {
        return KOKORO_ZH
            .iter()
            .map(|(sid, name)| TtsVoice {
                sid: *sid,
                label: format!("{model} {name}"),
                model: model.to_string(),
            })
            .collect();
    }
    let n = speakers(dir);
    if n <= 1 {
        return vec![TtsVoice {
            sid: 0,
            label: format!("{model}（默认音色）"),
            model: model.to_string(),
        }];
    }
    (0..n)
        .map(|sid| TtsVoice {
            sid,
            label: format!("{model} #{sid}"),
            model: model.to_string(),
        })
        .collect()
}

/// 说话人数：模型目录里的 `speakers.txt`（一行一个名字）或 `speaker.json` 都认。
fn speakers(dir: &Path) -> i32 {
    let listed = dir.join("speakers.txt");
    if let Ok(text) = std::fs::read_to_string(&listed) {
        let n = text.lines().filter(|line| !line.trim().is_empty()).count();
        if n > 0 {
            return n as i32;
        }
    }
    let json = dir.join("speaker.json");
    if let Ok(text) = std::fs::read_to_string(&json) {
        /* 里面是 {"0":"fanchen-C", ...} 这样的映射，数一下键就知道几个 */
        let n = text.matches('"').count() / 2;
        if n > 1 {
            return (n / 2) as i32;
        }
    }
    1
}

/* ---------- 状态 ---------- */

fn status_of(app: &AppHandle) -> TtsStatus {
    let engine = engine_dir(app);
    let models = scan_models(app);
    let voices: Vec<TtsVoice> = models
        .iter()
        .flat_map(|(name, dir)| voices_of(name, dir))
        .collect();
    let problem = match (&engine, models.is_empty()) {
        (None, _) => Some(format!("还没放语音引擎：把 {EXE} 和它的 dll 放到 resources/tts 下")),
        (Some(_), true) => Some("还没有语音模型：把一个模型目录放到 resources/tts/models 下".to_string()),
        _ => None,
    };
    TtsStatus {
        ready: problem.is_none(),
        problem,
        voices,
        engine: engine.map(|(_, exe)| exe.to_string_lossy().to_string()),
        models: models.into_iter().map(|(name, _)| name).collect(),
    }
}

#[tauri::command]
pub fn tts_status(app: AppHandle) -> TtsStatus {
    status_of(&app)
}

/* ---------- 合成 ---------- */

fn fingerprint(text: &str, model: &str, sid: i32, speed: f32) -> String {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    model.hash(&mut hasher);
    sid.hash(&mut hasher);
    let scale = (speed * 1000.0).round() as i32;
    scale.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

/// 这是不是 Kokoro 系列模型：它自带 voices.bin，参数名和 VITS 完全不同。
fn is_kokoro(dir: &Path) -> bool {
    dir.join("voices.bin").is_file()
}

/// Kokoro 的中文音色（官方编号固定，45–52，前面那些是英文音色）。
const KOKORO_ZH: [(i32, &str); 8] = [
    (45, "晓北·女"),
    (46, "晓妮·女"),
    (47, "晓晓·女"),
    (48, "晓伊·女"),
    (49, "云健·男"),
    (50, "云希·男"),
    (51, "云夏·男"),
    (52, "云扬·男"),
];

/// 按模型目录里真实存在的文件拼命令行参数，不同模型（VITS / Kokoro）要的东西不一样。
/// 参数名以 v2.0.x 的 CLI 为准：`--vits-*`、`--kokoro-*` 两套，`*-dict-dir` 已废弃不用。
fn model_args(dir: &Path, sid: i32, length_scale: f32) -> Result<Vec<String>, String> {
    let (onnx, tokens) = model_files(dir).ok_or_else(|| "这个模型目录里没有 model.onnx / tokens.txt".to_string())?;
    let mut args = Vec::new();

    if is_kokoro(dir) {
        args.push(format!("--kokoro-model={}", onnx.display()));
        args.push(format!("--kokoro-tokens={}", tokens.display()));
        args.push(format!("--kokoro-voices={}", dir.join("voices.bin").display()));
        /* 中英两份词典要一起给，否则英文单词读不出来 */
        let lexicons: Vec<String> = ["lexicon-us-en.txt", "lexicon-zh.txt"]
            .iter()
            .map(|name| dir.join(name))
            .filter(|path| path.is_file())
            .map(|path| path.display().to_string())
            .collect();
        if !lexicons.is_empty() {
            args.push(format!("--kokoro-lexicon={}", lexicons.join(",")));
        }
        args.push(format!("--sid={sid}"));
        args.push(format!("--kokoro-length-scale={length_scale:.3}"));
    } else {
        args.push(format!("--vits-model={}", onnx.display()));
        args.push(format!("--vits-tokens={}", tokens.display()));
        let lexicon = dir.join("lexicon.txt");
        if lexicon.is_file() {
            args.push(format!("--vits-lexicon={}", lexicon.display()));
        }
        args.push(format!("--sid={sid}"));
        args.push(format!("--vits-length-scale={length_scale:.3}"));
    }

    /* 引擎默认只用 1 个线程。实测同一句话：1 线程 7.2s，8 线程 1.7s，
       所以按核数给到 8（再多收益很小，还会跟别的进程抢 CPU） */
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 8);
    args.push(format!("--num-threads={threads}"));

    /* 日期/数字的读法规则，一次给一串（逗号分隔，引擎按顺序套） */
    let rules: Vec<String> = ["date-zh.fst", "number-zh.fst", "phone-zh.fst", "date.fst", "number.fst"]
        .iter()
        .map(|name| dir.join(name))
        .filter(|path| path.is_file())
        .map(|path| path.display().to_string())
        .collect();
    if !rules.is_empty() {
        args.push(format!("--tts-rule-fsts={}", rules.join(",")));
    }
    Ok(args)
}

fn resolve_model(app: &AppHandle, wanted: Option<&str>) -> Result<(String, PathBuf), String> {
    let models = scan_models(app);
    if models.is_empty() {
        return Err("还没有装语音模型".to_string());
    }
    if let Some(name) = wanted.filter(|value| !value.is_empty()) {
        if let Some((found, dir)) = models.iter().find(|(model, _)| model == name) {
            return Ok((found.clone(), dir.clone()));
        }
    }
    Ok(models[0].clone())
}

#[tauri::command]
pub async fn tts_speak(
    app: AppHandle,
    text: String,
    model: Option<String>,
    sid: Option<i32>,
    speed: Option<f32>,
) -> Result<TtsClip, String> {
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("没有要读的文字".to_string());
    }
    let (_, exe) = engine_dir(&app).ok_or_else(|| format!("没找到语音引擎 {EXE}"))?;
    let (model_name, model_dir) = resolve_model(&app, model.as_deref())?;
    let sid = sid.unwrap_or(0).max(0);
    let speed = speed.unwrap_or(1.0).clamp(0.5, 2.0);

    let dir = cache_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("建缓存目录失败：{e}"))?;
    let out = dir.join(format!("{}.wav", fingerprint(&text, &model_name, sid, speed)));
    if out.is_file() && std::fs::metadata(&out).map(|m| m.len() > 1000).unwrap_or(false) {
        return Ok(TtsClip { path: out.to_string_lossy().to_string(), cached: true });
    }

    let length_scale = (1.0 / speed) as f32;
    let base = model_args(&model_dir, sid, length_scale)?;
    let text_arg = text.clone();
    let text_log = text.clone();
    let out_file = out.clone();
    /* 引擎要几百毫秒加载模型，别堵住界面线程 */
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let mut cmd = Command::new(&exe);
        cmd.current_dir(exe.parent().unwrap_or(Path::new(".")));
        /* 官方包把 dll 放在同级的 lib/ 里，没摊平的话得把 lib 加进 PATH 才找得到 */
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            /* CREATE_NO_WINDOW：别闪黑框 */
            cmd.creation_flags(0x0800_0000);
            if let Some(dir) = exe.parent() {
                let lib = dir.parent().map(|up| up.join("lib")).filter(|path| path.is_dir());
                let mut path = String::new();
                for candidate in [Some(dir.to_path_buf()), lib].into_iter().flatten() {
                    path.push_str(&candidate.to_string_lossy());
                    path.push(';');
                }
                if let Ok(old) = std::env::var("PATH") {
                    path.push_str(&old);
                }
                cmd.env("PATH", path);
            }
        }
        for arg in base {
            cmd.arg(arg);
        }
        cmd.arg(format!("--output-filename={}", out_file.display()));
        cmd.arg(text_arg);
        let result = cmd.output().map_err(|e| format!("启动语音引擎失败：{e}"))?;
        if !result.status.success() || !out_file.is_file() {
            let err = String::from_utf8_lossy(&result.stderr);
            /* 引擎的实话只在 stderr 里，界面上显示不全：留一份完整底账便于事后查 */
            if let Ok(mut log) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(cache_dir().join("error.log"))
            {
                use std::io::Write;
                let stamp = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let _ = writeln!(
                    log,
                    "=== {stamp} sid={sid} chars={} status={:?}\n--- text ---\n{}\n--- stderr ---\n{}",
                    text_log.chars().count(),
                    result.status.code(),
                    text_log,
                    err
                );
            }
            let tail: String = err.lines().rev().take(6).collect::<Vec<_>>().join(" | ");
            return Err(if tail.is_empty() {
                format!("语音合成失败（退出码 {}）", result.status.code().unwrap_or(-1))
            } else {
                format!("语音合成失败：{tail}")
            });
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("合成线程出错：{e}"))??;

    Ok(TtsClip { path: out.to_string_lossy().to_string(), cached: false })
}

/// 缓存文件给 <audio> 用：临时开一次 asset 读权限。
#[tauri::command]
pub fn tts_allow(app: AppHandle, path: String) -> Result<String, String> {
    let file = PathBuf::from(&path);
    if !file.is_file() {
        return Err("这段音频不在了".to_string());
    }
    app.asset_protocol_scope()
        .allow_file(&file)
        .map_err(|e| format!("授权失败：{e}"))?;
    Ok(path)
}