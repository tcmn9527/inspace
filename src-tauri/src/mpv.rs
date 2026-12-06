//! 视频播放走 mpv 原生窗口。
//!
//! WebView2 的 <video> 不认 Dolby Vision 的 RPU：码流能解，色彩解释是错的（高光发紫）。
//! mpv 的 gpu-next + libplacebo 会逐帧读 DV 元数据做动态色调映射，所以直接读原片就行，
//! 不转码、不产生副本。这里只负责启停进程和把它带来的窗口焦点接回来。

use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::canvas::{video_source_path, CanvasState};

struct Running {
    child: Child,
    path: String,
    title: String,
}

#[derive(Clone)]
pub struct MpvState {
    running: Arc<Mutex<Option<Running>>>,
}

pub fn init(app: &AppHandle) -> MpvState {
    let state = MpvState {
        running: Arc::new(Mutex::new(None)),
    };
    /* mpv 是自己关的（q / Esc / 点叉），主窗口这边得知道，才能把"正在放哪块"清掉 */
    let watcher = state.clone();
    let app = app.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(700));
        let exited = {
            let mut guard = watcher
                .running
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            match guard.as_mut() {
                Some(one) => match one.child.try_wait() {
                    Ok(Some(_)) => {
                        *guard = None;
                        true
                    }
                    _ => false,
                },
                None => false,
            }
        };
        if exited {
            let _ = app.emit("inspace:video-closed", ());
        }
    });
    state
}

fn executable(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(value) = std::env::var("INSPACE_MPV") {
        let path = PathBuf::from(value);
        if path.is_file() {
            return Ok(path);
        }
    }
    if let Ok(dir) = app.path().resource_dir() {
        let path = dir.join("mpv").join("mpv.exe");
        if path.is_file() {
            return Ok(path);
        }
    }
    /* 开发模式：exe 在 src-tauri/resources/mpv 下，还没被复制进产物目录 */
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("mpv")
        .join("mpv.exe");
    if dev.is_file() {
        return Ok(dev);
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let path = dir.join("mpv.exe");
            if path.is_file() {
                return Ok(path);
            }
        }
    }
    Err("找不到 mpv.exe：请把 mpv 放到 src-tauri/resources/mpv/".to_string())
}

fn input_conf(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(dir) = app.path().resource_dir() {
        let path = dir.join("mpv").join("input.conf");
        if path.is_file() {
            return Some(path);
        }
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("mpv")
        .join("input.conf");
    dev.is_file().then_some(dev)
}

#[cfg(windows)]
fn focus_window(title: &str) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, SetForegroundWindow};

    let wide: Vec<u16> = OsStr::new(title).encode_wide().chain(Some(0)).collect();
    unsafe {
        let hwnd = FindWindowW(None, windows::core::PCWSTR(wide.as_ptr()));
        if let Ok(hwnd) = hwnd {
            if !hwnd.is_invalid() {
                let _ = SetForegroundWindow(hwnd);
            }
        }
    }
}

#[tauri::command]
pub fn open_video_player(
    app: AppHandle,
    canvas: String,
    src: String,
    linked: bool,
    name: String,
    state: State<'_, MpvState>,
) -> Result<(), String> {
    let exe = executable(&app)?;
    let canvas_state = app.state::<CanvasState>();
    let path = video_source_path(&canvas_state, &canvas, &src, linked)?;
    let path = path.to_string_lossy().to_string();

    {
        let mut guard = state
            .running
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(one) = guard.as_mut() {
            if matches!(one.child.try_wait(), Ok(Some(_))) {
                *guard = None;
            } else if one.path == path {
                /* 同一部片：只把窗口叫到前面，不重开 */
                #[cfg(windows)]
                focus_window(&one.title);
                return Ok(());
            } else {
                /* 换片：把上一份 mpv 收掉，避免两个窗口一起放 */
                let _ = one.child.kill();
                let _ = one.child.wait();
                *guard = None;
            }
        }
    }

    let mut cmd = Command::new(&exe);
    cmd.arg("--no-config")
        /* gpu-next 是 libplacebo 渲染器；DV 的 RPU 逐帧映射在这里发生 */
        .arg("--vo=gpu-next")
        /* 硬解可能丢掉 DV 元数据，这里必须软解 */
        .arg("--hwdec=no")
        .arg("--force-window=yes")
        .arg("--keep-open=yes")
        .arg("--geometry=720x537")
        .arg("--osd-level=1")
        .arg(format!("--title={name}"));
    if let Some(conf) = input_conf(&app) {
        cmd.arg(format!("--input-conf={}", conf.display()));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        /* 别弹一个多余的控制台窗口 */
        cmd.creation_flags(0x0800_0000);
    }
    let child = cmd
        .arg("--")
        .arg(&path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("启动 mpv 失败：{error}"))?;

    let mut guard = state
        .running
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *guard = Some(Running {
        child,
        path,
        title: name,
    });
    Ok(())
}

#[tauri::command]
pub fn close_video_player(state: State<'_, MpvState>) {
    let mut guard = state
        .running
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(one) = guard.take() {
        let mut one = one;
        let _ = one.child.kill();
        let _ = one.child.wait();
    }
}

#[tauri::command]
pub fn video_player_open(state: State<'_, MpvState>) -> bool {
    let mut guard = state
        .running
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    match guard.as_mut() {
        Some(one) => {
            if matches!(one.child.try_wait(), Ok(Some(_))) {
                *guard = None;
                false
            } else {
                true
            }
        }
        None => false,
    }
}
