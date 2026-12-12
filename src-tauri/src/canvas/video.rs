/* canvas::video —— 从原 canvas.rs 拆出的子模块。 */

use super::files::{COPY_EVENT, cover_dir_of, cover_name_ok};
use super::*;
use crate::ffmpeg::hide_console;

// ---------- 视频 ----------

/// 视频不套 base64 通道：块里放的是 asset protocol 地址，浏览器按 Range 来要片段，
/// 所以 20GB 的片子也只占几十 MB 解码缓冲，不会把整份读进内存。
pub(super) const VIDEO_DIR: &str = "video";
const VIDEO_EXTS: [&str; 5] = ["mp4", "m4v", "webm", "mkv", "mov"];
const COPY_CHUNK: usize = 8 * 1024 * 1024;
/// 攒够这么多字节报一次进度，免得事件把前端刷爆。
const COPY_REPORT_EVERY: u64 = 32 * 1024 * 1024;

fn is_video_ext(ext: &str) -> bool {
    let ext = ext.to_ascii_lowercase();
    VIDEO_EXTS.contains(&ext.as_str())
}

pub(super) fn video_path(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    media_path(dir, rel, VIDEO_DIR, "视频")
}

/// 拷贝途中的临时名：只有整个写完才改名，中途停/出错一律删掉，不留半个文件。
pub(super) fn part_path(dest: &Path) -> PathBuf {
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "video".to_string());
    dest.with_file_name(format!("{name}.part"))
}

/// 上次崩在一半留下的 .part，开工前一律扫干净。
pub(super) fn clear_parts(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_part = path
            .extension()
            .map(|e| e.to_string_lossy().eq_ignore_ascii_case("part"))
            .unwrap_or(false);
        if is_part {
            let _ = fs::remove_file(&path);
        }
    }
}

/// 视频文件的来源信息，前端据此问用户拷不拷。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub ext: String,
    /// 扩展名在不在支持列表。不在也别硬拦，交给浏览器试，播不了再提示。
    pub known: bool,
}

fn describe_video(path: &Path) -> Result<VideoInfo, String> {
    let meta = fs::metadata(path).map_err(|_| "视频文件不在了".to_string())?;
    if meta.len() == 0 {
        return Err("视频是空的".to_string());
    }
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "未命名视频".to_string());
    Ok(VideoInfo {
        path: path.to_string_lossy().to_string(),
        name,
        size: meta.len(),
        known: is_video_ext(&ext),
        ext,
    })
}

#[tauri::command]
pub fn canvas_video_info(path: String) -> Result<VideoInfo, String> {
    describe_video(Path::new(&path))
}

/// 用系统文件框选一个视频，只返回来源信息（拷不拷由前端问用户）。取消返回 null。
#[tauri::command]
pub async fn canvas_pick_video(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<VideoInfo>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("选择视频")
        .set_parent(&window)
        .add_filter("视频", &VIDEO_EXTS)
        .blocking_pick_file();
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("无法解析所选文件：{e}"))?;
    describe_video(&path).map(Some)
}

/// 正在进行的拷贝：任务号 → 取消标志。前端随时能喊停。
#[derive(Default)]
pub struct VideoCopyJobs {
    flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl VideoCopyJobs {
    pub(super) fn register(&self, job: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut map) = self.flags.lock() {
            map.insert(job.to_string(), Arc::clone(&flag));
        }
        flag
    }

    pub(super) fn finish(&self, job: &str) {
        if let Ok(mut map) = self.flags.lock() {
            map.remove(job);
        }
    }

    pub fn cancel(&self, job: &str) -> bool {
        let map = match self.flags.lock() {
            Ok(map) => map,
            Err(_) => return false,
        };
        match map.get(job) {
            Some(flag) => {
                flag.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoCopyProgress {
    job: String,
    /// progress | done | cancelled | error
    phase: String,
    copied: u64,
    total: u64,
    /// done 时才非空：画布里的相对路径。
    rel: String,
    name: String,
    error: String,
}

fn emit_copy(app: &tauri::AppHandle, payload: VideoCopyProgress) {
    if let Err(e) = app.emit(COPY_EVENT, payload) {
        eprintln!("[copy] 拷贝进度事件发送失败：{e}");
    }
}

/// 把视频拷进画布目录。后台线程跑，立刻返回任务号，进度走 canvas-video-copy 事件。
#[tauri::command]
pub fn canvas_copy_video(
    id: String,
    path: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
    jobs: tauri::State<'_, Arc<VideoCopyJobs>>,
) -> Result<String, String> {
    let dir = resolve_dir(&state, &id)?;
    let src = PathBuf::from(&path);
    let info = describe_video(&src)?;
    if !info.known {
        return Err("不是支持的视频格式".to_string());
    }
    let video_dir = dir.join(VIDEO_DIR);
    fs::create_dir_all(&video_dir).map_err(|e| format!("创建视频目录失败：{e}"))?;
    clear_parts(&video_dir);
    let dest = unique_media_path(&video_dir, &info.ext);
    let job = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "视频文件名不合法".to_string())?;
    let rel = format!("{VIDEO_DIR}/{job}");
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
            "视频",
        );
        jobs.finish(&thread_job);
    });
    Ok(job)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn copy_stream(
    app: &tauri::AppHandle,
    src: &Path,
    part: &Path,
    dest: &Path,
    job: &str,
    rel: &str,
    name: &str,
    total: u64,
    flag: &AtomicBool,
    kind: &str,
) {
    let report = |phase: &str, copied: u64, error: String| {
        emit_copy(
            app,
            VideoCopyProgress {
                job: job.to_string(),
                phase: phase.to_string(),
                copied,
                total,
                rel: if phase == "done" {
                    rel.to_string()
                } else {
                    String::new()
                },
                name: name.to_string(),
                error,
            },
        );
    };
    // 半截文件一律当场删掉，磁盘上不会留下看不懂的残骸
    let abandon = |phase: &str, copied: u64, error: String| {
        let _ = fs::remove_file(part);
        report(phase, copied, error);
    };

    let mut input = match fs::File::open(src) {
        Ok(file) => file,
        Err(e) => {
            abandon("error", 0, format!("打开{kind}失败：{e}"));
            return;
        }
    };
    let mut output = match fs::File::create(part) {
        Ok(file) => file,
        Err(e) => {
            abandon("error", 0, format!("写入失败：{e}"));
            return;
        }
    };

    let mut buffer = vec![0u8; COPY_CHUNK];
    let mut copied: u64 = 0;
    let mut since_report: u64 = 0;
    report("progress", 0, String::new());
    loop {
        if flag.load(Ordering::Relaxed) {
            drop(output);
            abandon("cancelled", copied, String::new());
            return;
        }
        let read = match input.read(&mut buffer) {
            Ok(size) => size,
            Err(e) => {
                drop(output);
                abandon("error", copied, format!("读取失败：{e}"));
                return;
            }
        };
        if read == 0 {
            break;
        }
        if let Err(e) = output.write_all(&buffer[..read]) {
            drop(output);
            abandon("error", copied, format!("写入失败：{e}"));
            return;
        }
        copied += read as u64;
        since_report += read as u64;
        if since_report >= COPY_REPORT_EVERY {
            since_report = 0;
            report("progress", copied, String::new());
        }
    }
    if let Err(e) = output.flush() {
        drop(output);
        abandon("error", copied, format!("写入失败：{e}"));
        return;
    }
    drop(output);
    if let Err(e) = fs::rename(part, dest) {
        let _ = fs::remove_file(part);
        report("error", copied, format!("整理文件失败：{e}"));
        return;
    }
    let _ = app.asset_protocol_scope().allow_file(dest);
    report("done", copied, String::new());
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AudioFixProgress {
    job: String,
    /// progress | done | cancelled | error
    phase: String,
    /// 0.0 ~ 1.0，ffmpeg 自己报的 out_time / duration
    percent: f64,
    /// done 时才非空：音轨副本在画布里的相对路径
    rel: String,
    error: String,
}

fn emit_audio(app: &tauri::AppHandle, payload: AudioFixProgress) {
    if let Err(e) = app.emit("canvas-video-audio", payload) {
        eprintln!("[video] 音轨进度事件发送失败：{e}");
    }
}

/// 音轨靠系统解码器、WebView2 播不出声时，把第一条音轨转成 AAC 存进画布，
/// 前端再拿它跟画面对声。后台线程跑，立刻返回任务号，进度走 canvas-video-audio 事件。
#[tauri::command]
pub fn canvas_audio_fix(
    id: String,
    src: String,
    linked: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
    jobs: tauri::State<'_, Arc<VideoCopyJobs>>,
) -> Result<String, String> {
    let input = video_source_path(&state, &id, &src, linked)?;
    let exe = crate::ffmpeg::executable(&app).ok_or("没找到 ffmpeg")?;
    let dir = resolve_dir(&state, &id)?;
    let video_dir = dir.join(VIDEO_DIR);
    fs::create_dir_all(&video_dir).map_err(|e| format!("创建视频目录失败：{e}"))?;
    let dest = unique_media_path(&video_dir, "m4a");
    let job = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "音轨文件名不合法".to_string())?;
    let rel = format!("{VIDEO_DIR}/{job}");
    // ffmpeg 的进度输出不带总时长，这里先探一次拿时长，进度条才有分母
    let total = crate::ffmpeg::probe(&app, &input).duration;
    let flag = jobs.register(&job);
    let jobs = Arc::clone(&*jobs);
    let part = part_path(&dest);
    let thread_job = job.clone();
    std::thread::spawn(move || {
        fix_audio(
            &app,
            &exe,
            &input,
            &part,
            &dest,
            &thread_job,
            &rel,
            total,
            &flag,
        );
        jobs.finish(&thread_job);
    });
    Ok(job)
}

#[allow(clippy::too_many_arguments)]
fn fix_audio(
    app: &tauri::AppHandle,
    exe: &Path,
    input: &Path,
    part: &Path,
    dest: &Path,
    job: &str,
    rel: &str,
    total: Option<f64>,
    flag: &AtomicBool,
) {
    let send = |phase: &str, percent: f64, error: String| {
        emit_audio(
            app,
            AudioFixProgress {
                job: job.to_string(),
                phase: phase.to_string(),
                percent,
                rel: if phase == "done" {
                    rel.to_string()
                } else {
                    String::new()
                },
                error,
            },
        );
    };
    // 转一半的 sidecar 同样当场删掉，画布目录里不留半截文件
    let abandon = |phase: &str, error: String| {
        let _ = fs::remove_file(part);
        send(phase, 1.0, error);
    };
    send("progress", 0.0, String::new());
    match crate::ffmpeg::extract_audio(exe, input, part, total, flag, |percent| {
        send("progress", percent, String::new())
    }) {
        Ok(true) => {
            if let Err(e) = fs::rename(part, dest) {
                let _ = fs::remove_file(part);
                send("error", 1.0, format!("整理文件失败：{e}"));
                return;
            }
            let _ = app.asset_protocol_scope().allow_file(dest);
            send("done", 1.0, String::new());
        }
        Ok(false) => abandon("cancelled", String::new()),
        Err(e) => abandon("error", e),
    }
}

#[tauri::command]
pub fn canvas_cancel_video_copy(job: String, jobs: tauri::State<'_, Arc<VideoCopyJobs>>) -> bool {
    jobs.cancel(&job)
}

/// 取视频的可播放绝对路径（前端再 convertFileSrc 成 asset 地址），顺手给它开一次读权限。
/// 引用态传 linked=true，src 就是原始绝对路径。
#[tauri::command]
pub fn canvas_video_url(
    id: String,
    src: String,
    linked: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let path = video_source_path(&state, &id, &src, linked)?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| format!("授权失败：{e}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// 引用态 src 就是原片绝对路径，拷贝态按画布目录下的相对路径找。
pub(crate) fn video_source_path(
    state: &CanvasState,
    id: &str,
    src: &str,
    linked: bool,
) -> Result<PathBuf, String> {
    media_source_path(state, id, src, linked, VIDEO_DIR, "视频文件")
}

/// 从视频里抽一帧当缩略图。
///
/// 为什么不用前端 canvas：视频走的是 asset 协议，和页面不同源，
/// drawImage 之后 canvas 就"被污染"了，toDataURL 直接抛 SecurityError。
/// 交给 ffmpeg 截最省事，也顺带支持了浏览器解不动的编码。
/// 结果直接落进 covers/，和文件块、电子书那套封面共用一套存储。
///
/// at 是取帧的时间点（秒）：播放窗口里"把当前帧设为封面"会把它传进来；
/// 不给就按默认规则挑一帧。
#[tauri::command]
pub async fn canvas_video_cover(
    app: tauri::AppHandle,
    id: String,
    src: String,
    linked: bool,
    key: String,
    at: Option<f64>,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    let input = video_source_path(&state, &id, &src, linked)?;
    let exe =
        crate::ffmpeg::executable(&app).ok_or_else(|| "还没装 ffmpeg，取不到封面".to_string())?;
    /* 先认一眼是不是 HDR：PQ/HLG 的片子不加色调映射，抽出来的封面又灰又白，
    和播放器里看到的差一大截。探测只读文件头，几十 G 的片子也很快。 */
    let hdr = crate::ffmpeg::probe(&app, &input).hdr;
    if !cover_name_ok(&key) {
        return Err("封面文件名不对".to_string());
    }
    let dir = resolve_dir(&state, &id)?;
    let covers = cover_dir_of(&dir)?;

    /* 先写临时名再改名：中途失败不会在目录里留半张图 */
    let tmp = covers.join(format!(".tmp-{key}"));
    if let Err(error) = capture_frame(&exe, &input, &tmp, at, hdr) {
        let _ = fs::remove_file(&tmp);
        return Err(error);
    }
    let out = covers.join(&key);
    fs::rename(&tmp, &out).map_err(|e| format!("封面落盘失败：{e}"))?;
    Ok(key)
}

/// 用播放窗口自己截的那一帧当封面（右键菜单「将当前帧设为封面」走这条）。
///
/// 为什么不走 ffmpeg 抽帧：DV/PQ 的 2160p 片源，ffmpeg 默认把 HDR 数据当 SDR 直出，
/// 抽出来的封面又暗又灰，和用户在播放器里看到的两回事；mpv 已经做完色调映射，
/// 它截的图就是那一帧的真样子。代价是截图按显示尺寸带黑边，所以这里再按片子的
/// 宽高比居中裁掉黑边，缩到和 ffmpeg 那条路一样的 480 宽，存成 jpg。
#[tauri::command]
pub fn canvas_video_cover_from_shot(
    id: String,
    key: String,
    shot: String,
    vw: Option<u32>,
    vh: Option<u32>,
    state: tauri::State<'_, CanvasState>,
) -> Result<String, String> {
    if !cover_name_ok(&key) {
        return Err("封面文件名不对".to_string());
    }
    let dir = resolve_dir(&state, &id)?;
    let covers = cover_dir_of(&dir)?;

    let frame = image::open(&shot).map_err(|e| format!("读不到播放器截的那一帧：{e}"))?;
    let (sw, sh) = (frame.width(), frame.height());
    if sw == 0 || sh == 0 {
        return Err("播放器截出来的那一帧是空的".to_string());
    }

    /* 裁黑边：截图是「画面 + 上下的黑」，片子自己多宽多高由脚本一路带过来 */
    let mut frame = match (vw, vh) {
        (Some(vw), Some(vh)) if vw > 0 && vh > 0 => {
            let want = vw as f64 / vh as f64;
            let have = sw as f64 / sh as f64;
            if have > want + 0.01 {
                let w = ((sh as f64 * want).round() as u32).clamp(1, sw);
                let x = (sw - w) / 2;
                image::imageops::crop_imm(&frame, x, 0, w, sh)
                    .to_image()
                    .into()
            } else if have < want - 0.01 {
                let h = ((sw as f64 / want).round() as u32).clamp(1, sh);
                let y = (sh - h) / 2;
                image::imageops::crop_imm(&frame, 0, y, sw, h)
                    .to_image()
                    .into()
            } else {
                frame
            }
        }
        _ => frame,
    };

    /* 和 ffmpeg 那条路对齐：480 宽、jpg。封面只在块上显示几百像素，存原尺寸没必要 */
    const COVER_W: u32 = 480;
    let h = ((frame.height() as f64) * COVER_W as f64 / frame.width() as f64).round() as u32;
    if h > 0 && frame.width() != COVER_W {
        frame = frame.resize_exact(COVER_W, h.max(1), image::imageops::FilterType::Lanczos3);
    }

    /* 先写临时名再改名，和 canvas_video_cover 一个规矩 */
    let tmp = covers.join(format!(".tmp-{key}"));
    let file = fs::File::create(&tmp).map_err(|e| format!("封面落盘失败：{e}"))?;
    let mut writer = std::io::BufWriter::new(file);
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, 88);
    frame
        .write_with_encoder(encoder)
        .map_err(|e| format!("封面编码失败：{e}"))?;
    drop(writer);
    let out = covers.join(&key);
    fs::rename(&tmp, &out).map_err(|e| format!("封面落盘失败：{e}"))?;
    /* 截的那张原图是临时货，用完就扔（失败也不至于堆在 temp 里） */
    let _ = fs::remove_file(&shot);
    Ok(key)
}

/// 抽帧本体。给了时间点就照那个点取；没给就按「1s → 30s → 90s → 240s → 0」试一轮。
/// 电影片头往往是好几秒黑场，只取第 1 秒会得到一张全黑封面；
/// 所以每抽一张都看一眼文件大小，黑场就换个更靠后的时间点重来。
///
/// HDR 片源要额外做一次色调映射：播放器（Chromium）会自己 map，
/// 而 ffmpeg 默认把 PQ/HLG 数据当 SDR 直出，抽出来的封面又灰又白。
/// 这台机器的 ffmpeg 没编 zscale 的话这一步会失败，自动退回普通抽帧。
fn capture_frame(
    exe: &Path,
    input: &Path,
    out: &Path,
    at: Option<f64>,
    hdr: bool,
) -> Result<(), String> {
    let auto = at.is_none();
    let seeks: Vec<String> = match at {
        Some(seconds) if seconds.is_finite() && seconds >= 0.0 => {
            /* 往前挪一点点：正好卡在关键帧边界上有时会取到黑场 */
            vec![format!("{:.3}", (seconds - 0.04).max(0.0))]
        }
        _ => vec![
            "1".to_string(),
            "30".to_string(),
            "90".to_string(),
            "240".to_string(),
            "0".to_string(),
        ],
    };

    /* PQ/HLG → BT.709：先把转移函数线性化，在 100nit 的可显示范围里压一遍亮部，
    再转回 BT.709。desat=0 保留原来的饱和度，不然 HDR 大片会褪成灰调。 */
    const TONEMAP_VF: &str = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,scale=480:-2";
    const PLAIN_VF: &str = "scale=480:-2";
    let filters: &[&str] = if hdr {
        &[TONEMAP_VF, PLAIN_VF]
    } else {
        &[PLAIN_VF]
    };

    /* 480 宽、q:v 3 的 JPEG，有画面时基本都在 8KB 以上；
    一两千字节的只可能是黑场或纯色，说明这个时间点还没进正片。 */
    const MIN_COVER_BYTES: u64 = 1500;

    for seek in seeks {
        for filter in filters {
            let mut cmd = std::process::Command::new(exe);
            cmd.args([
                "-hide_banner",
                "-nostdin",
                "-v",
                "error",
                "-ss",
                &seek,
                "-i",
            ])
            .arg(input)
            .args(["-frames:v", "1", "-vf", filter, "-q:v", "3", "-y"])
            .arg(out);
            hide_console(&mut cmd);
            cmd.stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::piped());
            let Ok(output) = cmd.output() else { continue };
            if output.status.success() && out.is_file() {
                /* 用户自己挑的那一帧一律照用，只有自动抽帧才判黑场 */
                let usable = !auto
                    || fs::metadata(out)
                        .map(|m| m.len() >= MIN_COVER_BYTES)
                        .unwrap_or(false);
                if usable {
                    return Ok(());
                }
                /* 抽出来了但是黑场：这个时间点不灵，换更靠后的点，
                不必再拿另一个滤镜重试同一个点 */
                let _ = fs::remove_file(out);
                break;
            }
        }
    }
    Err("这台机器上的 ffmpeg 截不出这一帧".to_string())
}

/// 问 ffmpeg 这条片子装的是什么。拖入阶段还没有块，按引用态把绝对路径传进来即可。
#[tauri::command]
pub fn canvas_video_probe(
    id: String,
    src: String,
    linked: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, CanvasState>,
) -> Result<crate::ffmpeg::Probe, String> {
    let path = video_source_path(&state, &id, &src, linked)?;
    Ok(crate::ffmpeg::probe(&app, &path))
}

/// 删视频块：拷贝进来的删画布里那份副本（原片还在用户手里）；
/// 引用态只是解除关联，绝不碰用户磁盘上的原片。
#[tauri::command]
pub fn canvas_delete_video(
    id: String,
    src: String,
    linked: bool,
    audio_rel: Option<String>,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    if linked {
        return Ok(());
    }
    let dir = resolve_dir(&state, &id)?;
    /* 转出来的 AAC 副本跟着块一起走，不然画布目录里留一堆没人认领的音轨 */
    if let Some(rel) = audio_rel.filter(|r| !r.is_empty()) {
        if let Ok(path) = video_path(&dir, &rel) {
            let _ = recycle_path(&path);
        }
    }
    let path = video_path(&dir, &src)?;
    recycle_path(&path).map_err(|e| format!("删除视频失败：{e}"))
}
