mod assistant;
mod assistant_skills;
mod canvas;
mod capture;
mod comfyui;
mod cosmos;
mod db;
mod ebook;
mod ffmpeg;
mod imageapi;
mod gen_core;
mod mcp;
mod music;
mod store;
mod videogen;

use std::sync::Arc;
use tauri::Manager;

/* F10 是 WebView2 的浏览器加速键（菜单栏焦点），页面拿不到它的 keydown。
   在控制器层把这一次拦下来，再通知前端切换软件头部。 */
#[cfg(windows)]
fn listen_f10_toggle(app: &tauri::AppHandle) {
    use tauri::Emitter;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2AcceleratorKeyPressedEventArgs, ICoreWebView2Controller,
        COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN, COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN,
        COREWEBVIEW2_PHYSICAL_KEY_STATUS,
    };
    use webview2_com::AcceleratorKeyPressedEventHandler;

    const VK_F10: u32 = 0x79;

    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let app = tauri::AppHandle::clone(app);
    let _ = window.with_webview(move |platform| {
        let controller = platform.controller();
        let mut token = 0i64;
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(
            move |_controller: Option<ICoreWebView2Controller>,
                  args: Option<ICoreWebView2AcceleratorKeyPressedEventArgs>| {
                let Some(args) = args else { return Ok(()) };
                let mut key = 0u32;
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
                let mut status: COREWEBVIEW2_PHYSICAL_KEY_STATUS = unsafe { std::mem::zeroed() };
                unsafe {
                    args.VirtualKey(&mut key)?;
                    args.KeyEventKind(&mut kind)?;
                    args.PhysicalKeyStatus(&mut status)?;
                    if key == VK_F10 {
                        args.SetHandled(true)?;
                    }
                }
                /* F10 到的是系统键（SYSTEM_KEY_DOWN），不是普通 KEY_DOWN */
                let down = kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                    || kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN;
                if key == VK_F10 && down && status.RepeatCount <= 1 {
                    let _ = app.emit("inspace:toggle-titlebar", ());
                }
                Ok(())
            },
        ));
        unsafe {
            let _ = controller.add_AcceleratorKeyPressed(&handler, &mut token);
        }
    });
}

/// 初始化窗口不许比屏幕大：先把最小尺寸压到屏幕以内（否则最小值会顶着窗口超出屏幕），
/// 再把当前客户区物理尺寸夹到显示器物理尺寸内。位置/居中由调用方自己定。
fn fit_window_to_screen(w: &tauri::WebviewWindow, min_w: f64, min_h: f64) {
    let monitor = w
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| w.app_handle().primary_monitor().ok().flatten());
    let Some(m) = monitor else { return };
    let ms = m.size();
    let scale = m.scale_factor().max(0.1);
    let logical_w = ms.width as f64 / scale;
    let logical_h = ms.height as f64 / scale;
    let _ = w.set_min_size(Some(tauri::LogicalSize::new(
        logical_w.min(min_w),
        logical_h.min(min_h),
    )));
    if let Ok(inner) = w.inner_size() {
        let cw = inner.width.min(ms.width);
        let ch = inner.height.min(ms.height);
        if cw != inner.width || ch != inner.height {
            let _ = w.set_size(tauri::PhysicalSize::new(cw, ch));
        }
    }
}

/* 设置是独立窗口：已经开着就把它提到前面，page 指定落在哪一页（如主题）。
   窗口不带系统边框，标题栏和拖动区由 settings.html 自己画，和主窗口一套风格。
   这个命令必须是 async：创建窗口要回主线程，同步命令会把 IPC 那条线程钉住等它，
   主窗口的 WebView 也跟着一起卡死。 */
#[tauri::command]
async fn open_settings_window(app: tauri::AppHandle, page: Option<String>) -> Result<(), String> {
    use tauri::Emitter;
    let page = page.filter(|value| !value.is_empty());
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(page) = page.as_deref() {
            let _ = window.emit("inspace:settings-page", page);
        }
        return Ok(());
    }
    let url = match page {
        Some(page) => tauri::WebviewUrl::App(format!("settings.html?page={page}").into()),
        None => tauri::WebviewUrl::App("settings.html".into()),
    };
    tauri::WebviewWindowBuilder::new(&app, "settings", url)
        .title("设置")
        .inner_size(880.0, 620.0)
        .min_inner_size(720.0, 520.0)
        .resizable(true)
        .decorations(false)
        .shadow(true)
        .center()
        .build()
        .map_err(|error| error.to_string())?;
    if let Some(window) = app.get_webview_window("settings") {
        fit_window_to_screen(&window, 720.0, 520.0);
        let _ = window.center();
    }
    Ok(())
}

/* URL query 里的值要转义：片名和路径都可能有中文、空格、& 号和 # 号 */
fn url_encode(raw: &str) -> String {
    let mut out = String::new();
    for byte in raw.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/* 视频播放走独立窗口：和主窗口同级，能在桌面上随便拖，
   置顶时也是真的压在所有程序之上（不是画布内的一层浮层）。
   无边框，标题栏由 video.html 自己画，跟设置窗口一套做法。 */
#[tauri::command]
async fn open_video_player(
    app: tauri::AppHandle,
    canvas: String,
    src: String,
    linked: bool,
    name: String,
) -> Result<(), String> {
    use tauri::Emitter;
    /* 窗口已经在：不重开，聚焦并让它换片 */
    if let Some(window) = app.get_webview_window("video-player") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit(
            "inspace:video-open",
            serde_json::json!({
                "canvas": canvas,
                "src": src,
                "linked": linked,
                "name": name,
            }),
        );
        return Ok(());
    }
    let url = tauri::WebviewUrl::App(
        format!(
            "video.html?canvas={}&src={}&linked={}&name={}",
            url_encode(&canvas),
            url_encode(&src),
            if linked { "1" } else { "0" },
            url_encode(&name),
        )
        .into(),
    );
    tauri::WebviewWindowBuilder::new(&app, "video-player", url)
        .title(name)
        /* 720 宽按 16:9 算是 405 的画面；上下各留一条控制条的高度（48×2），
           画面居中之后底部那条正好给原生控件用，字幕不会被压。
           前端拿到真实比例后还会再精调一次。 */
        .inner_size(720.0, 537.0)
        .min_inner_size(320.0, 200.0)
        .resizable(true)
        .decorations(false)
        .shadow(true)
        .center()
        .build()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn close_video_player(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("video-player") {
        /* destroy 而不是 close：close 只是发关闭请求，会被窗口自己的
           onCloseRequested 接下来，还得再等一轮 */
        let _ = window.destroy();
    }
}

/* 窗口还在不在：主窗口重载过之后它记的"正在放哪一块"就空了，
   删块时要靠这个问一句后端，别把还开着的窗口落下 */
#[tauri::command]
fn video_player_open(app: tauri::AppHandle) -> bool {
    app.get_webview_window("video-player").is_some()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("无法解析应用数据目录：{e}"))?;
            let db_state = db::init_state(dir.clone())?;
            let store_state = store::init(dir.clone());
            // migrate 顺手把 SQLite 里记的数据根目录同步进 DataRoot 镜像，
            // 之后画布读的是同一个路径
            store::migrate(&db_state, &store_state)?;
            let data_root = store::root_handle(&store_state);
            app.manage(canvas::init(
                data_root.clone(),
                dir.join(store::LEGACY_CANVAS_DIR),
            )?);
            app.manage(data_root.clone());
            // 视频拷贝是后台线程在跑，用 Arc 包一层才既能在命令里读、又能挪进线程
            app.manage(Arc::new(canvas::VideoCopyJobs::default()));
            // 8K 贴图包的下载同样在后台线程跑，取消只改这份共享标志
            app.manage(Arc::new(cosmos::CosmosJobs::default()));
            // 生图：只剩远端 API 一条路，状态里放接口配置和并行任务
            app.manage(gen_core::init(&db_state));
            app.manage(videogen::init(data_root.clone(), &db_state));
            app.manage(music::init(&db_state));
            // 本地图生 3D：会话按需开、用完即放；取消只改这份共享标志
            // 换数据目录的搬运同理：进度在后台线程报，停止只改标志
            app.manage(Arc::new(store::RootMoveJobs::default()));
            app.manage(db_state);
            app.manage(store_state);
            /* MCP 服务跟着应用一起起：端口占不上不影响窗口，错误留给设置页说 */
            let config_dir = app
                .path()
                .app_config_dir()
                .map_err(|e| format!("无法解析应用配置目录：{e}"))?;
            app.manage(mcp::start(app.handle().clone(), config_dir));
            match app.get_webview_window("main") {
                Some(w) => {
                    /* 初始化一律不许比屏幕大：先压最小尺寸再夹当前尺寸 */
                    fit_window_to_screen(&w, 1000.0, 640.0);
                    /* 仅开发时按用户调好的布局开窗：左上角 (0,0)、客户区 1752×793 逻辑像素，
                       夹在屏幕以内。tauri.conf.json 里的 1280×800 留给 release 打包，
                       那种情况窗口按配置居中。这里用 LogicalSize 而不是物理像素，
                       换一台不同 DPR 的显示器看到的还是同样大的一块画布。 */
                    #[cfg(debug_assertions)]
                    {
                        let (screen_w, screen_h) = w
                            .current_monitor()
                            .ok()
                            .flatten()
                            .or_else(|| app.primary_monitor().ok().flatten())
                            .map(|m| {
                                let size = m.size();
                                let scale = m.scale_factor().max(0.1);
                                (size.width as f64 / scale, size.height as f64 / scale)
                            })
                            .unwrap_or((1752.0, 793.0));
                        let _ = w.set_position(tauri::PhysicalPosition::new(0, 0));
                        let _ = w.set_size(tauri::LogicalSize::new(
                            1752.0f64.min(screen_w),
                            793.0f64.min(screen_h),
                        ));
                    }
                    #[cfg(not(debug_assertions))]
                    {
                        let _ = w.center();
                    }
                    eprintln!(
                        "[diag] scale_factor={:.3} inner={:?} outer={:?}",
                        w.scale_factor().unwrap_or(1.0),
                        w.inner_size(),
                        w.outer_size()
                    );
                    if let Ok(ms) = app.available_monitors() {
                        for m in ms {
                            eprintln!(
                                "[diag] monitor scale={:.3} size={:?}",
                                m.scale_factor(),
                                m.size()
                            );
                        }
                    }
                }
                None => eprintln!("[diag] no main window in setup"),
            }
            #[cfg(windows)]
            listen_f10_toggle(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_settings_window,
            open_video_player,
            close_video_player,
            video_player_open,
            music::music_state,
            music::music_enqueue,
            music::music_select,
            music::music_remove,
            music::music_clear,
            music::music_set_mode,
            music::music_position,
            music::music_playlists,
            music::music_playlist_create,
            music::music_playlist_rename,
            music::music_playlist_delete,
            music::music_playlist_add,
            music::music_playlist_remove,
            music::music_playlist_apply,
            music::music_forget_panel,
            music::open_music_player,
            music::music_player_open,
            music::close_music_player,
            store::data_root,
            store::data_pick_root,
            store::data_default_root,
            store::data_stats,
            store::data_set_root,
            store::data_root_cancel,
            store::data_reveal,
            canvas::canvas_list,
            canvas::canvas_tree,
            canvas::canvas_create,
            canvas::canvas_open,
            canvas::canvas_panel_index,
            canvas::canvas_save_items,
            canvas::canvas_patch_item,
            canvas::canvas_search,
            canvas::canvas_save_camera,
            canvas::canvas_set_page_width,
            canvas::canvas_rename,
            canvas::canvas_copy,
            canvas::canvas_delete,
            canvas::canvas_group_create,
            canvas::canvas_group_rename,
            canvas::canvas_group_delete,
            canvas::canvas_group_reveal,
            canvas::canvas_export,
            canvas::canvas_import,
            canvas::canvas_export_file,
            canvas::canvas_save_image,
            canvas::canvas_pick_image,
            canvas::canvas_import_image,
            canvas::canvas_image_url,
            canvas::canvas_image_urls,
            canvas::canvas_markdown_image_url,
            canvas::canvas_open_image,
            canvas::canvas_image_save_as,
            canvas::canvas_delete_image,
            canvas::canvas_save_note_image,
            canvas::canvas_read_note,
            canvas::canvas_write_note,
            canvas::canvas_duplicate_note,
            canvas::canvas_delete_note,
            canvas::canvas_read_picture,
            canvas::canvas_write_picture,
            canvas::canvas_delete_picture,
            canvas::canvas_read_gen,
            canvas::canvas_write_gen,
            canvas::canvas_delete_gen,
            canvas::canvas_reveal_block,
            canvas::canvas_duplicate_media,
            canvas::canvas_duplicate_picture_image,
            canvas::canvas_duplicate_file_assets,
            canvas::canvas_save_audio,
            canvas::canvas_pick_audio,
            canvas::canvas_import_audio,
            canvas::canvas_audio_url,
            canvas::canvas_audio_lyrics,
            canvas::canvas_save_audio_lyric_candidate,
            canvas::canvas_pick_audio_lyrics,
            canvas::canvas_delete_audio_lyrics,
            canvas::canvas_delete_audio,
            canvas::canvas_video_info,
            canvas::canvas_pick_video,
            canvas::canvas_copy_video,
            canvas::canvas_cancel_video_copy,
            canvas::canvas_video_url,
            canvas::canvas_video_cover,
            canvas::canvas_video_probe,
            canvas::canvas_audio_fix,
            canvas::canvas_delete_video,
            canvas::canvas_file_info,
            canvas::canvas_create_file,
            canvas::canvas_rename_file,
            canvas::canvas_file_types,
            canvas::canvas_pick_file,
            canvas::canvas_pick_csv,
            canvas::canvas_import_file,
            canvas::canvas_copy_file,
            canvas::canvas_file_text,
            canvas::canvas_read_text_file,
            canvas::canvas_file_preview,
            canvas::canvas_file_text_chunk,
            canvas::canvas_file_url,
            canvas::canvas_file_body,
            canvas::canvas_file_write_back,
            canvas::canvas_reveal_file,
            canvas::canvas_delete_file,
            canvas::canvas_file_exists,
            canvas::canvas_ebook_info,
            canvas::canvas_ebook_toc,
            canvas::canvas_ebook_chapter,
            canvas::canvas_cover_epub,
            canvas::canvas_cover_from_path,
            canvas::canvas_cover_from_image,
            canvas::canvas_cover_put,
            canvas::canvas_cover_remove,
            canvas::canvas_cover_path,
            canvas::canvas_cover_data,
            canvas::canvas_cover_prune,
            canvas::canvas_note_write_back,
            ffmpeg::ffmpeg_status,
            ffmpeg::ffmpeg_reveal,
            cosmos::cosmos_tex_status,
            cosmos::cosmos_tex_upgrade,
            cosmos::cosmos_tex_cancel,
            cosmos::cosmos_tex_reset,
            cosmos::cosmos_tex_read,
            gen_core::gen_status,
            gen_core::gen_defaults,
            gen_core::gen_defaults_set,
            gen_core::gen_defaults_reset,
            imageapi::gen_api_get,
            imageapi::gen_api_set,
            imageapi::gen_api_models,
            imageapi::gen_comfy_probe,
            videogen::gen_video_api_get,
            videogen::gen_video_api_set,
            videogen::gen_video_models,
            videogen::gen_video_status,
            videogen::gen_video_start,
            videogen::gen_video_cancel,
            gen_core::gen_start,
            gen_core::gen_cancel,
            canvas::canvas_reveal,
            canvas::canvas_image_data,
            canvas::canvas_export_save,
            canvas::canvas_open_export,
            canvas::canvas_export_pick_dir,
            canvas::canvas_export_write,
            canvas::canvas_export_write_path,
            canvas::canvas_export_auto,
            canvas::canvas_export_cards,
            canvas::canvas_export_reveal,
            capture::webview_capture,
            assistant::assistant_api_get,
            assistant::assistant_api_status,
            assistant::assistant_api_set,
            assistant::assistant_models,
            assistant::assistant_model_vision,
            assistant::assistant_chat,
            assistant::assistant_cancel,
            assistant_skills::assistant_skills_list,
            assistant_skills::assistant_skills_dir,
            assistant_skills::assistant_skill_read,
            assistant_skills::assistant_skill_save,
            assistant_skills::assistant_skill_delete,
            assistant_skills::assistant_skill_import,
            mcp::mcp_register_tools,
            mcp::mcp_reply,
            mcp::mcp_info,
            mcp::mcp_reset_token
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_, _| {});
}
