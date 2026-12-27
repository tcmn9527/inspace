mod app_fonts;
mod canvas;
mod capture;
mod clipboard;
mod comfyui;
mod db;
mod ebook;
mod ffmpeg;
mod gen_core;
mod imageapi;
mod mcp;
mod mpv;
mod music;
mod store;
mod tt_templates;
mod videogen;
mod wx_elements;
mod wx_import;
mod wx_templates;

use std::sync::Arc;
use tauri::Manager;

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

/* 给设置页「关于」用的版本号，直接取 Cargo 包版本，和 tauri.conf.json 保持一致 */
#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/* 绿色免安装版：exe 同目录放一个 portable.txt 标记。存在时数据全部落在 exe 旁的
   data 目录（跟着文件夹走，插 U 盘能用），不存在就走正常的 %APPDATA%。
   打包脚本在 zip 根目录写这个标记，安装版不带，所以两种发行版共用一套代码。 */
pub(crate) const PORTABLE_MARKER: &str = "portable.txt";
pub(crate) const PORTABLE_DATA_DIR: &str = "data";

pub(crate) fn is_portable() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join(PORTABLE_MARKER).is_file()))
        .unwrap_or(false)
}

/* 应用数据目录：绿色版 = exe 旁 data/，安装版 = 系统 app_data_dir。
   所有需要这个目录的地方都走这儿，别再各自调 app.path().app_data_dir()。 */
pub(crate) fn resolve_data_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    if is_portable() {
        let exe = std::env::current_exe().map_err(|e| format!("找不到程序目录：{e}"))?;
        let dir = exe
            .parent()
            .ok_or_else(|| "找不到程序所在目录".to_string())?
            .join(PORTABLE_DATA_DIR);
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
        Ok(dir)
    } else {
        app.path()
            .app_data_dir()
            .map_err(|e| format!("无法解析应用数据目录：{e}"))
    }
}

/* 前端据此切换更新行为：绿色版不调用安装器，提示手动下载 zip 覆盖。 */
#[tauri::command]
fn app_is_portable() -> bool {
    is_portable()
}

/* 设置是独立窗口：已经开着就把它提到前面，page 指定落在哪一页（如主题）。
窗口不带系统边框，标题栏和拖动区由 settings.html 自己画，和主窗口一套风格。
这个命令必须是 async：创建窗口要回主线程，同步命令会把 IPC 那条线程钉住等它，
主窗口的 WebView 也跟着一起卡死。 */
#[tauri::command]
async fn open_settings_window(
    app: tauri::AppHandle,
    page: Option<String>,
    bg: Option<[u8; 3]>,
) -> Result<(), String> {
    use tauri::Emitter;
    let page = page.filter(|value| !value.is_empty());
    let [br, bgc, bb] = bg.unwrap_or([20, 20, 20]);
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.set_background_color(Some(tauri::window::Color(br, bgc, bb, 255)));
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
        /* 原生窗口底色跟着当前主题走：WebView 首帧之前也不会先露一截白底 */
        .background_color(tauri::window::Color(br, bgc, bb, 255))
        /* 先建隐藏窗口，页面 load 完成（模块脚本已执行、首帧就绪）立刻 show。
           不能用前端 rAF：隐藏窗口里 rAF 会被浏览器节流，反而要等兜底定时器。 */
        .visible(false)
        .on_page_load(|window, payload| {
          if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
            let _ = window.show();
          }
        })
        .shadow(true)
        .center()
        .build()
        .map_err(|error| error.to_string())?;
    if let Some(window) = app.get_webview_window("settings") {
        fit_window_to_screen(&window, 720.0, 520.0);
        let _ = window.center();
        /* 兜底：页面事件没来时也别让窗口一直藏着 */
        let fallback = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(500));
            let _ = fallback.show();
        });
    }
    Ok(())
}

/* URL query 里的值要转义：片名和路径都可能有中文、空格、& 号和 # 号 */

/* WebView2 的「轻扫导航」手势：触摸板/触摸屏左右滑动会触发浏览器前进/后退，
   用户会在输入框拖选文字松手时误触发，导致页面被导航走、弹窗/文章层消失。
   前端 preventDefault 拦不住这层原生手势，只能在 WebView2 环境创建前用命令行开关关掉。
   IsSwipeNavigationEnabled 在较新 Runtime 上有回归失效，改用 disable-features 更可靠。
   注意是「追加」到已有参数（dev 模式这里带着 --remote-debugging-port），别覆盖掉。 */
#[cfg(windows)]
fn disable_webview_gestures() {
    const FLAGS: &str = "--disable-features=OverscrollHistoryNavigation,ElasticOverscroll";
    let merged = match std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        Ok(old) if !old.trim().is_empty() => format!("{} {}", old.trim(), FLAGS),
        _ => FLAGS.to_string(),
    };
    // SAFETY: 在任何 WebView2 环境/窗口创建之前、单线程启动阶段设置一次，无并发读写。
    unsafe { std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged) };
}

/// 复制正文前把主窗口拉到前台：WebView2 在窗口失焦时会拒绝 execCommand('copy')
/// 和 clipboard.write（NotAllowedError: Document is not focused）。
#[tauri::command]
fn wx_focus_window(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    disable_webview_gestures();
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = resolve_data_dir(&app.handle())?;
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
            // 生图：只剩远端 API 一条路，状态里放接口配置和并行任务
            app.manage(gen_core::init(&db_state));
            app.manage(videogen::init(data_root.clone(), &db_state));
            app.manage(music::init(&db_state));
            app.manage(mpv::init(&app.handle()));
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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_version,
            app_is_portable,
            open_settings_window,
            app_fonts::app_fonts_list,
            app_fonts::app_fonts_pick,
            app_fonts::app_fonts_import,
            app_fonts::app_fonts_delete,
            wx_focus_window,
            clipboard::clipboard_write_html,
            wx_elements::wx_elements_list,
            wx_elements::wx_elements_save,
            wx_elements::wx_elements_update,
            wx_elements::wx_elements_delete,
            tt_templates::tt_template_list,
            tt_templates::tt_template_read,
            tt_templates::tt_template_save,
            tt_templates::tt_template_delete,
            wx_templates::wx_template_list,
            wx_templates::wx_template_read,
            wx_templates::wx_template_save,
            wx_templates::wx_template_delete,
            mpv::open_video_player,
            mpv::close_video_player,
            mpv::video_player_open,
            mpv::mpv_toast,
            mpv::mpv_say,
            mpv::mpv_probe,
            mpv::mpv_snap,
            music::music_state,
            music::music_enqueue,
            music::music_play_default,
            music::music_play_single,
            music::music_play_playlist,
            music::music_forget_playlist,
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
            canvas::canvas_wx_panels,
            canvas::canvas_save_camera,
            canvas::canvas_set_page_width,
            canvas::canvas_set_background,
            canvas::canvas_rename,
            canvas::canvas_copy,
            canvas::canvas_move,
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
            canvas::canvas_delete_note_assets,
            canvas::canvas_prune_note_assets,
            canvas::canvas_read_picture,
            canvas::canvas_write_picture,
            canvas::canvas_delete_picture,
            canvas::canvas_read_gen,
            canvas::canvas_write_gen,
            canvas::canvas_delete_gen,
            canvas::canvas_duplicate_media,
            canvas::canvas_duplicate_picture_image,
            canvas::canvas_duplicate_file_assets,
            canvas::canvas_save_audio,
            canvas::canvas_pick_audio,
            canvas::canvas_pick_audios,
            canvas::canvas_import_audio,
            canvas::canvas_audio_url,
            canvas::canvas_audio_lyrics,
            canvas::canvas_save_audio_lyric_candidate,
            canvas::canvas_pick_audio_lyrics,
            canvas::canvas_delete_audio_lyrics,
            canvas::canvas_delete_audio,
            canvas::canvas_import_playlist_audio,
            canvas::canvas_save_playlist_audio,
            canvas::canvas_playlist_audio_url,
            canvas::canvas_delete_playlist_track,
            canvas::canvas_delete_playlist,
            canvas::canvas_duplicate_playlist,
            canvas::canvas_playlist_audio_lyrics,
            canvas::canvas_pick_playlist_audio_lyrics,
            canvas::canvas_save_playlist_audio_lyric_candidate,
            canvas::canvas_video_info,
            canvas::canvas_pick_video,
            canvas::canvas_copy_video,
            canvas::canvas_cancel_video_copy,
            canvas::canvas_video_url,
            canvas::canvas_video_cover,
            canvas::canvas_video_cover_from_shot,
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
            canvas::canvas_read_text_file,
            canvas::canvas_file_preview,
            canvas::canvas_file_text_chunk,
            canvas::canvas_file_url,
            canvas::canvas_file_body,
            canvas::canvas_file_write_back,
            canvas::wx_article_read,
            canvas::wx_article_assets,
            canvas::wx_article_save,
            canvas::wx_article_export,
            canvas::wx_article_delete_assets,
            canvas::tt_article_read,
            canvas::tt_article_assets,
            canvas::tt_article_save,
            canvas::tt_article_export,
            canvas::tt_article_delete_assets,
            canvas::tt_article_export_docx,
            canvas::canvas_reveal_file,
            canvas::canvas_open_file,
            canvas::canvas_delete_file,
            canvas::canvas_file_exists,
            canvas::canvas_db_inspect,
            canvas::canvas_db_table_rows,
            canvas::canvas_db_query,
            canvas::canvas_db_save_table,
            canvas::canvas_db_create_table,
            canvas::canvas_db_alter_table,
            canvas::canvas_db_drop_table,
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
            ffmpeg::ffmpeg_status,
            ffmpeg::ffmpeg_reveal,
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
            wx_import::wx_article_fetch_link,
            wx_import::wx_article_fetch_image,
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
            canvas::canvas_export_reveal,
            capture::webview_capture,
            capture::window_capture_by_label,
            mcp::mcp_register_tools,
            mcp::mcp_reply,
            mcp::mcp_info,
            mcp::mcp_reset_token
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_, _| {});
}
