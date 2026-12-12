//! 独立音乐播放器窗口与共享播放队列。

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};

use crate::db::{self, DbState};

const STATE_KEY: &str = "music_player_state";
/* 歌单单独存一份：队列每秒都可能被点来点去，不该把几千首的歌单跟着重写 */
const PLAYLISTS_KEY: &str = "music_playlists";
/* 永远存在的那份歌单：音乐面板上点播放就把歌加进它并直接播。
固定 id，启动时会补建，用户不能删（删了下次启动还会回来）。 */
const DEFAULT_PLAYLIST_ID: &str = "pl_default";
const DEFAULT_PLAYLIST_NAME: &str = "默认歌单";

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
    /* 当前队列是从哪份歌单铺出来的：有值就是「歌单模式」，列表头显示歌单名 */
    #[serde(default)]
    playlist: Option<String>,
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
            playlist: None,
        }
    }
}

/// 一份歌单。条目和队列里的一首是同一个结构，所以从歌单铺进队列不用转换。
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub items: Vec<MusicTrack>,
}

/// 面板上的选择框只关心名字和首数，别把整份歌单几千首传过去。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSummary {
    id: String,
    name: String,
    description: String,
    count: usize,
    updated_at: i64,
    sample: String,
    /// 面板弹选择框时用：这首歌是否已经在这份歌单里（勾选态）
    #[serde(default)]
    has: bool,
}

impl Playlist {
    fn summary(&self) -> PlaylistSummary {
        PlaylistSummary {
            id: self.id.clone(),
            name: self.name.clone(),
            description: self.description.clone(),
            count: self.items.len(),
            updated_at: self.updated_at,
            /* 卡片副标题：自动报男女主角是谁，用户填了描述就用描述 */
            sample: if self.description.trim().is_empty() {
                self.auto_sample()
            } else {
                self.description.clone()
            },
            has: false,
        }
    }

    fn auto_sample(&self) -> String {
        if self.items.is_empty() {
            return "还没有歌".to_string();
        }
        let mut artists: Vec<String> = Vec::new();
        for track in &self.items {
            let artist = track.artist.trim();
            if artist.is_empty() || artists.iter().any(|one| one == artist) {
                continue;
            }
            artists.push(artist.to_string());
            if artists.len() == 2 {
                break;
            }
        }
        if artists.is_empty() {
            format!("{} 首", self.items.len())
        } else {
            format!("{} 首 · {}", self.items.len(), artists.join(" / "))
        }
    }
}

#[derive(Clone)]
pub struct MusicState {
    data: Arc<Mutex<MusicData>>,
    playlists: Arc<Mutex<Vec<Playlist>>>,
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
    /// 当前队列背后的歌单（歌单模式下有值），列表头靠它显示名字和返回箭头
    playlist: Option<String>,
    playlist_name: Option<String>,
}

impl MusicData {
    fn snapshot(
        &self,
        window_open: bool,
        autoplay: bool,
        playlist_name: Option<String>,
    ) -> MusicSnapshot {
        MusicSnapshot {
            queue: self.queue.clone(),
            current: self.current.clone(),
            mode: self.mode.clone(),
            position: self.position,
            volume: self.volume,
            window_open,
            autoplay,
            playlist: self.playlist.clone(),
            playlist_name,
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
        data.current = keys
            .get(&current)
            .cloned()
            .or_else(|| data.queue.first().map(|t| t.key.clone()));
    }
}

pub fn init(db: &DbState) -> MusicState {
    let mut data =
        db.0.lock()
            .ok()
            .and_then(|conn| db::read_setting(&conn, STATE_KEY))
            .and_then(|text| serde_json::from_str::<MusicData>(&text).ok())
            .unwrap_or_default();
    normalize_panel_keys(&mut data);
    let mut playlists =
        db.0.lock()
            .ok()
            .and_then(|conn| db::read_setting(&conn, PLAYLISTS_KEY))
            .and_then(|text| serde_json::from_str::<Vec<Playlist>>(&text).ok())
            .unwrap_or_default();
    /* 默认歌单永远在：老用户没有就从内存补一份，排在最前；
    id 固定，下一次任何歌单写盘都会把它一起持久化。 */
    if !playlists.iter().any(|one| one.id == DEFAULT_PLAYLIST_ID) {
        let stamp = now_ms();
        playlists.insert(
            0,
            Playlist {
                id: DEFAULT_PLAYLIST_ID.to_string(),
                name: DEFAULT_PLAYLIST_NAME.to_string(),
                description: String::new(),
                created_at: stamp,
                updated_at: stamp,
                items: Vec::new(),
            },
        );
    }
    MusicState {
        data: Arc::new(Mutex::new(data)),
        playlists: Arc::new(Mutex::new(playlists)),
    }
}

fn playlist_name_of(state: &MusicState, id: &Option<String>) -> Option<String> {
    let id = id.as_deref()?;
    let lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
    lists
        .iter()
        .find(|one| one.id == id)
        .map(|one| one.name.clone())
}

fn snapshot(app: &tauri::AppHandle, state: &MusicState, autoplay: bool) -> MusicSnapshot {
    let data = state.data.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let name = playlist_name_of(state, &data.playlist);
    data.snapshot(
        app.get_webview_window("audio-player").is_some(),
        autoplay,
        name,
    )
}

fn persist_playlists(app: &tauri::AppHandle, state: &MusicState) {
    let lists = state
        .playlists
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .clone();
    let Ok(text) = serde_json::to_string(&lists) else {
        return;
    };
    let db = app.state::<DbState>();
    if let Ok(conn) = db.0.lock() {
        let _ = db::write_setting(&conn, PLAYLISTS_KEY, &text);
    }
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
    /* 从画布加歌就是「离开歌单、回到自由队列」：否则队列跟歌单会悄悄对不上 */
    data.playlist = None;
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

/// 音乐面板的播放键：把这首歌加进「默认歌单」，并把默认歌单铺成队列、
/// 直接播刚加进来的这首（不是歌单第一首）。永远有默认歌单，没建就补。
#[tauri::command]
pub async fn music_play_default(
    app: tauri::AppHandle,
    state: tauri::State<'_, MusicState>,
    tracks: Vec<MusicTrack>,
) -> Result<EnqueueResult, String> {
    let was_open = app.get_webview_window("audio-player").is_some();

    /* 1. 把传进来的歌按默认歌单去重加入 */
    let mut added = 0usize;
    let mut skipped = 0usize;
    let first_key = {
        let mut lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        if !lists.iter().any(|one| one.id == DEFAULT_PLAYLIST_ID) {
            let stamp = now_ms();
            lists.push(Playlist {
                id: DEFAULT_PLAYLIST_ID.to_string(),
                name: DEFAULT_PLAYLIST_NAME.to_string(),
                description: String::new(),
                created_at: stamp,
                updated_at: stamp,
                items: Vec::new(),
            });
        }
        let playlist = lists
            .iter_mut()
            .find(|one| one.id == DEFAULT_PLAYLIST_ID)
            .expect("默认歌单一定存在");
        for track in &tracks {
            if track.key.trim().is_empty() || playlist.items.iter().any(|one| same_song(one, track))
            {
                skipped += 1;
                continue;
            }
            playlist.items.push(track.clone());
            added += 1;
        }
        if added > 0 {
            playlist.updated_at = now_ms();
        }
        /* 队列用默认歌单当前的全部条目 */
        playlist.items.first().map(|one| one.key.clone())
    };

    /* 2. 把默认歌单铺成播放队列，current 定位到刚点的那首（传进来的第一首） */
    let play_key = tracks
        .iter()
        .find(|one| !one.key.trim().is_empty())
        .map(|one| one.key.clone())
        .or(first_key);
    let queue = {
        let lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        lists
            .iter()
            .find(|one| one.id == DEFAULT_PLAYLIST_ID)
            .map(|one| one.items.clone())
            .unwrap_or_default()
    };
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        data.queue = queue;
        data.playlist = Some(DEFAULT_PLAYLIST_ID.to_string());
        data.current = play_key;
        data.position = 0.0;
    }

    persist(&app, &state);
    persist_playlists(&app, &state);
    emit_playlists(&app, &state);
    if !was_open {
        ensure_player(&app, true)?;
    }
    emit_state(&app, &state, true);
    Ok(EnqueueResult {
        added,
        skipped,
        was_open,
        snapshot: snapshot(&app, &state, true),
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
                data.queue
                    .get(at)
                    .or_else(|| data.queue.last())
                    .map(|track| track.key.clone())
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
        data.playlist = None;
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

/* ---------------- 歌单 ---------------- */

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn clean_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("歌单名不能为空".to_string());
    }
    if name.chars().count() > 40 {
        return Err("歌单名太长了（最多 40 字）".to_string());
    }
    Ok(name.to_string())
}

/// 同一首歌的判定：同一个画布里的同一个文件。文件名不同、块 id 不同的两个面板
/// 指到同一个 mp3 时，歌单里只留一条。
fn same_song(a: &MusicTrack, b: &MusicTrack) -> bool {
    a.canvas == b.canvas && a.src == b.src && a.linked == b.linked
}

fn summaries(lists: &[Playlist], probe: Option<&MusicTrack>) -> Vec<PlaylistSummary> {
    let mut out: Vec<PlaylistSummary> = lists
        .iter()
        .map(|one| {
            let mut summary = one.summary();
            summary.has =
                probe.is_some_and(|track| one.items.iter().any(|item| same_song(item, track)));
            summary
        })
        .collect();
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out
}

fn emit_playlists(app: &tauri::AppHandle, state: &MusicState) {
    let list = {
        let lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        summaries(&lists, None)
    };
    let _ = app.emit_to("main", "inspace:music-playlists", &list);
    if app.get_webview_window("audio-player").is_some() {
        let _ = app.emit_to("audio-player", "inspace:music-playlists", &list);
    }
}

#[tauri::command]
pub fn music_playlists(
    state: tauri::State<MusicState>,
    track: Option<MusicTrack>,
) -> Vec<PlaylistSummary> {
    let lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
    summaries(&lists, track.as_ref())
}

#[tauri::command]
pub fn music_playlist_create(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    name: String,
    tracks: Option<Vec<MusicTrack>>,
) -> Result<PlaylistSummary, String> {
    let name = clean_name(&name)?;
    let stamp = now_ms();
    let mut lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
    if lists.iter().any(|one| one.name == name) {
        return Err("已经有同名歌单了".to_string());
    }
    let mut playlist = Playlist {
        id: format!("pl_{stamp}"),
        name,
        description: String::new(),
        created_at: stamp,
        updated_at: stamp,
        items: Vec::new(),
    };
    for track in tracks.unwrap_or_default() {
        if playlist.items.iter().any(|one| same_song(one, &track)) {
            continue;
        }
        playlist.items.push(track);
    }
    let summary = playlist.summary();
    lists.push(playlist);
    drop(lists);
    persist_playlists(&app, &state);
    emit_playlists(&app, &state);
    Ok(summary)
}

#[tauri::command]
pub fn music_playlist_rename(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    id: String,
    name: String,
) -> Result<(), String> {
    let name = clean_name(&name)?;
    {
        let mut lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        if lists.iter().any(|one| one.id != id && one.name == name) {
            return Err("已经有同名歌单了".to_string());
        }
        let Some(playlist) = lists.iter_mut().find(|one| one.id == id) else {
            return Err("找不到这份歌单".to_string());
        };
        playlist.name = name;
        playlist.updated_at = now_ms();
    }
    persist_playlists(&app, &state);
    emit_playlists(&app, &state);
    emit_state(&app, &state, false);
    Ok(())
}

#[tauri::command]
pub fn music_playlist_delete(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    id: String,
) -> Result<(), String> {
    if id == DEFAULT_PLAYLIST_ID {
        return Err("默认歌单不能删除".to_string());
    }
    {
        let mut lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        let before = lists.len();
        lists.retain(|one| one.id != id);
        if lists.len() == before {
            return Err("找不到这份歌单".to_string());
        }
    }
    /* 删的正是当前铺在队列里的那份：歌留在队列里，但不再是歌单模式 */
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        if data.playlist.as_deref() == Some(id.as_str()) {
            data.playlist = None;
        }
    }
    persist_playlists(&app, &state);
    persist(&app, &state);
    emit_playlists(&app, &state);
    emit_state(&app, &state, false);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistAddResult {
    added: usize,
    skipped: usize,
    summary: PlaylistSummary,
}

#[tauri::command]
pub fn music_playlist_add(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    id: String,
    tracks: Vec<MusicTrack>,
) -> Result<PlaylistAddResult, String> {
    let (added, skipped, summary) = {
        let mut lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        let Some(playlist) = lists.iter_mut().find(|one| one.id == id) else {
            return Err("找不到这份歌单".to_string());
        };
        let mut added = 0;
        let mut skipped = 0;
        for track in tracks {
            if playlist.items.iter().any(|one| same_song(one, &track)) {
                skipped += 1;
                continue;
            }
            playlist.items.push(track);
            added += 1;
        }
        if added > 0 {
            playlist.updated_at = now_ms();
        }
        (added, skipped, playlist.summary())
    };
    if added > 0 {
        persist_playlists(&app, &state);
        emit_playlists(&app, &state);
    }
    Ok(PlaylistAddResult {
        added,
        skipped,
        summary,
    })
}

#[tauri::command]
pub fn music_playlist_remove(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    id: String,
    key: String,
) -> Result<PlaylistSummary, String> {
    let summary = {
        let mut lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        let Some(playlist) = lists.iter_mut().find(|one| one.id == id) else {
            return Err("找不到这份歌单".to_string());
        };
        playlist.items.retain(|one| one.key != key);
        playlist.updated_at = now_ms();
        playlist.summary()
    };
    /* 歌单模式下列表就是歌单：队列跟着一起改，不然窗口里还留着刚移出的那首 */
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        if data.playlist.as_deref() == Some(id.as_str()) {
            let current_removed = data.current.as_deref() == Some(key.as_str());
            let at = data.queue.iter().position(|track| track.key == key);
            data.queue.retain(|track| track.key != key);
            if current_removed {
                data.current = at
                    .and_then(|at| data.queue.get(at).or_else(|| data.queue.last()))
                    .map(|track| track.key.clone());
                data.position = 0.0;
            }
        }
    }
    persist_playlists(&app, &state);
    persist(&app, &state);
    emit_playlists(&app, &state);
    emit_state(&app, &state, false);
    Ok(summary)
}

/// 把一份歌单铺成当前播放列表，并从头开始播。
#[tauri::command]
/// 必须 async：窗口没开时要 ensure_player 建窗，同步 command 在主线程等主线程会死锁。
pub async fn music_playlist_apply(
    app: tauri::AppHandle,
    state: tauri::State<'_, MusicState>,
    id: String,
) -> Result<MusicSnapshot, String> {
    let items = {
        let lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        let Some(playlist) = lists.iter().find(|one| one.id == id) else {
            return Err("找不到这份歌单".to_string());
        };
        if playlist.items.is_empty() {
            return Err("这份歌单还没有歌".to_string());
        }
        playlist.items.clone()
    };
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        data.current = items.first().map(|track| track.key.clone());
        data.queue = items;
        data.position = 0.0;
        data.playlist = Some(id);
    }
    persist(&app, &state);
    ensure_player(&app, true)?;
    emit_state(&app, &state, true);
    Ok(snapshot(&app, &state, true))
}

/// 删掉一个音乐面板：队列里、所有歌单里同一条都跟着消失。
#[tauri::command]
pub fn music_forget_panel(
    app: tauri::AppHandle,
    state: tauri::State<MusicState>,
    canvas: String,
    item_id: String,
) {
    let key = panel_key(&canvas, &item_id);
    {
        let mut data = state.data.lock().unwrap_or_else(|p| p.into_inner());
        let current_removed = data.current.as_deref() == Some(key.as_str());
        let at = data.queue.iter().position(|track| track.key == key);
        data.queue.retain(|track| track.key != key);
        if current_removed {
            data.current = at
                .and_then(|at| data.queue.get(at).or_else(|| data.queue.last()))
                .map(|track| track.key.clone());
            data.position = 0.0;
        }
    }
    {
        let mut lists = state.playlists.lock().unwrap_or_else(|p| p.into_inner());
        for playlist in lists.iter_mut() {
            let before = playlist.items.len();
            playlist
                .items
                .retain(|track| !(track.canvas == canvas && track.item_id == item_id));
            if playlist.items.len() != before {
                playlist.updated_at = now_ms();
            }
        }
    }
    persist(&app, &state);
    persist_playlists(&app, &state);
    emit_playlists(&app, &state);
    emit_state(&app, &state, false);
}
