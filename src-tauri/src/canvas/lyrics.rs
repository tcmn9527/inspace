/* 音乐面板歌词：一块音乐一个 lyrics/<块id>.lrc。
 *
 * 读取顺序：面板歌词 -> 音频旁的同名 .lrc（首次导入为面板歌词） -> 自动匹配。
 * 自动匹配只接网易云匿名搜索/歌词接口；只有高置信度结果才落盘，且不覆盖已有文件。 */

use super::files::{decode_text, write_bytes_atomic};
use super::*;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri_plugin_dialog::DialogExt;

const NETEASE_SEARCH: &str = "https://music.163.com/api/search/get/web";
const NETEASE_LYRIC: &str = "https://music.163.com/api/song/lyric";
const MAX_LYRIC_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricCandidate {
    song_id: i64,
    title: String,
    artist: String,
    duration_ms: f64,
    score: i32,
    version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioLyrics {
    content: String,
    source: String,
    downloaded: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    matched_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    matched_artist: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    candidates: Vec<LyricCandidate>,
}

impl AudioLyrics {
    fn empty(source: &str) -> Self {
        Self {
            content: String::new(),
            source: source.to_string(),
            downloaded: false,
            message: None,
            matched_title: None,
            matched_artist: None,
            candidates: Vec::new(),
        }
    }
}

fn lyrics_file(dir: &Path, item_id: &str) -> Result<PathBuf, String> {
    Ok(dir
        .join(LYRICS_DIR)
        .join(format!("{}.lrc", check_item_id(item_id)?)))
}

/// 这份歌词是从哪首歌下载的（网易云 song id）。和 .lrc 同放一处、同名前缀，
/// 只为一件事：点「重新获取」时知道该把哪一首排除掉，不然会原样再给一遍。
fn song_id_file(dir: &Path, item_id: &str) -> Result<PathBuf, String> {
    Ok(lyrics_file(dir, item_id)?.with_extension("song"))
}

fn read_panel_song_id(dir: &Path, item_id: &str) -> Option<i64> {
    let path = song_id_file(dir, item_id).ok()?;
    if !path.is_file() {
        return None;
    }
    fs::read_to_string(path).ok()?.trim().parse::<i64>().ok()
}

fn write_panel_song_id(dir: &Path, item_id: &str, song_id: i64) {
    let Ok(path) = song_id_file(dir, item_id) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    /* 只是给「重新获取」用的记忆，写不进去不影响歌词本身 */
    let _ = write_bytes_atomic(&path, song_id.to_string().as_bytes());
}

fn clear_panel_song_id(dir: &Path, item_id: &str) {
    if let Ok(path) = song_id_file(dir, item_id) {
        let _ = fs::remove_file(path);
    }
}

fn read_panel_lyrics(dir: &Path, item_id: &str) -> Result<Option<String>, String> {
    let path = lyrics_file(dir, item_id)?;
    if !path.is_file() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("歌词读不出来：{e}"))
}

fn write_panel_lyrics(dir: &Path, item_id: &str, content: &str) -> Result<(), String> {
    if content.trim().is_empty() {
        return Err("歌词内容是空的".to_string());
    }
    let path = lyrics_file(dir, item_id)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建歌词目录失败：{e}"))?;
    }
    write_bytes_atomic(&path, content.as_bytes())
}

/// 复制一块音乐时把它的面板歌词也复制给新块。没有歌词不算失败。
pub(super) fn duplicate_audio_lyrics(
    from_dir: &Path,
    from_item_id: &str,
    to_dir: &Path,
    to_item_id: &str,
) -> Result<(), String> {
    let from = lyrics_file(from_dir, from_item_id)?;
    if !from.is_file() {
        return Ok(());
    }
    let bytes = fs::read(&from).map_err(|e| format!("读取歌词失败：{e}"))?;
    let to = lyrics_file(to_dir, to_item_id)?;
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建歌词目录失败：{e}"))?;
    }
    write_bytes_atomic(&to, &bytes)?;
    /* 来源标记跟着走：复制出来的块也知道这份歌词是从哪首下的 */
    if let (Ok(from_song), Ok(to_song)) = (
        song_id_file(from_dir, from_item_id),
        song_id_file(to_dir, to_item_id),
    ) {
        if let Ok(id) = fs::read(&from_song) {
            let _ = write_bytes_atomic(&to_song, &id);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn canvas_delete_audio_lyrics(
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<(), String> {
    let dir = resolve_dir(&state, &id)?;
    let path = lyrics_file(&dir, &item_id)?;
    if path.is_file() {
        recycle_path(&path)?;
    }
    clear_panel_song_id(&dir, &item_id);
    prune_empty(&dir.join(LYRICS_DIR));
    Ok(())
}

fn looks_like_lrc(text: &str) -> bool {
    text.lines()
        .any(|line| line.contains('[') && line.contains(']') && line.contains(':'))
}

/// 从系统文件框导入一份 LRC，直接写进当前音乐面板，覆盖该面板旧歌词。
#[tauri::command]
pub async fn canvas_pick_audio_lyrics(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    item_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<AudioLyrics>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("导入歌词")
        .set_parent(&window)
        .add_filter("LRC 歌词", &["lrc"])
        .blocking_pick_file();
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("无法解析所选文件：{e}"))?;
    if !path
        .extension()
        .map(|ext| ext.to_string_lossy().eq_ignore_ascii_case("lrc"))
        .unwrap_or(false)
    {
        return Err("请选择 .lrc 歌词文件".to_string());
    }
    let size = fs::metadata(&path)
        .map_err(|e| format!("读取歌词文件失败：{e}"))?
        .len() as usize;
    if size == 0 {
        return Err("歌词文件是空的".to_string());
    }
    if size > MAX_LYRIC_BYTES {
        return Err("歌词文件太大了（超过 4MB）".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取歌词文件失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    let content = decoded.text.trim().to_string();
    if !looks_like_lrc(&content) {
        return Err("这不是带时间标签的 LRC 歌词".to_string());
    }
    let dir = resolve_dir(&state, &id)?;
    write_panel_lyrics(&dir, &item_id, &content)?;
    /* 用户自己挑的歌词，跟之前从网上下的那首没关系了 */
    clear_panel_song_id(&dir, &item_id);
    Ok(Some(AudioLyrics {
        content,
        source: "import".to_string(),
        downloaded: false,
        message: None,
        matched_title: None,
        matched_artist: None,
        candidates: Vec::new(),
    }))
}

fn import_sidecar(audio: &Path, dir: &Path, item_id: &str) -> Result<Option<String>, String> {
    let sidecar = audio.with_extension("lrc");
    if !sidecar.is_file() {
        return Ok(None);
    }
    let content = fs::read_to_string(&sidecar).map_err(|e| format!("同名歌词读不出来：{e}"))?;
    if content.trim().is_empty() {
        return Ok(None);
    }
    write_panel_lyrics(dir, item_id, &content)?;
    Ok(Some(content))
}

/// 只读同名 .lrc，不写面板：点「重新获取」时拿它做「别再给同一份」的参照。
fn read_sidecar_text(audio: &Path) -> Result<Option<String>, String> {
    let sidecar = audio.with_extension("lrc");
    if !sidecar.is_file() {
        return Ok(None);
    }
    let content = fs::read_to_string(&sidecar).map_err(|e| format!("同名歌词读不出来：{e}"))?;
    if content.trim().is_empty() {
        Ok(None)
    } else {
        Ok(Some(content))
    }
}

fn audio_file(id: &str, src: &str, linked: bool, state: &CanvasState) -> Result<PathBuf, String> {
    if linked {
        Ok(PathBuf::from(src))
    } else {
        audio_path(&resolve_dir(state, id)?, src)
    }
}

/// 播放器取歌词。auto_download=true 时会在没有本地歌词的情况下尝试在线匹配。
/// refetch=true 表示用户点了「重新获取」：手上这份歌词不算数，跳过它去网上重找，
/// 而且不能把同一份再拿回来 —— 会点这个按钮，就是因为当前这份不对。
async fn resolve_audio_lyrics(
    lyrics_root: &Path,
    item_id: &str,
    audio: &Path,
    title: Option<String>,
    artist: Option<String>,
    duration: Option<f64>,
    auto_download: Option<bool>,
    refetch: bool,
) -> Result<AudioLyrics, String> {
    /* 手上已经有的那份歌词：重新获取时拿它去比对，同一份就不算数 */
    let mut exclude: Option<String> = None;
    if refetch {
        exclude = match read_panel_lyrics(lyrics_root, item_id)? {
            Some(content) => Some(content),
            None => read_sidecar_text(audio)?,
        };
    } else {
        if let Some(content) = read_panel_lyrics(lyrics_root, item_id)? {
            let mut out = AudioLyrics::empty("panel");
            out.content = content;
            return Ok(out);
        }
        if let Some(content) = import_sidecar(audio, lyrics_root, item_id)? {
            let mut out = AudioLyrics::empty("sidecar");
            out.content = content;
            return Ok(out);
        }
    }

    let title = title.unwrap_or_default().trim().to_string();
    if !auto_download.unwrap_or(false) || title.is_empty() {
        return Ok(AudioLyrics::empty("none"));
    }
    let artist = artist.unwrap_or_default().trim().to_string();
    let duration_ms = duration
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(0.0)
        * 1000.0;
    let item = item_id.to_string();
    let dir_for_download = lyrics_root.to_path_buf();
    let known_song = if refetch {
        read_panel_song_id(lyrics_root, item_id)
    } else {
        None
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        download_netease_lyrics(&title, &artist, duration_ms, exclude.as_deref(), known_song)
    })
    .await
    .map_err(|e| format!("歌词匹配任务失败：{e}"))?;

    match result {
        Ok(SearchDecision::Found(found)) => {
            write_panel_lyrics(&dir_for_download, &item, &found.lyric)?;
            /* 记住来源：下次点「重新获取」，这一首不会再被端上来 */
            write_panel_song_id(&dir_for_download, &item, found.song_id);
            Ok(AudioLyrics {
                content: found.lyric,
                source: "netease".to_string(),
                downloaded: true,
                message: None,
                matched_title: Some(found.title),
                matched_artist: Some(found.artist),
                candidates: Vec::new(),
            })
        }
        Ok(SearchDecision::Ambiguous(candidates)) => Ok(AudioLyrics {
            message: Some("找到多个可能版本，请选择".to_string()),
            candidates,
            ..AudioLyrics::empty("none")
        }),
        /* 网上能匹配到的就这几份，歌词正文和手上那份一模一样 */
        Ok(SearchDecision::Exhausted) => Ok(AudioLyrics {
            message: Some("没有别的版本了，手上这份可能就是唯一匹配".to_string()),
            ..AudioLyrics::empty("none")
        }),
        Ok(SearchDecision::NotFound) => Ok(AudioLyrics {
            /* 重新获取时"没找到"就是要告诉用户：网上也没有别的 */
            message: if refetch {
                Some("没有找到别的版本".to_string())
            } else {
                None
            },
            ..AudioLyrics::empty("none")
        }),
        Err(error) => Ok(AudioLyrics {
            message: Some(error),
            ..AudioLyrics::empty("none")
        }),
    }
}

#[tauri::command]
pub async fn canvas_audio_lyrics(
    id: String,
    item_id: String,
    src: String,
    linked: bool,
    title: Option<String>,
    artist: Option<String>,
    duration: Option<f64>,
    auto_download: Option<bool>,
    refetch: Option<bool>,
    state: tauri::State<'_, CanvasState>,
) -> Result<AudioLyrics, String> {
    let dir = resolve_dir(&state, &id)?;
    let audio = audio_file(&id, &src, linked, &state)?;
    resolve_audio_lyrics(
        &dir,
        &item_id,
        &audio,
        title,
        artist,
        duration,
        auto_download,
        refetch.unwrap_or(false),
    )
    .await
}

fn playlist_root(dir: &Path, playlist_id: &str) -> Result<PathBuf, String> {
    Ok(dir.join("playlists").join(check_item_id(playlist_id)?))
}

fn playlist_audio_file(
    id: &str,
    src: &str,
    state: &CanvasState,
) -> Result<PathBuf, String> {
    let dir = resolve_dir(state, id)?;
    let path = resolve_under(&dir, src).ok_or_else(|| "歌单音频不在了".to_string())?;
    let root = resolve_under(&dir, "playlists").ok_or_else(|| "歌单音频不在了".to_string())?;
    if !path.starts_with(&root) {
        return Err("歌单音频路径不合法".to_string());
    }
    Ok(path)
}

/// 歌单曲目取歌词：每个歌单自己的歌词记在自己的目录 `playlists/<歌单块id>/lyrics/<曲目id>.lrc`。
/// 读取顺序和单曲一致：歌单歌词 → 音频旁的同名 .lrc → 网易云匹配。
#[tauri::command]
pub async fn canvas_playlist_audio_lyrics(
    id: String,
    playlist_id: String,
    track_id: String,
    src: String,
    title: Option<String>,
    artist: Option<String>,
    duration: Option<f64>,
    auto_download: Option<bool>,
    refetch: Option<bool>,
    state: tauri::State<'_, CanvasState>,
) -> Result<AudioLyrics, String> {
    let dir = resolve_dir(&state, &id)?;
    let root = playlist_root(&dir, &playlist_id)?;
    let audio = playlist_audio_file(&id, &src, &state)?;
    resolve_audio_lyrics(
        &root,
        &track_id,
        &audio,
        title,
        artist,
        duration,
        auto_download,
        refetch.unwrap_or(false),
    )
    .await
}

#[tauri::command]
pub async fn canvas_pick_playlist_audio_lyrics(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    playlist_id: String,
    track_id: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<Option<AudioLyrics>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("导入歌词")
        .set_parent(&window)
        .add_filter("LRC 歌词", &["lrc"])
        .blocking_pick_file();
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("无法解析所选文件：{e}"))?;
    if !path
        .extension()
        .map(|ext| ext.to_string_lossy().eq_ignore_ascii_case("lrc"))
        .unwrap_or(false)
    {
        return Err("请选择 .lrc 歌词文件".to_string());
    }
    let size = fs::metadata(&path)
        .map_err(|e| format!("读取歌词文件失败：{e}"))?
        .len() as usize;
    if size == 0 {
        return Err("歌词文件是空的".to_string());
    }
    if size > MAX_LYRIC_BYTES {
        return Err("歌词文件太大了（超过 4MB）".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取歌词文件失败：{e}"))?;
    let decoded = decode_text(&bytes)?;
    let content = decoded.text.trim().to_string();
    if !looks_like_lrc(&content) {
        return Err("这不是带时间标签的 LRC 歌词".to_string());
    }
    let dir = resolve_dir(&state, &id)?;
    let root = playlist_root(&dir, &playlist_id)?;
    write_panel_lyrics(&root, &track_id, &content)?;
    clear_panel_song_id(&root, &track_id);
    Ok(Some(AudioLyrics {
        content,
        source: "import".to_string(),
        downloaded: false,
        message: None,
        matched_title: None,
        matched_artist: None,
        candidates: Vec::new(),
    }))
}

#[tauri::command]
pub async fn canvas_save_audio_lyric_candidate(
    id: String,
    item_id: String,
    song_id: i64,
    title: String,
    artist: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<AudioLyrics, String> {
    let dir = resolve_dir(&state, &id)?;
    let found =
        tauri::async_runtime::spawn_blocking(move || fetch_lyric_by_id(song_id, &title, &artist))
            .await
            .map_err(|e| format!("保存歌词任务失败：{e}"))??;
    write_panel_lyrics(&dir, &item_id, &found.lyric)?;
    write_panel_song_id(&dir, &item_id, found.song_id);
    Ok(AudioLyrics {
        content: found.lyric,
        source: "netease".to_string(),
        downloaded: true,
        message: None,
        matched_title: Some(found.title),
        matched_artist: Some(found.artist),
        candidates: Vec::new(),
    })
}

#[tauri::command]
pub async fn canvas_save_playlist_audio_lyric_candidate(
    id: String,
    playlist_id: String,
    track_id: String,
    song_id: i64,
    title: String,
    artist: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<AudioLyrics, String> {
    let dir = resolve_dir(&state, &id)?;
    let root = playlist_root(&dir, &playlist_id)?;
    let found =
        tauri::async_runtime::spawn_blocking(move || fetch_lyric_by_id(song_id, &title, &artist))
            .await
            .map_err(|e| format!("保存歌词任务失败：{e}"))??;
    write_panel_lyrics(&root, &track_id, &found.lyric)?;
    write_panel_song_id(&root, &track_id, found.song_id);
    Ok(AudioLyrics {
        content: found.lyric,
        source: "netease".to_string(),
        downloaded: true,
        message: None,
        matched_title: Some(found.title),
        matched_artist: Some(found.artist),
        candidates: Vec::new(),
    })
}

#[derive(Debug)]
struct FoundLyric {
    song_id: i64,
    lyric: String,
    title: String,
    artist: String,
}

#[derive(Clone, Debug)]
struct Candidate {
    id: i64,
    title: String,
    artist: String,
    duration: f64,
    score: i32,
    reliable: bool,
    title_match: bool,
    conflicting_duration: bool,
    version: String,
}

#[derive(Debug)]
struct CandidateScore {
    score: i32,
    reliable: bool,
    title_match: bool,
    conflicting_duration: bool,
    version: String,
}

fn normalized(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn core_title(value: &str) -> String {
    let mut out = String::new();
    let mut depth = 0usize;
    for ch in value.chars() {
        match ch {
            '(' | '（' | '[' | '【' => depth += 1,
            ')' | '）' | ']' | '】' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    normalized(&out)
}

fn artist_set(value: &str) -> HashSet<String> {
    value
        .split(|c: char| matches!(c, '/' | '&' | '、' | ',' | '，' | ';' | '；' | '+' | '·'))
        .map(normalized)
        .filter(|x| !x.is_empty())
        .collect()
}

fn version_tags(value: &str) -> HashSet<&'static str> {
    let lower = value.to_lowercase();
    let mut tags = HashSet::new();
    for (tag, keys) in [
        ("Live", ["live", "现场"].as_slice()),
        ("翻唱", ["cover", "翻唱"].as_slice()),
        ("Remix", ["remix", "混音"].as_slice()),
        ("DJ", ["dj", "慢摇"].as_slice()),
        ("8D", ["8d", "环绕"].as_slice()),
        ("女声", ["女声", "女版"].as_slice()),
        ("男声", ["男声", "男版"].as_slice()),
        (
            "伴奏",
            ["伴奏", "karaoke", "instrumental", "纯音乐"].as_slice(),
        ),
    ] {
        if keys.iter().any(|key| lower.contains(key)) {
            tags.insert(tag);
        }
    }
    tags
}

fn version_label(tags: &HashSet<&'static str>) -> String {
    let ordered = ["Live", "翻唱", "Remix", "DJ", "8D", "女声", "男声", "伴奏"];
    let labels = ordered
        .into_iter()
        .filter(|tag| tags.contains(tag))
        .collect::<Vec<_>>();
    if labels.is_empty() {
        "普通版".to_string()
    } else {
        labels.join(" / ")
    }
}

fn score_candidate(
    title: &str,
    artist: &str,
    duration_ms: f64,
    candidate_title: &str,
    candidate_artist: &str,
    candidate_duration: f64,
) -> CandidateScore {
    let title = normalized(title);
    let candidate_title_n = normalized(candidate_title);
    let exact_title = !title.is_empty() && title == candidate_title_n;
    let local_core_title = core_title(title.as_str());
    let candidate_core = core_title(candidate_title);
    let core_match = !local_core_title.is_empty() && local_core_title == candidate_core;
    let contains = !title.is_empty() && candidate_title_n.contains(&title);

    let artists = artist_set(artist);
    let candidate_artists = artist_set(candidate_artist);
    let exact_artists = !artists.is_empty() && artists == candidate_artists;
    let overlap_artists = artists.iter().any(|one| candidate_artists.contains(one));
    let close_duration = duration_ms > 0.0
        && candidate_duration > 0.0
        && (duration_ms - candidate_duration).abs() <= 2000.0;
    let conflicting_duration = duration_ms > 0.0
        && candidate_duration > 0.0
        && (duration_ms - candidate_duration).abs() > 5000.0;
    let local_versions = version_tags(title.as_str());
    let candidate_versions = version_tags(candidate_title);
    let version_score = if candidate_versions.contains("伴奏") && !local_versions.contains("伴奏")
    {
        -28
    } else if !local_versions.is_empty() && local_versions == candidate_versions {
        8
    } else if !local_versions.is_empty()
        && local_versions
            .iter()
            .all(|tag| !candidate_versions.contains(tag))
    {
        -12
    } else {
        0
    };

    let title_score = if exact_title {
        60
    } else if core_match {
        50
    } else if contains {
        20
    } else {
        0
    };
    let artist_score = if exact_artists {
        15
    } else if overlap_artists {
        8
    } else {
        0
    };
    let duration_score = if close_duration {
        20
    } else if duration_ms > 0.0
        && candidate_duration > 0.0
        && (duration_ms - candidate_duration).abs() <= 5000.0
    {
        8
    } else if conflicting_duration {
        -25
    } else {
        0
    };
    let score = title_score + artist_score + duration_score + version_score;
    let title_match = exact_title || core_match;
    let reliable = (exact_title || core_match)
        && !conflicting_duration
        && (score >= 65)
        && (close_duration || exact_artists || (exact_title && score >= 60));
    CandidateScore {
        score,
        reliable,
        title_match,
        conflicting_duration,
        version: version_label(&candidate_versions),
    }
}

fn build_candidates(
    songs: &[Value],
    title: &str,
    artist: &str,
    duration_ms: f64,
) -> Vec<Candidate> {
    let mut candidates = Vec::new();
    for song in songs {
        let Some(id) = song.get("id").and_then(Value::as_i64) else {
            continue;
        };
        let name = song
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let candidate_artist = song
            .get("artists")
            .and_then(Value::as_array)
            .map(|rows| {
                rows.iter()
                    .filter_map(|row| row.get("name").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join(" / ")
            })
            .unwrap_or_default();
        let candidate_duration = song.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
        let scored = score_candidate(
            title,
            artist,
            duration_ms,
            &name,
            &candidate_artist,
            candidate_duration,
        );
        candidates.push(Candidate {
            id,
            title: name,
            artist: candidate_artist,
            duration: candidate_duration,
            score: scored.score,
            reliable: scored.reliable,
            title_match: scored.title_match,
            conflicting_duration: scored.conflicting_duration,
            version: scored.version,
        });
    }
    candidates
}

fn rank_candidates(mut candidates: Vec<Candidate>, duration_ms: f64) -> Vec<Candidate> {
    candidates.sort_by(|a, b| {
        b.score.cmp(&a.score).then_with(|| {
            let da = if duration_ms > 0.0 && a.duration > 0.0 {
                (a.duration - duration_ms).abs()
            } else {
                f64::MAX
            };
            let db = if duration_ms > 0.0 && b.duration > 0.0 {
                (b.duration - duration_ms).abs()
            } else {
                f64::MAX
            };
            da.total_cmp(&db)
        })
    });
    candidates
}

fn auto_candidate(candidates: &[Candidate]) -> Option<Candidate> {
    let first = candidates.first()?;
    if !first.reliable {
        return None;
    }
    if let Some(second) = candidates.get(1) {
        if second.reliable && first.score - second.score < 12 {
            return None;
        }
    }
    Some(first.clone())
}

#[cfg(test)]
fn pick_candidate(
    songs: &[Value],
    title: &str,
    artist: &str,
    duration_ms: f64,
) -> Option<Candidate> {
    let ranked = rank_candidates(
        build_candidates(songs, title, artist, duration_ms),
        duration_ms,
    );
    auto_candidate(&ranked)
}

#[derive(Debug)]
enum SearchDecision {
    Found(FoundLyric),
    Ambiguous(Vec<LyricCandidate>),
    /// 能匹配到的歌词正文都和手上那份一样（重新获取时才会出现）
    Exhausted,
    NotFound,
}

/// 两份歌词是不是同一份：忽略行尾空白和空行，换行符/编码差异不算另一份。
fn same_lyrics(a: &str, b: &str) -> bool {
    let left: Vec<&str> = a
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let right: Vec<&str> = b
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    left == right
}

/// 从排好序的候选里取一份歌词。
/// exclude 给定时，正文和它一样的候选不算数，换下一个继续找 —— 用户点「重新获取」
/// 就是因为手上这份不对，把同一份再发回去等于按钮没反应。
/// 试过但没取的候选记进 rejected，最后列给用户时不再出现。
fn acquire_lyric(
    ranked: &[Candidate],
    exclude: Option<&str>,
    rejected: &mut HashSet<i64>,
    saw_same: &mut bool,
) -> Option<FoundLyric> {
    acquire_lyric_with(ranked, exclude, rejected, saw_same, fetch_candidate_lyric)
}

/// 同上，抓取动作由调用方给：测试里换成假数据，不碰网络。
fn acquire_lyric_with<F>(
    ranked: &[Candidate],
    exclude: Option<&str>,
    rejected: &mut HashSet<i64>,
    saw_same: &mut bool,
    fetch: F,
) -> Option<FoundLyric>
where
    F: Fn(&Candidate) -> Result<FoundLyric, String>,
{
    let mut pool = ranked.to_vec();
    while let Some(candidate) = auto_candidate(&pool) {
        rejected.insert(candidate.id);
        pool.retain(|one| one.id != candidate.id);
        let Ok(found) = fetch(&candidate) else {
            continue;
        };
        if let Some(old) = exclude {
            if same_lyrics(old, &found.lyric) {
                *saw_same = true;
                continue;
            }
        }
        return Some(found);
    }
    None
}

fn percent_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(*byte, b'-' | b'_' | b'.' | b'~') {
            out.push(*byte as char);
        } else {
            out.push('%');
            out.push_str(&format!("{byte:02X}"));
        }
    }
    out
}

fn agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(5))
            .timeout_read(Duration::from_secs(10))
            .build()
    })
}

fn fetch_json(url: &str) -> Result<Value, String> {
    let response = agent()
        .get(url)
        .set("User-Agent", "Mozilla/5.0")
        .set("Referer", "https://music.163.com/")
        .call()
        /* 别把底层错误拼进来：ureq 的错误里带完整请求网址，
        歌词界面会直接显示这条 message，用户不需要看到服务地址 */
        .map_err(|_| "连接歌词服务失败".to_string())?;
    response
        .into_json::<Value>()
        .map_err(|_| "歌词服务返回格式不对".to_string())
}

fn search_songs(query: &str) -> Result<Vec<Value>, String> {
    let search_url = format!(
        "{NETEASE_SEARCH}?csrf_token=&s={}&type=1&offset=0&total=true&limit=20",
        percent_encode(query)
    );
    let search = fetch_json(&search_url)?;
    Ok(search
        .pointer("/result/songs")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default())
}

fn merge_candidates(target: &mut HashMap<i64, Candidate>, next: Vec<Candidate>) {
    for candidate in next {
        target
            .entry(candidate.id)
            .and_modify(|current| {
                if candidate.score > current.score {
                    *current = candidate.clone();
                }
            })
            .or_insert(candidate);
    }
}

fn fetch_lyric_by_id(song_id: i64, title: &str, artist: &str) -> Result<FoundLyric, String> {
    let lyric_url = format!("{NETEASE_LYRIC}?id={song_id}&lv=-1&kv=-1&tv=-1");
    let lyric = fetch_json(&lyric_url)?;
    let content = lyric
        .pointer("/lrc/lyric")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    if content.is_empty() {
        return Err("这首歌暂时没有歌词".to_string());
    }
    Ok(FoundLyric {
        song_id,
        lyric: content,
        title: title.to_string(),
        artist: artist.to_string(),
    })
}

fn fetch_candidate_lyric(candidate: &Candidate) -> Result<FoundLyric, String> {
    fetch_lyric_by_id(candidate.id, &candidate.title, &candidate.artist)
}

fn public_candidates(candidates: &[Candidate]) -> Vec<LyricCandidate> {
    candidates
        .iter()
        .filter(|one| one.title_match && !one.conflicting_duration)
        .take(6)
        .map(|one| LyricCandidate {
            song_id: one.id,
            title: one.title.clone(),
            artist: one.artist.clone(),
            duration_ms: one.duration,
            score: one.score,
            version: one.version.clone(),
        })
        .collect::<Vec<_>>()
}

fn download_netease_lyrics(
    title: &str,
    artist: &str,
    duration_ms: f64,
    exclude: Option<&str>,
    exclude_song: Option<i64>,
) -> Result<SearchDecision, String> {
    let mut merged = HashMap::new();
    /* 试过但没采用的候选：重新获取时列出来的清单里要剔掉，别把刚拒绝的那份再摆一遍 */
    let mut rejected = HashSet::new();
    let mut saw_same = false;

    if !artist.trim().is_empty() {
        let songs = search_songs(&format!("{title} {artist}"))?;
        merge_candidates(
            &mut merged,
            build_candidates(&songs, title, artist, duration_ms),
        );
        /* 手上这份就是从这一首下的：直接剔掉，连比较都省了 */
        if let Some(id) = exclude_song {
            merged.remove(&id);
        }
        let ranked = rank_candidates(merged.values().cloned().collect(), duration_ms);
        if let Some(found) = acquire_lyric(&ranked, exclude, &mut rejected, &mut saw_same) {
            return Ok(SearchDecision::Found(found));
        }
    }

    let songs = search_songs(title)?;
    merge_candidates(
        &mut merged,
        build_candidates(&songs, title, artist, duration_ms),
    );
    if let Some(id) = exclude_song {
        merged.remove(&id);
    }
    let ranked = rank_candidates(merged.into_values().collect(), duration_ms);
    if let Some(found) = acquire_lyric(&ranked, exclude, &mut rejected, &mut saw_same) {
        return Ok(SearchDecision::Found(found));
    }
    let mut candidates: Vec<LyricCandidate> = public_candidates(&ranked)
        .into_iter()
        /* 重新获取时把已经试过的剔掉；首次匹配的候选清单保持原样 */
        .filter(|one| exclude.is_none() || !rejected.contains(&one.song_id))
        .collect();
    /* 老歌词没有「来源」标记（改这功能之前下的）：这时只能把候选正文真的拉下来比，
    不然刚被拒绝的那一首会原样又出现在清单里。只有列表非空才会走到这儿，
    最多六次请求，而且是用户自己点了按钮才发生。 */
    let mut dropped_same = false;
    if let Some(old) = exclude {
        if exclude_song.is_none() {
            let before = candidates.len();
            candidates = drop_same_lyric_candidates(candidates, old);
            dropped_same = candidates.len() < before;
        }
    }
    if candidates.is_empty() {
        return Ok(if saw_same || dropped_same {
            SearchDecision::Exhausted
        } else {
            SearchDecision::NotFound
        });
    }
    Ok(SearchDecision::Ambiguous(candidates))
}

/// 把正文和手上这份一样的候选剔掉。拉不到正文的留着，交给用户点一下再试。
fn drop_same_lyric_candidates(
    candidates: Vec<LyricCandidate>,
    exclude: &str,
) -> Vec<LyricCandidate> {
    candidates
        .into_iter()
        .filter(
            |one| match fetch_lyric_by_id(one.song_id, &one.title, &one.artist) {
                Ok(found) => !same_lyrics(exclude, &found.lyric),
                Err(_) => true,
            },
        )
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{
        Candidate, FoundLyric, SearchDecision, acquire_lyric_with, build_candidates,
        download_netease_lyrics, duplicate_audio_lyrics, fetch_candidate_lyric, fetch_lyric_by_id,
        lyrics_file, pick_candidate, rank_candidates, read_panel_lyrics, same_lyrics,
        score_candidate, search_songs, write_panel_lyrics,
    };
    use serde_json::json;
    use std::collections::HashSet;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn candidate(id: i64, title: &str, score: i32) -> Candidate {
        Candidate {
            id,
            title: title.to_string(),
            artist: "宋奕辰".to_string(),
            duration: 204000.0,
            score,
            reliable: true,
            title_match: true,
            conflicting_duration: false,
            version: "普通版".to_string(),
        }
    }

    #[test]
    fn refetch_skips_the_lyric_already_on_screen() {
        let ranked = vec![
            candidate(1, "同一个版本", 90),
            candidate(2, "另一个版本", 60),
        ];
        let old = "[00:01.00]旧的";
        let mut rejected = HashSet::new();
        let mut saw_same = false;
        let found = acquire_lyric_with(&ranked, Some(old), &mut rejected, &mut saw_same, |one| {
            let lyric = if one.id == 1 {
                old.to_string()
            } else {
                "[00:02.00]新的".to_string()
            };
            Ok(FoundLyric {
                song_id: one.id,
                lyric,
                title: one.title.clone(),
                artist: one.artist.clone(),
            })
        });
        assert_eq!(found.map(|one| one.title), Some("另一个版本".to_string()));
        assert!(saw_same);
        assert!(rejected.contains(&1));
    }

    #[test]
    fn refetch_reports_when_every_version_has_the_same_lyric() {
        let ranked = vec![
            candidate(1, "同一个版本", 90),
            candidate(2, "同一个版本二", 60),
        ];
        let old = "[00:01.00]旧的";
        let mut rejected = HashSet::new();
        let mut saw_same = false;
        let found = acquire_lyric_with(&ranked, Some(old), &mut rejected, &mut saw_same, |one| {
            Ok(FoundLyric {
                song_id: one.id,
                lyric: old.to_string(),
                title: one.title.clone(),
                artist: one.artist.clone(),
            })
        });
        assert!(found.is_none());
        assert!(saw_same);
        assert_eq!(rejected.len(), 2);
    }

    #[test]
    fn exact_title_artist_and_duration_is_reliable() {
        let songs = vec![json!({
            "id": 1,
            "name": "北京没有你",
            "artists": [{"name": "宋奕辰"}],
            "duration": 204000
        })];
        let found = pick_candidate(&songs, "北京没有你", "宋奕辰", 203500.0);
        assert_eq!(found.map(|one| one.id), Some(1));
    }

    #[test]
    fn cover_with_different_artist_can_match_by_title_and_duration() {
        let songs = vec![json!({
            "id": 2,
            "name": "北京没有你",
            "artists": [{"name": "翻唱歌手"}],
            "duration": 204000
        })];
        let found = pick_candidate(&songs, "北京没有你", "宋奕辰", 203500.0);
        assert_eq!(found.map(|one| one.id), Some(2));
    }

    #[test]
    fn ambiguous_title_without_artist_or_duration_is_rejected() {
        let songs = vec![
            json!({"id": 1, "name": "夜曲", "artists": [{"name": "甲"}], "duration": 180000}),
            json!({"id": 2, "name": "夜曲", "artists": [{"name": "乙"}], "duration": 181000}),
        ];
        assert!(pick_candidate(&songs, "夜曲", "", 0.0).is_none());
    }

    #[test]
    fn duration_conflict_blocks_match() {
        let scored = score_candidate(
            "北京没有你",
            "宋奕辰",
            204000.0,
            "北京没有你",
            "宋奕辰",
            260000.0,
        );
        assert!(!scored.reliable);
    }

    #[test]
    fn accompaniment_does_not_auto_replace_vocal_track() {
        let scored = score_candidate(
            "北京没有你",
            "宋奕辰",
            204000.0,
            "北京没有你（伴奏）",
            "宋奕辰",
            204000.0,
        );
        assert!(!scored.reliable);
    }

    /// 要外网，平时不跑：cargo test --lib live_refetch -- --ignored --nocapture
    /// 验的就是「重新获取」这件事本身：手上有一份歌词，再取一次不能还是它。
    #[test]
    #[ignore]
    fn live_refetch_returns_a_different_lyric() {
        let songs = search_songs("晴天 周杰伦").expect("搜索要能联通");
        let ranked = rank_candidates(
            build_candidates(&songs, "晴天", "周杰伦", 269000.0),
            269000.0,
        );
        let first_candidate = ranked.first().cloned().expect("至少该搜到一个候选");
        let first = fetch_candidate_lyric(&first_candidate)
            .ok()
            .expect("先要能取到一份歌词");

        /* 一、知道来源（新歌词，有 .song 标记）：按 id 直接排除 */
        check_refetch(&first, Some(first_candidate.id));
        /* 二、不知道来源（改这功能之前下的老歌词）：只能靠正文比对筛 */
        check_refetch(&first, None);
    }

    fn check_refetch(first: &FoundLyric, exclude_song: Option<i64>) {
        match download_netease_lyrics("晴天", "周杰伦", 269000.0, Some(&first.lyric), exclude_song)
        {
            Ok(SearchDecision::Found(found)) => {
                assert!(!same_lyrics(&first.lyric, &found.lyric));
            }
            /* 网上只有这一份、正文一模一样，也算符合预期 */
            Ok(SearchDecision::Exhausted) => {}
            /* 剩下的候选都不够可信：列给人挑，但刚拒绝的那份不能再出现 */
            Ok(SearchDecision::Ambiguous(list)) => {
                assert!(!list.is_empty());
                if let Some(id) = exclude_song {
                    assert!(
                        list.iter().all(|one| one.song_id != id),
                        "刚被拒绝的那份不该再列出来"
                    );
                }
                for one in list {
                    /* 拉不到正文就跳过：不能拿网络的临时故障当断言失败 */
                    if let Ok(found) = fetch_lyric_by_id(one.song_id, &one.title, &one.artist) {
                        assert!(
                            !same_lyrics(&first.lyric, &found.lyric),
                            "候选清单里还是那一份歌词"
                        );
                    }
                }
            }
            Ok(other) => panic!("重新获取的结果不对：{other:?}"),
            Err(error) => panic!("网络错误：{error}"),
        }
    }

    #[test]
    fn same_lyric_text_ignores_line_endings_and_padding() {
        let left = "[00:01.00]第一行\n[00:05.00]第二行\n";
        let right = "[00:01.00]第一行  \r\n\r\n[00:05.00]第二行";
        assert!(same_lyrics(left, right));
    }

    #[test]
    fn lyrics_with_different_timing_are_not_the_same() {
        let left = "[00:01.00]第一行\n[00:05.00]第二行";
        let right = "[00:01.50]第一行\n[00:05.50]第二行";
        assert!(!same_lyrics(left, right));
    }

    #[test]
    fn lyrics_are_bound_to_each_item_and_duplicate_independently() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("inspace-lyrics-{stamp}"));
        fs::create_dir_all(&dir).unwrap();
        write_panel_lyrics(&dir, "one", "[00:00.00]一").unwrap();
        write_panel_lyrics(&dir, "two", "[00:00.00]二").unwrap();
        duplicate_audio_lyrics(&dir, "one", &dir, "copy").unwrap();
        assert_eq!(
            read_panel_lyrics(&dir, "one").unwrap().unwrap(),
            "[00:00.00]一"
        );
        assert_eq!(
            read_panel_lyrics(&dir, "two").unwrap().unwrap(),
            "[00:00.00]二"
        );
        assert_eq!(
            read_panel_lyrics(&dir, "copy").unwrap().unwrap(),
            "[00:00.00]一"
        );
        assert!(lyrics_file(&dir, "one").unwrap().ends_with("one.lrc"));
        fs::remove_dir_all(dir).unwrap();
    }
}
