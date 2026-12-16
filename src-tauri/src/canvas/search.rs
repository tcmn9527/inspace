/* canvas::search —— 从原 canvas.rs 拆出的子模块。 */

use super::*;

#[derive(Serialize)]
pub struct SearchHit {
    space: String,
    space_name: String,
    /// 画布文件夹的绝对路径，给搜索结果的第二行显示「画布路径」
    space_path: String,
    item: String,
    kind: String,
    text: String,
}

const SEARCH_LIMIT: usize = 200;
const SEARCH_SNIPPET: usize = 42;

/// 在一段文字里找命中点，切出前后各 42 个字符的片段。
/// 大小写不敏感只在 needle 上做（统一转小写），原文保持原样返回。
fn match_snippet(text: &str, needle: &str) -> Option<String> {
    if text.is_empty() {
        return None;
    }
    let lower = text.to_lowercase();
    let at = lower.find(needle)?;
    /* lowercase 对中文和 ASCII 不改变字节数，但别赌这个：切点一律对齐到字符边界 */
    let mut start = at.saturating_sub(SEARCH_SNIPPET);
    while start > 0 && !text.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (at + needle.len() + SEARCH_SNIPPET).min(text.len());
    while end < text.len() && !text.is_char_boundary(end) {
        end += 1;
    }
    let body = text.get(start..end)?;
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.push_str(body.trim());
    if end < text.len() {
        out.push('…');
    }
    Some(out)
}

/// 跨画布搜索：把所有画布的 items.json 过一遍，只认块里那点文字。
///
/// 不做倒排索引——画布最多几十个，一次全量扫比维护一套索引和它的失效逻辑便宜，
/// 也不会出现「索引说改了、盘上说没改」这种两头对不上的状态。
#[tauri::command]
pub fn canvas_search(
    query: String,
    state: tauri::State<'_, CanvasState>,
) -> Result<Vec<SearchHit>, String> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    let mut hits = Vec::new();
    let (canvases, _) = walk_spaces(&state.root());
    for (id, dir) in canvases {
        if hits.len() >= SEARCH_LIMIT {
            break;
        }
        let Ok(items) = read_items(&dir) else {
            continue;
        };
        let Some(list) = items.as_array() else {
            continue;
        };
        /* 画布名等真搜到东西再读：没命中的画布不该为此多开一次文件 */
        let mut space_name: Option<String> = None;
        for item in list {
            if hits.len() >= SEARCH_LIMIT {
                break;
            }
            let Some(object) = item.as_object() else {
                continue;
            };
            let kind = object.get("type").and_then(|v| v.as_str()).unwrap_or("");
            for key in [
                "name",
                "treeName",
                "brand",
                "sku",
                "spec",
                "note",
                "text",
                "markdown",
                "label",
                "title",
                "targetLabel",
                "src",
            ] {
                let Some(value) = object.get(key).and_then(|v| v.as_str()) else {
                    continue;
                };
                let Some(text) = match_snippet(value, &needle) else {
                    continue;
                };
                let name = space_name
                    .get_or_insert_with(|| {
                        let fallback = dir
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_else(|| id.clone());
                        read_meta(&dir, &fallback).0
                    })
                    .clone();
                hits.push(SearchHit {
                    space: id.clone(),
                    space_name: name,
                    space_path: dir.to_string_lossy().to_string(),
                    item: object
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    kind: kind.to_string(),
                    text,
                });
                /* 一块只报一条：同一块的名字和正文都中了，也就一个结果 */
                break;
            }
        }
    }
    Ok(hits)
}

/// 公众号「从画布插入面板」用：扫全部画布，挑出能转图插进正文的图片 / 图表块。
/// 和 canvas_search 一样全量扫 items.json，不维护索引；每块带上所属画布 id，
/// 前端据此去源画布读图、再存进当前画布（文章所在那块）。
#[derive(Serialize)]
pub struct WxPanel {
    space: String,
    space_name: String,
    id: String,
    kind: String,
    name: String,
    title: String,
    text: String,
    src: String,
    source: String,
    mermaid: String,
    chart_style: String,
    linked: bool,
    w: f64,
    h: f64,
}

#[tauri::command]
pub fn canvas_wx_panels(
    state: tauri::State<'_, CanvasState>,
) -> Result<Vec<WxPanel>, String> {
    let mut out = Vec::new();
    let (canvases, _) = walk_spaces(&state.root());
    for (id, dir) in canvases {
        let Ok(items) = read_items(&dir) else {
            continue;
        };
        let Some(list) = items.as_array() else {
            continue;
        };
        let mut space_name: Option<String> = None;
        for raw in list {
            let Some(object) = raw.as_object() else {
                continue;
            };
            let kind = object.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if kind != "image" && kind != "chart" {
                continue;
            }
            /* 图片要有 src，图表要有 source/mermaid，否则转不出图 */
            let src = object.get("src").and_then(|v| v.as_str()).unwrap_or("");
            let source = object.get("source").and_then(|v| v.as_str()).unwrap_or("");
            let mermaid = object.get("mermaid").and_then(|v| v.as_str()).unwrap_or("");
            if kind == "image" && src.trim().is_empty() {
                continue;
            }
            if kind == "chart" && source.trim().is_empty() && mermaid.trim().is_empty() {
                continue;
            }
            let name = space_name
                .get_or_insert_with(|| {
                    let fallback = dir
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| id.clone());
                    read_meta(&dir, &fallback).0
                })
                .clone();
            out.push(WxPanel {
                space: id.clone(),
                space_name: name,
                id: object.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                kind: kind.to_string(),
                name: object.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                title: object.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                text: object.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                src: src.to_string(),
                source: source.to_string(),
                mermaid: mermaid.to_string(),
                chart_style: object.get("chartStyle").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                linked: object.get("linked").and_then(|v| v.as_bool()).unwrap_or(false),
                w: object.get("w").and_then(|v| v.as_f64()).unwrap_or(0.0),
                h: object.get("h").and_then(|v| v.as_f64()).unwrap_or(0.0),
            });
        }
    }
    Ok(out)
}
