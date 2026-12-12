//! 视频播放走 mpv 原生窗口。
//!
//! WebView2 的 <video> 不认 Dolby Vision 的 RPU：码流能解，色彩解释是错的（高光发紫）。
//! mpv 的 gpu-next + libplacebo 会逐帧读 DV 元数据做动态色调映射，所以直接读原片就行，
//! 不转码、不产生副本。这里只负责启停进程和把它带来的窗口焦点接回来。

use base64::Engine as _;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::canvas::{CanvasState, video_source_path};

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
    thread::spawn(move || {
        loop {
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
        }
    });
    state
}

/* 窗口拖动：自绘标题栏按下去以后，窗口跟着光标走。
 *
 * 为什么不用 mpv 自带的：`window-dragging` 只对 mpv 内建的鼠标绑定生效，我们的
 * 按下事件走 set_key_bindings，那条路上 test_mouse 看不见 allow-vo-dragging；
 * 而 `begin-vo-dragging` 进的是 Win32 的模态移动循环（SendMessage(WM_NCLBUTTONDOWN,
 * HTCAPTION)），实测从 Lua 里一调，窗口不动，之后整只窗口再也收不到鼠标事件。
 * 所以拖动自己做：脚本按下时写一个触发文件，这里发现后就开始跟手搬窗口。 */
#[cfg(windows)]
mod win_drag {
    /* 只用到这几个 Win32 函数，就地声明比给 windows crate 再加 feature 轻 */
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    type Hwnd = isize;

    const VK_LBUTTON: i32 = 0x01;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    unsafe extern "system" {
        fn GetCursorPos(point: *mut Point) -> i32;
        fn GetAsyncKeyState(key: i32) -> i16;
        fn GetWindowRect(window: Hwnd, rect: *mut Rect) -> i32;
        fn SetWindowPos(
            window: Hwnd,
            after: Hwnd,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            flags: u32,
        ) -> i32;
        fn EnumWindows(
            callback: unsafe extern "system" fn(Hwnd, isize) -> i32,
            param: isize,
        ) -> i32;
        fn GetWindowThreadProcessId(window: Hwnd, pid: *mut u32) -> u32;
        fn IsWindowVisible(window: Hwnd) -> i32;
        fn GetClassNameW(window: Hwnd, name: *mut u16, count: i32) -> i32;
    }

    struct Search {
        pid: u32,
        found: Hwnd,
    }

    unsafe extern "system" fn each_window(window: Hwnd, param: isize) -> i32 {
        let search = unsafe { &mut *(param as *mut Search) };
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(window, &mut pid) };
        if pid != search.pid || unsafe { IsWindowVisible(window) } == 0 {
            return 1;
        }
        let mut name = [0u16; 32];
        let len = unsafe { GetClassNameW(window, name.as_mut_ptr(), 32) };
        let class = String::from_utf16_lossy(&name[..len.max(0) as usize]);
        /* mpv 的顶层窗口类名就叫 mpv，优先认它；同进程其它可见窗口只当备选 */
        if class == "mpv" {
            search.found = window;
            return 0;
        }
        if search.found == 0 {
            search.found = window;
        }
        1
    }

    fn find_window(pid: u32) -> Hwnd {
        let mut search = Search { pid, found: 0 };
        unsafe { EnumWindows(each_window, &mut search as *mut Search as isize) };
        search.found
    }

    /* 把图标设到 mpv 窗口上。mpv 没有图标启动参数，只能窗口建好后用 WM_SETICON 换。
    不用 LoadImageW 从文件加载（实测在这个进程里 err=1813 恒定失败），改用 windows
    crate 把内嵌 ICO 里的 32x32 DIB 交给 CreateIconFromResourceEx 直接造 HICON。
    HICON 交给窗口后不销毁（窗口关闭时系统回收），所以故意漏一个。 */
    fn set_icon(window: Hwnd) -> bool {
        use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            CreateIconFromResourceEx, ICON_BIG, ICON_SMALL, IMAGE_FLAGS, SendMessageW, WM_SETICON,
        };
        const ICO: &[u8] = include_bytes!("../resources/mpv/player-icon.ico");
        // ICO 头 6 字节，之后每个目录项 16 字节：[w,h,colors,res,planes,bpp,size,u32 offset]
        let count = u16::from_le_bytes([ICO[4], ICO[5]]) as usize;
        let mut dib: Option<&[u8]> = None;
        for i in 0..count {
            let e = 6 + i * 16;
            let w = ICO[e] as usize;
            if w != 32 {
                continue;
            }
            let size = u32::from_le_bytes(ICO[e + 8..e + 12].try_into().unwrap()) as usize;
            let off = u32::from_le_bytes(ICO[e + 12..e + 16].try_into().unwrap()) as usize;
            if off + size <= ICO.len() {
                dib = Some(&ICO[off..off + size]);
            }
            break;
        }
        let dib = match dib {
            Some(d) => d,
            None => return false,
        };
        let hicon =
            unsafe { CreateIconFromResourceEx(dib, true, 0x0003_0000, 32, 32, IMAGE_FLAGS(0)) };
        let hicon = match hicon {
            Ok(h) => h,
            Err(_) => return false,
        };
        let hwnd = HWND(window as *mut _);
        let param = LPARAM(hicon.0 as isize);
        unsafe {
            SendMessageW(
                hwnd,
                WM_SETICON,
                Some(WPARAM(ICON_BIG as usize)),
                Some(param),
            );
            SendMessageW(
                hwnd,
                WM_SETICON,
                Some(WPARAM(ICON_SMALL as usize)),
                Some(param),
            );
        }
        true
    }

    /* 按住左键期间把窗口放在「按下时的位置 + 光标位移」。
     * 用绝对位移而不是逐帧增量：窗口搬走以后光标相对窗口的位置也变了，
     * 一点点累加会把自己推着跑。 */
    pub fn follow_cursor(pid: u32) {
        let window = find_window(pid);
        if window == 0 {
            return;
        }
        let mut rect = Rect {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if unsafe { GetWindowRect(window, &mut rect) } == 0 {
            return;
        }
        let mut start = Point { x: 0, y: 0 };
        if unsafe { GetCursorPos(&mut start) } == 0 {
            return;
        }
        let began = std::time::Instant::now();
        while unsafe { GetAsyncKeyState(VK_LBUTTON) } as u16 & 0x8000 != 0 {
            /* 兜底：最多跟 30 秒，别让线程赖着不走 */
            if began.elapsed() > std::time::Duration::from_secs(30) {
                break;
            }
            let mut now = Point { x: 0, y: 0 };
            if unsafe { GetCursorPos(&mut now) } == 0 {
                break;
            }
            let x = rect.left + (now.x - start.x);
            let y = rect.top + (now.y - start.y);
            if unsafe {
                SetWindowPos(
                    window,
                    0,
                    x,
                    y,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                )
            } == 0
            {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(8));
        }
    }

    /* 轮询等窗口出现再设图标：mpv 进程起来到窗口可见有几十到几百毫秒延迟。
    最多等 4 秒，期间每 200ms 试一次。 */
    pub fn apply_icon(pid: u32) {
        let began = std::time::Instant::now();
        while began.elapsed() < std::time::Duration::from_secs(4) {
            let window = find_window(pid);
            if window != 0 && set_icon(window) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
    }
}

fn ipc_pipe() -> String {
    /* 一条命名管道，一个应用进程只要一个播放窗口，所以用应用自己的 pid 就够 */
    format!(r"\\.\pipe\inspace-mpv-{}", std::process::id())
}

/* 界面脚本要"将当前帧设为封面"时，往这个文件里写一行 `<秒> <token>`。
 * 不走 script-message-to：这条 mpv 构建的 IPC 客户端没法改名（client-set-name
 * 报 invalid parameter），脚本喊不到 Rust 这个客户端；文件谁都能写，反过来也不会卡。 */
fn cover_trigger() -> PathBuf {
    /* 带毫秒号：换片时旧窗口的监视线程可能还没退，两份指向同一个文件就会重复报 */
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|one| one.as_millis())
        .unwrap_or(0);
    std::env::temp_dir().join(format!(
        "inspace-mpv-cover-{}-{}.txt",
        std::process::id(),
        stamp
    ))
}

/* "设为封面"时 mpv 自己存的那张图。为什么要 mpv 来存：DV/PQ 的片子 ffmpeg 默认
 * 把 HDR 数据当 SDR 直出，抽出来的封面会暗一大截（用户实测过）；mpv 已经做完色调
 * 映射，它截的图就是用户在窗口里看到的那一帧。裁剪、缩小、转 jpg 仍在 Rust 做。 */
fn cover_shot(trigger: &Path) -> PathBuf {
    let mut shot = trigger.to_path_buf();
    shot.set_extension("png");
    shot
}

/* 标题栏按下去时脚本碰一下这个文件；watch_drag 看见就开始跟手搬窗口 */
fn drag_trigger() -> PathBuf {
    /* 和封面触发一样带毫秒号：换片时旧窗口的监视线程可能还没退 */
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|one| one.as_millis())
        .unwrap_or(0);
    std::env::temp_dir().join(format!(
        "inspace-mpv-drag-{}-{}.txt",
        std::process::id(),
        stamp
    ))
}

/* 盯着拖动触发文件，25ms 一跳：再慢一点，按下到窗口跟手之间就能觉出滞后 */
fn drag_watch(state: MpvState, trigger: PathBuf) {
    loop {
        thread::sleep(Duration::from_millis(25));
        let pid = {
            let mut guard = state
                .running
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            match guard.as_mut() {
                Some(one) => {
                    if matches!(one.child.try_wait(), Ok(Some(_))) {
                        None
                    } else {
                        Some(one.child.id())
                    }
                }
                None => None,
            }
        };
        let Some(pid) = pid else {
            let _ = std::fs::remove_file(&trigger);
            break;
        };
        if !trigger.is_file() {
            continue;
        }
        /* 一次按下只搬一次：先删掉，免得同一份触发在循环里被反复读到 */
        let _ = std::fs::remove_file(&trigger);
        #[cfg(windows)]
        thread::spawn(move || win_drag::follow_cursor(pid));
    }
}

/* 盯着上面那个文件：有新内容就把它翻成主窗口认识的事件。
 * 抽帧、写封面图、刷块面都在前端做（那边才知道是哪一块），这里只报时间点和那张图。 */
fn cover_watch(app: AppHandle, state: MpvState, trigger: PathBuf) {
    let mut last = String::new();
    loop {
        thread::sleep(Duration::from_millis(120));
        let alive = {
            let mut guard = state
                .running
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            match guard.as_mut() {
                Some(one) => !matches!(one.child.try_wait(), Ok(Some(_))),
                None => false,
            }
        };
        if !alive {
            let _ = std::fs::remove_file(&trigger);
            let _ = std::fs::remove_file(cover_shot(&trigger));
            break;
        }
        let text = std::fs::read_to_string(&trigger).unwrap_or_default();
        let text = text.trim().to_string();
        if text.is_empty() || text == last {
            continue;
        }
        last = text.clone();
        /* 一行四段：`<秒> <片宽> <片高> <mpv 存的那张图>`。
         * 路径里可能有空格（用户名），所以最多切四段，最后一段整体当路径。 */
        let mut parts = text.splitn(4, char::is_whitespace);
        let time = parts
            .next()
            .and_then(|one| one.parse::<f64>().ok())
            .unwrap_or(0.0);
        let vw = parts.next().and_then(|one| one.trim().parse::<u32>().ok());
        let vh = parts.next().and_then(|one| one.trim().parse::<u32>().ok());
        let shot = parts
            .next()
            .map(|one| one.trim().to_string())
            .filter(|one| !one.is_empty())
            .map(PathBuf::from)
            .filter(|one| one.is_file());
        let _ = app.emit_to(
            "main",
            "inspace:video-set-cover",
            serde_json::json!({
                "time": time,
                "vw": vw,
                "vh": vh,
                "shot": shot.map(|one| one.display().to_string()),
            }),
        );
    }
}

/* 往播放窗口发一条 script-message。
 * 每次现开一条管道连接再关：mpv 允许挂多个客户端，这样任何一端失联都只影响这一次调用，
 * 不会像常驻连接那样把后面的提示全堵在后面。 */
fn say_raw(name: &str, args: &[String]) -> Result<(), String> {
    let mut file = ipc_connect()?;
    let mut parts = vec![json_str("script-message"), json_str(name)];
    for one in args {
        parts.push(json_str(one));
    }
    let line = format!("{{\"command\":[{}]}}\n", parts.join(","));
    file.write_all(line.as_bytes())
        .map_err(|error| format!("发送失败：{error}"))?;
    let _ = file.flush();
    Ok(())
}

/* 播放窗口里的一行提示（抽帧成功/失败之类）。
 * 和 mpv_say 一样临时连一条管道：不占着共享连接，也不会因为对端不读而卡住。 */
#[tauri::command]
pub async fn mpv_toast(message: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || say_raw("inspace-toast", &[message]))
        .await
        .map_err(|error| error.to_string())?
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

/* 自绘的标题栏和控制条：mpv 自带 OSC 的样子和旧播放窗口差得远，整个换成这个脚本画。 */
fn osc_script(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(dir) = app.path().resource_dir() {
        let path = dir.join("mpv").join("scripts").join("inspace-osc.lua");
        if path.is_file() {
            return Some(path);
        }
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("mpv")
        .join("scripts")
        .join("inspace-osc.lua");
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
        /* 标题栏、边框、自带 OSC 全不要：界面归 inspace-osc.lua 画，才和旧播放窗口一致 */
        .arg("--osd-level=0")
        /* 四个角做圆角：走 Windows 的 DWM 系统圆角，对整个窗口生效（标题栏+画面+
        控制条一起圆）。corner-rounding 只圆视频渲染层、会留白色 artifact，不用。 */
        .arg("--window-corners=round")
        .arg("--border=no")
        .arg("--title-bar=no")
        /* mpv 自己的拖动会进 Win32 模态移动循环，和自绘标题栏的拖动抢；这里关掉，
         * 拖动由 Rust 那边跟手搬窗口（见 win_drag） */
        .arg("--window-dragging=no")
        .arg("--osc=no")
        .arg(format!("--title={name}"))
        /* osc 自绘标题栏读的是 media-title 属性；--title 只改窗口标题，
        force-media-title 才能把"视频名字"喂给脚本，别显示文件名 */
        .arg(format!("--force-media-title={name}"));
    if let Some(script) = osc_script(&app) {
        cmd.arg(format!("--script={}", script.display()));
    }
    if let Some(conf) = input_conf(&app) {
        cmd.arg(format!("--input-conf={}", conf.display()));
    }
    let pipe = ipc_pipe();
    cmd.arg(format!("--input-ipc-server={pipe}"));
    /* 面板脚本把"设为封面"的请求写在哪个文件上：脚本自己猜不出 temp 目录，用环境变量告诉它 */
    let trigger = cover_trigger();
    let _ = std::fs::remove_file(&trigger);
    cmd.env("INSPACE_COVER_TRIGGER", &trigger);
    /* 同一时刻由 mpv 自己截的那张原图落在这儿，Rust 再裁黑边、缩成封面 */
    let shot = cover_shot(&trigger);
    let _ = std::fs::remove_file(&shot);
    cmd.env("INSPACE_COVER_SHOT", &shot);
    /* 界面状态落哪个文件：MCP 的 player 工具靠它看菜单/提示/布局 */
    let ui_state = ui_state_path();
    let _ = std::fs::remove_file(&ui_state);
    cmd.env("INSPACE_UI_STATE", &ui_state);
    /* 标题栏拖动的触发文件 */
    let drag = drag_trigger();
    let _ = std::fs::remove_file(&drag);
    cmd.env("INSPACE_DRAG_TRIGGER", &drag);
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
    let mpv_pid = child.id();

    /* 换掉 mpv 自带的播放键图标：窗口建好后用 Win32 设成同心环（同源无限画布）。
    窗口要等一会儿才出现，放到后台线程轮询，别挡住开片。 */
    #[cfg(windows)]
    thread::spawn(move || win_drag::apply_icon(mpv_pid));

    let mut guard = state
        .running
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *guard = Some(Running {
        child,
        path,
        title: name,
    });
    drop(guard);

    let watch_state = state.inner().clone();
    let watch_app = app.clone();
    thread::spawn(move || cover_watch(watch_app, watch_state, trigger));
    let drag_state = state.inner().clone();
    thread::spawn(move || drag_watch(drag_state, drag));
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
    drop(guard);
    let _ = std::fs::remove_file(ui_state_path());
}

#[tauri::command]
pub fn video_player_open(state: State<'_, MpvState>) -> bool {
    alive(&state)
}

fn alive(state: &MpvState) -> bool {
    let mut guard = state
        .running
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    match guard.as_mut() {
        Some(one) => !matches!(one.child.try_wait(), Ok(Some(_))),
        None => false,
    }
}

/* ---------- 给 MCP / 自动化用的两条通道 ----------
 * 播放窗口不再是 WebView，前端点不到它，界面脚本也喊不回 Rust，于是各开一条 IPC 连接：
 * mpv_say 往里发 script-message（让界面脚本干活），mpv_probe 把 mpv 的属性当状态读。
 * mpv 允许同时挂多个 IPC 客户端，所以另开一条连接不会打断 ipc_loop 那条。 */
fn json_str(text: &str) -> String {
    let mut out = String::from("\"");
    for one in text.chars() {
        match one {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            other if (other as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", other as u32)),
            other => out.push(other),
        }
    }
    out.push('"');
    out
}

fn ipc_connect() -> Result<std::fs::File, String> {
    let pipe = ipc_pipe();
    for _ in 0..60 {
        if let Ok(file) = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&pipe)
        {
            return Ok(file);
        }
        thread::sleep(Duration::from_millis(100));
    }
    Err("连不上播放窗口".to_string())
}

/// 给播放窗口的界面脚本发一条 script-message
#[tauri::command]
pub async fn mpv_say(
    state: State<'_, MpvState>,
    name: String,
    args: Vec<String>,
) -> Result<(), String> {
    if !alive(&state) {
        return Err("播放窗口没开".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || say_raw(&name, &args))
        .await
        .map_err(|error| error.to_string())?
}

/* 界面状态文件：lua 把"菜单开没开、提示写的什么、布局尺寸"写这儿，
 * MCP 的 player 工具读它。mpv 的 user-data 走 IPC 读不到，只能让脚本落盘。 */
fn ui_state_path() -> PathBuf {
    std::env::temp_dir().join(format!("inspace-mpv-ui-{}.json", std::process::id()))
}

/// 一次读一批 mpv 属性，拼成一个 JSON 对象回给前端（缺的给 null）
/// 同步命令会占着主线程，读管道又是阻塞的，所以整段丢到阻塞线程池里跑
#[tauri::command]
pub async fn mpv_probe(state: State<'_, MpvState>, names: Vec<String>) -> Result<String, String> {
    if !alive(&state) {
        return Err("播放窗口没开".to_string());
    }
    let ui = ui_state_path();
    tauri::async_runtime::spawn_blocking(move || probe_raw(&names, &ui))
        .await
        .map_err(|error| error.to_string())?
}

fn probe_raw(names: &[String], ui_state: &PathBuf) -> Result<String, String> {
    let file = ipc_connect()?;
    /* 读管道是阻塞的：mpv 万一把某条请求吞了，这里就会永远等下去，
     * 整个 MCP 也跟着一起僵死。所以丢到线程里读，本线程限时收货。 */
    let wanted = names.to_vec();
    let (sender, receiver) = std::sync::mpsc::channel::<Vec<String>>();
    thread::spawn(move || {
        let mut writer = match file.try_clone() {
            Ok(one) => one,
            Err(_) => return,
        };
        let mut reader = BufReader::new(file);
        let mut out: Vec<String> = Vec::new();
        for (index, name) in wanted.iter().enumerate() {
            let id = index + 1;
            let line = format!(
                "{{\"command\":[\"get_property\",{}],\"request_id\":{}}}\n",
                json_str(name),
                id
            );
            if writer.write_all(line.as_bytes()).is_err() {
                break;
            }
            let _ = writer.flush();
            let mut value = "null".to_string();
            for _ in 0..8 {
                let mut buffer = String::new();
                if reader.read_line(&mut buffer).unwrap_or(0) == 0 {
                    break;
                }
                let text = buffer.trim();
                if text.is_empty() {
                    continue;
                }
                let Ok(parsed) = serde_json::from_str::<serde_json::Value>(text) else {
                    continue;
                };
                if parsed.get("request_id").and_then(|one| one.as_u64()) != Some(id as u64) {
                    /* 事件、别的客户端的动静：跳过 */
                    continue;
                }
                value = parsed
                    .get("data")
                    .map(|one| one.to_string())
                    .unwrap_or_else(|| "null".to_string());
                break;
            }
            out.push(format!("{}:{}", json_str(name), value));
        }
        let _ = sender.send(out);
    });
    let mut out = receiver
        .recv_timeout(Duration::from_millis(1500))
        .map_err(|_| "播放窗口没回话".to_string())?;
    /* 界面那份状态是脚本写的 JSON，能解析就挂成 ui */
    let ui = std::fs::read_to_string(ui_state).unwrap_or_default();
    let ui = ui.trim();
    if !ui.is_empty() && serde_json::from_str::<serde_json::Value>(ui).is_ok() {
        out.push(format!("\"ui\":{ui}"));
    }
    Ok(format!("{{{}}}", out.join(",")))
}

/* ---------- 截一张播放窗口 ----------
 * 播放窗口不是 WebView，前端和 MCP 都拿不到它的 DOM，但画面本身能截：
 * mpv 的 screenshot-to-file 走 IPC，把 PNG 落到临时目录，这里读出来转 base64 回给 MCP。
 * mode = "window" 连自绘控件条（ASS/OSD）一起截，"video" 只有画面。
 * 截图是异步入队的，所以落盘要等：轮询文件大小，连续两次一样才算写完。 */
fn shot_dir() -> PathBuf {
    std::env::temp_dir().join("inspace-mpv-shot")
}

fn snap_raw(mode: &str) -> Result<Vec<u8>, String> {
    let dir = shot_dir();
    std::fs::create_dir_all(&dir).map_err(|error| format!("建截图目录失败：{error}"))?;
    /* 顺手清掉十分钟前的旧图，免得临时目录里堆一堆 */
    if let Ok(entries) = std::fs::read_dir(&dir) {
        let now = std::time::SystemTime::now();
        for entry in entries.flatten() {
            let old = entry
                .metadata()
                .and_then(|one| one.modified())
                .ok()
                .and_then(|one| now.duration_since(one).ok())
                .map(|one| one.as_secs() > 600)
                .unwrap_or(false);
            if old {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|one| one.as_millis())
        .unwrap_or(0);
    let path = dir.join(format!("shot-{stamp}.png"));
    let _ = std::fs::remove_file(&path);

    let mut file = ipc_connect()?;
    let line = format!(
        "{{\"command\":[\"screenshot-to-file\",{},{}]}}\n",
        json_str(&path.to_string_lossy()),
        json_str(mode)
    );
    file.write_all(line.as_bytes())
        .map_err(|error| format!("让播放窗口截图失败：{error}"))?;
    let _ = file.flush();
    drop(file);

    let mut last = 0u64;
    for _ in 0..60 {
        thread::sleep(Duration::from_millis(50));
        let size = std::fs::metadata(&path).map(|one| one.len()).unwrap_or(0);
        if size > 0 && size == last {
            let bytes = std::fs::read(&path).map_err(|error| format!("读截图失败：{error}"))?;
            let _ = std::fs::remove_file(&path);
            return Ok(bytes);
        }
        last = size;
    }
    Err("播放窗口没有交出截图".to_string())
}

/// 截播放窗口，回 base64 PNG（MCP 的 image content 要的就是这个）
#[tauri::command]
pub async fn mpv_snap(state: State<'_, MpvState>, mode: Option<String>) -> Result<String, String> {
    if !alive(&state) {
        return Err("播放窗口没开".to_string());
    }
    let mode = match mode.as_deref() {
        Some("video") => "video",
        _ => "window",
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || snap_raw(mode))
        .await
        .map_err(|error| error.to_string())??;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(data)
}
