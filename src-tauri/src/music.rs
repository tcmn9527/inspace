//! 独立音乐播放器窗口与共享播放队列。

use std::sync::{Arc, Mutex};
use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};

use crate::db::{self, DbState};

const STATE_KEY: &str = "music_player_state";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicTrack {
    pub key: String,
    pub canvas: String,
    pub item_id: String,
    pub src: String,
    pub linked: bool,
    pub title: String,
    pub artist: String,
    pub category: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MusicData {
    #[serde(default)]
    queue: Vec<MusicTrack>,
    #[serde(default)]
    current: Option<String>,
    #[serde(default = "default_mode")]
    mode: String,
    #[serde(default)]
    position: f64,
    #[serde(default = "default_volume")]
    volume: f64,
}

fn default_mode() -> String {
    "sequential".to_string()
}

fn default_volume() -> f64 {
    0.8
}

impl Default for MusicData {
    fn default() -> Self {
        Self {
            queue: Vec::new(),
            current: None,
            mode: default_mode(),
            position: 0.0,
            volume: default_volume(),
        }
    }
}

#[derive(Clone)]
pub struct MusicState {
    data: Arc<Mutex<MusicData>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicSnapshot {
    queue: Vec<MusicTrack>,
    current: Option<String>,
    mode: String,
    position: f64,
    volume: f64,
    window_open: bool,
    autoplay: bool,
}

impl MusicData {
    fn snapshot(&self, window_open: bool, autoplay: bool) -> MusicSnapshot {
        MusicSnapshot {
            queue: self.queue.clone(),
            current: self.current.clone(),
            mode: self.mode.clone(),
            position: self.position,
            volume: self.volume,
            window_open,
            autoplay,
        }
    }
}

fn panel_key(canvas: &str, item_id: &str) -> String {
    format!("{canvas}|{item_id}")
}

/// 旧队列按“画布 + 文件路径”做 key，同一音频的多个面板会撞成一首。
/// 启动时迁到面板 id，保证每个音乐面板拥有自己的歌词和队列位置。
fn normalize_panel_keys(data: &mut MusicData) {
    let old_current = data.current.clone();
    let keys: HashMap<String, String> = data
        .queue
        .iter()
        .map(|track| (track.key.clone(), panel_key(&track.canvas, &track.item_id)))
        .collect();
    for track in &mut data.queue {
        track.key = panel_key(&track.canvas, &track.item_id);
    }
    if let Some(current) = old_current {
        data.current = keys.get(&current).cloned().or_else(|| data.queue.first().map(|t| t.key.clone()));
    }
}

pub fn init(db: &DbState) -> MusicState {
    let mut data = db
        .0
        .lock()
        .ok()
        .and_then(|conn| db::read_setting(&conn, STATE_KEY))
        .and_then(|text| serde_json::from_str::<MusicData>(&text).ok())
        .unwrap_or_default();
    normalize_panel_keys(&mut data);
    MusicState { data: Arc::new(Mutex::new(data)) }
}

fn snapshot(
    app: &tauri::AppHandle,
    state: &MusicState,
    autoplay: bool,
) -> MusicSnapshot {
    let data = state.data.lock().unwrap_or_else(|p| p.into_inner()).clone();
    data.snapshot(app.get_webview_window("audio-player").is_some(), autoplay)
}

fn persist(app: &tauri::AppHandle, state: &MusicState) {
    let data = state.data.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let Ok(text) = serde_json::to_string(&data) else {
        return;
    };
    let db = app.state::<DbState>();
    if let Ok(conn) = db.0.lock() {
        let _ = db::write_setting(&conn, STATE_KEY, &text);
    }
}

fn emit_state(app: &tauri::AppHandle, state: &MusicState, autoplay: bool) {
    let snap = snapshot(app, state, autoplay);
    let _ = app.emit_to("main", "inspace:music-state", &snap);
    if app.get_webview_window("audio-player").is_some() {
        let _ = app.emit_to("audio-player", "inspace:music-state", &snap);
    }
}

fn ensure_player(app: &tauri::AppHandle, autoplay: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("audio-player") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let url = tauri::WebviewUrl::App(
        if autoplay {
            "audio.html?autoplay=1"
        } else {
            "audio.html"
        }
        .into(),
    );
    tauri::WebviewWindowBuilder::new(app, "audio-player", url)
        .title("音乐播放器")
        .inner_size(600.0, 760.0)
        .min_inner_size(430.0, 560.0)
        .resizable(true)
        .decorations(false)
        .shadow(true)
        .center()
        .build()
        .map_err(|error| format!("打开音乐播放器失败：{error}"))?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueResult {
    added: usize,
    skipped: usize,
    was_open: bool,
    snapshot: MusicSnapshot,
}

#[tauri::command]
pub fn music_state(app: tauri::AppHandle, state: tauri::State<MusicState>) -> MusicSnapshot {
    snapshot(&app, &state, false)
}

#[tauri::command]
pub async fn music_enqueue(
    app: tauri::AppHandle,
    state: tauri::State<'_, MusicState>,
    tracks: Vec<MusicTrack>,
) -> Result<EnqueueResult, String> {
    let was_open = app.get_webview_window("audio-player").is_some();
    let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
    let existing: std::collections::HashSet<String> =
        data.queue.iter().map(|track| track.key.clone()).collect();
    let mut added = Vec::new();
    let mut skipped = 0;
    for track in tracks {
        if track.key.trim().is_empty() || existing.contains(&track.key) {
            skipped += 1;
            continue;
        }
        if added.iter().any(|one: &MusicTrack| one.key == track.key) {
            skipped += 1;
            continue;
        }
        added.push(track);
    }
    if added.is_empty() {
        drop(data);
        return Ok(EnqueueResult {
            added: 0,
            skipped,
            was_open,
            snapshot: snapshot(&app, &state, false),
        });
    }
    let first_key = added[0].key.clone();
    let added_count = added.len();
    data.queue.extend(added);
    let should_start = !was_open || data.current.is_none();
    if should_start {
        data.current = Some(first_key);
        data.position = 0.0;
    }
    drop(data);
    persist(&app, &state);
    if !was_open {
        ensure_player(&app, should_start)?;
    }
    emit_state(&app, &state, should_start);
    Ok(EnqueueResult {
        added: added_count,
        skipped,
        was_open,
        snapshot: snapshot(&app, &state, should_start),
    })
}

#[tauri::command]
pub fn music_select(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    key: String,
) -> MusicSnapshot {
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        if data.queue.iter().any(|track| track.key == key) {
            data.current = Some(key);
            data.position = 0.0;
        }
    }
    persist(&app, &state);
    emit_state(&app, &state, true);
    snapshot(&app, &state, true)
}

#[tauri::command]
pub fn music_remove(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    key: String,
) -> MusicSnapshot {
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        let current_removed = data.current.as_deref() == Some(key.as_str());
        let removed_at = data.queue.iter().position(|track| track.key == key);
        data.queue.retain(|track| track.key != key);
        if current_removed {
            data.current = removed_at.and_then(|at| {
                data.queue.get(at).or_else(|| data.queue.last()).map(|track| track.key.clone())
            });
            data.position = 0.0;
        } else if data.current.is_none() {
            data.current = data.queue.first().map(|track| track.key.clone());
        }
    }
    persist(&app, &state);
    emit_state(&app, &state, false);
    snapshot(&app, &state, false)
}

#[tauri::command]
pub fn music_clear(app: tauri::AppHandle, state: tauri::State<MusicState>) -> MusicSnapshot {
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        data.queue.clear();
        data.current = None;
        data.position = 0.0;
    }
    persist(&app, &state);
    emit_state(&app, &state, false);
    snapshot(&app, &state, false)
}

#[tauri::command]
pub fn music_set_mode(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    mode: String,
) -> MusicSnapshot {
    let mode = match mode.as_str() {
        "single" | "repeat-one" | "list-loop" | "shuffle" => mode,
        _ => "sequential".to_string(),
    };
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        data.mode = mode;
    }
    persist(&app, &state);
    emit_state(&app, &state, false);
    snapshot(&app, &state, false)
}

#[tauri::command]
pub fn music_position(
    state: tauri::State<MusicState>,
    key: String,
    position: f64,
    volume: Option<f64>,
) {
    let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
    if data.current.as_deref() == Some(key.as_str()) {
        data.position = position.max(0.0);
    }
    if let Some(volume) = volume {
        data.volume = volume.clamp(0.0, 1.0);
    }
}

#[tauri::command]
pub async fn open_music_player(app: tauri::AppHandle) -> Result<(), String> {
    ensure_player(&app, false)
}

#[tauri::command]
pub fn music_player_open(app: tauri::AppHandle) -> bool {
    app.get_webview_window("audio-player").is_some()
}

#[tauri::command]
pub fn close_music_player(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("audio-player") {
        let _ = window.destroy();
    }
}

