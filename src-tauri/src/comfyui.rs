//! 本地 ComfyUI 出图。
//!
//! ComfyUI 的 `/prompt` 要的是 API 格式工作流图，不是普通界面工作流。
//! 这里用两种方式把面板参数写进工作流：
//! - 工作流里写 `{{prompt}}`、`{{width}}` 等占位符，最明确；
//! - 没写占位符时，按常见节点输入自动找提示词、尺寸、seed 和 LoadImage。

use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde_json::{Map, Value, json};

use crate::gen_core::{GenRequest, Mode, Out};
use crate::imageapi::ApiConfig;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const WAIT_TIMEOUT: Duration = Duration::from_secs(900);
const BODY_LIMIT: u64 = 128 * 1024 * 1024;

#[derive(Default)]
struct UsedTokens {
    prompt: bool,
    negative: bool,
    width: bool,
    height: bool,
    seed: bool,
    image: bool,
    mask: bool,
}

struct TokenValues {
    prompt: String,
    negative: String,
    width: i64,
    height: i64,
    seed: i64,
    strength: f64,
    image: String,
    mask: String,
    aspect_ratio: String,
    megapixels: f64,
}

pub fn generate(
    config: &ApiConfig,
    req: &GenRequest,
    canceled: &AtomicBool,
) -> Result<Out, String> {
    if canceled.load(Ordering::Relaxed) {
        return Err("已取消".to_string());
    }
    let mode = Mode::pick(req.mode.as_deref(), req.images.len());
    if mode == Mode::Upscale {
        return Err("ComfyUI 工作流里没有配置高清放大；换一档模式或改用专门的工作流".to_string());
    }
    let base = config.comfy_base();
    let workflow_path = config.comfy_workflow.trim();
    if workflow_path.is_empty() {
        return Err("还没选择 ComfyUI 工作流 JSON".to_string());
    }
    let text = std::fs::read_to_string(Path::new(workflow_path))
        .map_err(|e| format!("ComfyUI 工作流读不出来（{workflow_path}）：{e}"))?;
    let mut workflow: Value =
        serde_json::from_str(&text).map_err(|e| format!("ComfyUI 工作流不是有效 JSON：{e}"))?;
    if !workflow.is_object() {
        return Err("ComfyUI 工作流顶层必须是节点对象".to_string());
    }

    let image = if req.images.is_empty() {
        String::new()
    } else {
        upload_image(&base, "inspace-input", &req.images[0])?
    };
    let mask = if req.mask.as_deref().unwrap_or("").trim().is_empty() {
        String::new()
    } else {
        upload_image(&base, "inspace-mask", req.mask.as_deref().unwrap_or(""))?
    };

    let (width, height) = (
        req.width.unwrap_or(1024).clamp(64, 4096) as i64,
        req.height.unwrap_or(1024).clamp(64, 4096) as i64,
    );
    let seed = req.seed.filter(|value| *value >= 0).unwrap_or_else(|| {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(1);
        (nanos & 0x7fff_ffff_ffff_ffff) as i64
    });
    let values = TokenValues {
        prompt: req.prompt.trim().to_string(),
        negative: req.negative.clone().unwrap_or_default(),
        width,
        height,
        seed,
        strength: req.strength.unwrap_or(1.0).clamp(0.0, 1.0) as f64,
        image,
        mask,
        aspect_ratio: aspect_of(width as i32, height as i32),
        megapixels: ((width * height) as f64 / 1_000_000.0).clamp(0.1, 4.0),
    };
    let mut used = UsedTokens::default();
    replace_tokens(&mut workflow, &values, &mut used);
    bind_workflow(&mut workflow, req, mode, &values, &mut used)?;

    let client_id = format!(
        "inspace-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let body = json!({ "prompt": workflow, "client_id": client_id });
    let url = format!("{base}/prompt");
    let value = post_json(&url, &body)?;
    if let Some(errors) = value
        .get("node_errors")
        .filter(|v| !v.as_object().map(Map::is_empty).unwrap_or(true))
    {
        return Err(format!(
            "ComfyUI 拒绝了工作流：{}",
            trim_text(&errors.to_string(), 800)
        ));
    }
    let prompt_id = value
        .get("prompt_id")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            format!(
                "ComfyUI 没有返回 prompt_id：{}",
                trim_text(&value.to_string(), 500)
            )
        })?
        .to_string();

    let started = Instant::now();
    loop {
        if canceled.load(Ordering::Relaxed) {
            let _ = ureq::post(&format!("{base}/interrupt"))
                .timeout(REQUEST_TIMEOUT)
                .send_bytes(b"{}");
            return Err("已取消".to_string());
        }
        if started.elapsed() > WAIT_TIMEOUT {
            return Err(
                "ComfyUI 等了 15 分钟还没出结果；任务可能仍在队列里，可去 ComfyUI 查看".to_string(),
            );
        }
        std::thread::sleep(Duration::from_millis(700));
        let history_url = format!("{base}/history/{prompt_id}");
        let history = get_json(&history_url)?;
        let Some(entry) = history.get(&prompt_id) else {
            continue;
        };
        if let Some(status) = entry.get("status") {
            if status.get("status_str").and_then(Value::as_str) == Some("error") {
                return Err(format!(
                    "ComfyUI 执行失败：{}",
                    trim_text(&status.to_string(), 800)
                ));
            }
            if status.get("completed").and_then(Value::as_bool) == Some(false)
                && status.get("status_str").and_then(Value::as_str) == Some("error")
            {
                return Err(format!(
                    "ComfyUI 执行失败：{}",
                    trim_text(&status.to_string(), 800)
                ));
            }
        }
        if let Some((filename, subfolder, kind)) = find_output_image(entry) {
            let bytes = download_view(&base, &filename, &subfolder, &kind)?;
            return decode_image(&bytes);
        }
    }
}

pub fn probe(config: &ApiConfig) -> Result<String, String> {
    let base = config.comfy_base();
    let value = get_json(&format!("{base}/system_stats"))?;
    let version = value
        .pointer("/system/comfyui_version")
        .and_then(Value::as_str)
        .unwrap_or("");
    let python = value
        .pointer("/system/python_version")
        .and_then(Value::as_str)
        .unwrap_or("");
    let queue = get_json(&format!("{base}/queue")).unwrap_or_else(|_| json!({}));
    let running = queue
        .get("queue_running")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let pending = queue
        .get("queue_pending")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let version = if version.is_empty() {
        "未知版本"
    } else {
        version
    };
    let python = if python.is_empty() {
        String::new()
    } else {
        format!(
            " · Python {}",
            python.split_whitespace().next().unwrap_or("")
        )
    };
    Ok(format!(
        "ComfyUI {version}{python} · 队列 {running} 运行 / {pending} 等待"
    ))
}

fn bind_workflow(
    workflow: &mut Value,
    req: &GenRequest,
    mode: Mode,
    values: &TokenValues,
    used: &mut UsedTokens,
) -> Result<(), String> {
    if !used.prompt {
        if !bind_prompt_input(workflow, &values.prompt) {
            return Err(
                "工作流里没找到提示词输入。请把要接收面板提示词的字符串值改成 \"{{prompt}}\"。"
                    .to_string(),
            );
        }
    }
    if !used.negative && !values.negative.trim().is_empty() {
        bind_text_input(workflow, "negative_prompt", &values.negative, true);
    }
    if !used.width || !used.height {
        if !bind_numeric_dimensions(workflow, values.width, values.height) {
            bind_resolution_selector(workflow, values);
        }
    }
    if !used.seed {
        bind_seed(workflow, values.seed);
    }
    if mode != Mode::Text && !used.image {
        if values.image.is_empty() || !bind_image_input(workflow, &values.image, false) {
            return Err(
                "工作流没有接收参考图的 LoadImage 节点。请给 LoadImage 的 image 值写 \"{{image}}\" 或添加一个 LoadImage。"
                    .to_string(),
            );
        }
    }
    if !used.mask && !values.mask.is_empty() {
        if !bind_image_input(workflow, &values.mask, true) {
            return Err(
                "工作流没有接收遮罩的 LoadImageMask 节点。请给它的 image 值写 \"{{mask}}\" 或添加一个 LoadImageMask。"
                    .to_string(),
            );
        }
    }
    let _ = req;
    Ok(())
}

fn replace_tokens(value: &mut Value, vars: &TokenValues, used: &mut UsedTokens) {
    match value {
        Value::Object(map) => {
            for child in map.values_mut() {
                replace_tokens(child, vars, used);
            }
        }
        Value::Array(items) => {
            for child in items {
                replace_tokens(child, vars, used);
            }
        }
        Value::String(text) => {
            if text == "{{width}}" {
                *value = json!(vars.width);
                used.width = true;
                return;
            }
            if text == "{{height}}" {
                *value = json!(vars.height);
                used.height = true;
                return;
            }
            if text == "{{seed}}" {
                *value = json!(vars.seed);
                used.seed = true;
                return;
            }
            if text == "{{strength}}" {
                *value = json!(vars.strength);
                return;
            }
            if text == "{{megapixels}}" {
                *value = json!(vars.megapixels);
                return;
            }
            if text == "{{aspect_ratio}}" {
                *value = Value::String(vars.aspect_ratio.clone());
                return;
            }
            let mut next = text.clone();
            if next.contains("{{prompt}}") {
                used.prompt = true;
                next = next.replace("{{prompt}}", &vars.prompt);
            }
            for token in ["{{negative}}", "{{negative_prompt}}"] {
                if next.contains(token) {
                    used.negative = true;
                    next = next.replace(token, &vars.negative);
                }
            }
            if next.contains("{{image}}") {
                used.image = true;
                next = next.replace("{{image}}", &vars.image);
            }
            if next.contains("{{mask}}") {
                used.mask = true;
                next = next.replace("{{mask}}", &vars.mask);
            }
            if next != *text {
                *text = next;
            }
        }
        _ => {}
    }
}

/* 找「真正吃到提示词的那一格」，按链接从 TextEncode 类节点的正向输入往上游走。
   像 Qwen Image 那种「TextGenerate 润色 → 切换开关 → PreviewAny → TextEncode」的工作流，
   开关关着时真正生效的是开关上的 on_false 字面量，润色节点的 prompt 根本没接进图里；
   以前按类名打分挑中 TextGenerate.prompt，写了也没效果。这条路会顺着链接准确地落到
   当前生效的那段文字上：开着开关改润色节点的 prompt，关着开关改开关分支上的字面量。 */
fn bind_prompt_input(workflow: &mut Value, text: &str) -> bool {
    if let Some((id, key)) = find_prompt_target(workflow) {
        if let Some(inputs) = workflow
            .get_mut(&id)
            .and_then(|node| node.get_mut("inputs"))
            .and_then(Value::as_object_mut)
        {
            inputs.insert(key, Value::String(text.to_string()));
            return true;
        }
    }
    bind_text_input(workflow, "prompt", text, false)
}

fn find_prompt_target(workflow: &Value) -> Option<(String, String)> {
    let nodes = workflow.as_object()?;
    for (id, node) in nodes {
        if !is_text_encoder(node) {
            continue;
        }
        let Some(inputs) = node.get("inputs").and_then(Value::as_object) else {
            continue;
        };
        for key in ["prompt", "text", "positive", "positive_prompt"] {
            let Some(value) = inputs.get(key) else {
                continue;
            };
            match value {
                Value::String(_) => return Some((id.clone(), key.to_string())),
                Value::Array(_) => {
                    if let Some(found) = resolve_link_value(nodes, value, 0) {
                        return Some(found);
                    }
                }
                _ => {}
            }
        }
    }
    None
}

fn is_text_encoder(node: &Value) -> bool {
    let class = node
        .get("class_type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let title = node
        .pointer("/_meta/title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    if !(class.contains("textencode") || class.contains("cliptextencode")) {
        return false;
    }
    /* 正向提示词入口：负向编码节点不参与（负向走另一条绑定） */
    let label = format!("{class} {title}");
    !(label.contains("negative") || label.contains("负面") || label.contains("反向"))
}

/* value 是输入值：链接写成 ["节点id", 输出序号]。沿链接找到承载提示词的「节点 id + 输入键」 */
fn resolve_link_value(
    nodes: &Map<String, Value>,
    value: &Value,
    depth: usize,
) -> Option<(String, String)> {
    if depth > 24 {
        return None;
    }
    let Value::Array(link) = value else {
        return None;
    };
    let id = link.first()?.as_str()?;
    let node = nodes.get(id)?;
    let inputs = node.get("inputs").and_then(Value::as_object)?;
    let class = node
        .get("class_type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let title = node
        .pointer("/_meta/title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();

    /* 开关节点：按 switch 当前值走生效的那一路；布尔从上游连过来的不确定时先试 on_true */
    if class.contains("switch") || title.contains("切换") {
        let flag = inputs
            .get("switch")
            .or_else(|| inputs.get("toggle"))
            .or_else(|| inputs.get("select"))
            .and_then(Value::as_bool);
        let order: [&str; 2] = if flag == Some(false) {
            ["on_false", "on_true"]
        } else {
            ["on_true", "on_false"]
        };
        for key in order {
            let Some(branch) = inputs.get(key) else {
                continue;
            };
            if branch.is_string() {
                return Some((id.to_string(), key.to_string()));
            }
            if let Some(found) = resolve_link_value(nodes, branch, depth + 1) {
                return Some(found);
            }
        }
        return None;
    }

    /* 普通节点：自身带字符串提示词输入就是落点（TextGenerate.prompt、CLIPTextEncode.text 等） */
    for key in ["prompt", "text", "positive", "positive_prompt"] {
        if inputs.get(key).and_then(Value::as_str).is_some() {
            return Some((id.to_string(), key.to_string()));
        }
    }

    /* 预览/透传节点（PreviewAny 之类）：顺链接继续往上找 */
    if class.contains("preview") || title.contains("预览") {
        for child in inputs.values() {
            if let Some(found) = resolve_link_value(nodes, child, depth + 1) {
                return Some(found);
            }
        }
    }
    None
}

fn bind_text_input(workflow: &mut Value, key: &str, text: &str, negative_only: bool) -> bool {
    let mut best: Option<(i32, String)> = None;
    if let Some(nodes) = workflow.as_object() {
        for (id, node) in nodes {
            let Some(inputs) = node.get("inputs").and_then(Value::as_object) else {
                continue;
            };
            let value = inputs.get(key).or_else(|| inputs.get("text"));
            if !value.and_then(Value::as_str).is_some() {
                continue;
            }
            let class = node.get("class_type").and_then(Value::as_str).unwrap_or("");
            let title = node
                .pointer("/_meta/title")
                .and_then(Value::as_str)
                .unwrap_or("");
            let lower = format!("{class} {title}").to_ascii_lowercase();
            let negative = lower.contains("negative")
                || lower.contains("负面")
                || lower.contains("反向")
                || title.contains("负向");
            if negative_only != negative {
                continue;
            }
            let score = if lower.contains("textencode") || lower.contains("cliptextencode") {
                20
            } else if lower.contains("textgenerate") {
                15
            } else if lower.contains("prompt") || title.contains("提示词") {
                10
            } else {
                1
            };
            if best.as_ref().map(|(old, _)| score > *old).unwrap_or(true) {
                best = Some((score, id.clone()));
            }
        }
    }
    let Some((_, id)) = best else {
        return false;
    };
    let Some(inputs) = workflow
        .get_mut(&id)
        .and_then(|node| node.get_mut("inputs"))
        .and_then(Value::as_object_mut)
    else {
        return false;
    };
    let target = if inputs.get(key).and_then(Value::as_str).is_some() {
        key
    } else {
        "text"
    };
    inputs.insert(target.to_string(), Value::String(text.to_string()));
    true
}

fn bind_numeric_dimensions(workflow: &mut Value, width: i64, height: i64) -> bool {
    let Some(nodes) = workflow.as_object_mut() else {
        return false;
    };
    for node in nodes.values_mut() {
        let Some(inputs) = node.get_mut("inputs").and_then(Value::as_object_mut) else {
            continue;
        };
        if inputs.get("width").and_then(Value::as_i64).is_none()
            || inputs.get("height").and_then(Value::as_i64).is_none()
        {
            continue;
        }
        inputs.insert("width".to_string(), json!(width));
        inputs.insert("height".to_string(), json!(height));
        return true;
    }
    false
}

fn bind_resolution_selector(workflow: &mut Value, vars: &TokenValues) -> bool {
    let Some(nodes) = workflow.as_object_mut() else {
        return false;
    };
    for node in nodes.values_mut() {
        let Some(inputs) = node.get_mut("inputs").and_then(Value::as_object_mut) else {
            continue;
        };
        if !inputs.contains_key("aspect_ratio")
            || inputs.get("megapixels").and_then(Value::as_f64).is_none()
        {
            continue;
        }
        let old = inputs
            .get("aspect_ratio")
            .and_then(Value::as_str)
            .unwrap_or("");
        let next = resolution_label(&vars.aspect_ratio, old);
        inputs.insert("aspect_ratio".to_string(), Value::String(next));
        inputs.insert("megapixels".to_string(), json!(vars.megapixels));
        return true;
    }
    false
}

fn resolution_label(ratio: &str, current: &str) -> String {
    let current_ratio = current.split_whitespace().next().unwrap_or("");
    if current_ratio == ratio {
        return current.to_string();
    }
    let known = match ratio {
        "1:1" => "1:1 (Square)",
        "2:3" => "2:3 (Portrait Photo)",
        "3:2" => "3:2 (Photo)",
        "3:4" => "3:4 (Portrait Standard)",
        "4:3" => "4:3 (Standard)",
        "9:16" => "9:16 (Portrait Widescreen)",
        "16:9" => "16:9 (Widescreen)",
        "21:9" => "21:9 (Ultrawide)",
        _ => ratio,
    };
    known.to_string()
}

fn bind_seed(workflow: &mut Value, seed: i64) -> bool {
    let Some(nodes) = workflow.as_object_mut() else {
        return false;
    };
    for node in nodes.values_mut() {
        let Some(inputs) = node.get_mut("inputs").and_then(Value::as_object_mut) else {
            continue;
        };
        for key in ["seed", "noise_seed"] {
            if inputs.get(key).and_then(Value::as_i64).is_some() {
                inputs.insert(key.to_string(), json!(seed));
                return true;
            }
        }
    }
    false
}

fn bind_image_input(workflow: &mut Value, name: &str, mask: bool) -> bool {
    let Some(nodes) = workflow.as_object_mut() else {
        return false;
    };
    for node in nodes.values_mut() {
        let class = node.get("class_type").and_then(Value::as_str).unwrap_or("");
        let wanted = if mask {
            class.contains("Mask")
        } else {
            class.contains("LoadImage") && !class.contains("Mask")
        };
        if !wanted {
            continue;
        }
        let Some(inputs) = node.get_mut("inputs").and_then(Value::as_object_mut) else {
            continue;
        };
        if inputs.get("image").and_then(Value::as_str).is_some() {
            inputs.insert("image".to_string(), Value::String(name.to_string()));
            return true;
        }
    }
    false
}

fn find_output_image(entry: &Value) -> Option<(String, String, String)> {
    let outputs = entry.get("outputs")?.as_object()?;
    for node in outputs.values() {
        let Some(images) = node.get("images").and_then(Value::as_array) else {
            continue;
        };
        for image in images {
            let filename = image.get("filename").and_then(Value::as_str)?;
            let subfolder = image.get("subfolder").and_then(Value::as_str).unwrap_or("");
            let kind = image
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or("output");
            if !filename.is_empty() {
                return Some((
                    filename.to_string(),
                    subfolder.to_string(),
                    kind.to_string(),
                ));
            }
        }
    }
    None
}

fn upload_image(base: &str, prefix: &str, text: &str) -> Result<String, String> {
    let bytes = base64_image(text)?;
    let filename = format!(
        "{}-{}-{}.png",
        prefix,
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let boundary = format!(
        "inspace-{:x}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let mut body = Vec::new();
    for (name, value) in [("type", "input"), ("overwrite", "true")] {
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
            )
            .as_bytes(),
        );
    }
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{filename}\"\r\nContent-Type: image/png\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(&bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let url = format!("{base}/upload/image");
    let resp = agent()
        .post(&url)
        .set(
            "Content-Type",
            &format!("multipart/form-data; boundary={boundary}"),
        )
        .send_bytes(&body)
        .map_err(|e| error_of(e, &url))?;
    let value = json_body(resp)?;
    let name = value
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(&filename);
    let subfolder = value.get("subfolder").and_then(Value::as_str).unwrap_or("");
    Ok(if subfolder.is_empty() {
        name.to_string()
    } else {
        format!("{subfolder}/{name}")
    })
}

fn download_view(
    base: &str,
    filename: &str,
    subfolder: &str,
    kind: &str,
) -> Result<Vec<u8>, String> {
    let url = format!("{base}/view");
    let resp = agent()
        .get(&url)
        .query("filename", filename)
        .query("subfolder", subfolder)
        .query("type", kind)
        .call()
        .map_err(|e| error_of(e, &url))?;
    let mut reader = resp.into_reader().take(BODY_LIMIT);
    let mut bytes = Vec::new();
    reader
        .read_to_end(&mut bytes)
        .map_err(|e| format!("ComfyUI 结果下载失败：{e}"))?;
    Ok(bytes)
}

fn decode_image(bytes: &[u8]) -> Result<Out, String> {
    let decoded =
        image::load_from_memory(bytes).map_err(|e| format!("ComfyUI 返回的图打不开：{e}"))?;
    let rgb = decoded.to_rgb8();
    let (width, height) = rgb.dimensions();
    Ok(Out {
        width,
        height,
        channel: 3,
        pixels: rgb.into_raw(),
    })
}

fn post_json(url: &str, body: &Value) -> Result<Value, String> {
    let text = serde_json::to_string(body).map_err(|e| format!("请求拼不起来：{e}"))?;
    let resp = agent()
        .post(url)
        .set("Content-Type", "application/json")
        .send_bytes(text.as_bytes())
        .map_err(|e| error_of(e, url))?;
    json_body(resp)
}

fn get_json(url: &str) -> Result<Value, String> {
    let resp = agent().get(url).call().map_err(|e| error_of(e, url))?;
    json_body(resp)
}

fn json_body(resp: ureq::Response) -> Result<Value, String> {
    let mut reader = resp.into_reader().take(BODY_LIMIT);
    let mut bytes = Vec::new();
    reader
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读 ComfyUI 返回失败：{e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| {
        format!(
            "ComfyUI 返回的不是 JSON：{e}｜{}",
            trim_text(&String::from_utf8_lossy(&bytes), 300)
        )
    })
}

fn error_of(error: ureq::Error, url: &str) -> String {
    match error {
        ureq::Error::Status(code, resp) => {
            let mut reader = resp.into_reader().take(16 * 1024);
            let mut bytes = Vec::new();
            let _ = reader.read_to_end(&mut bytes);
            format!(
                "ComfyUI 回了 HTTP {code}（{url}）：{}",
                trim_text(&String::from_utf8_lossy(&bytes), 800)
            )
        }
        other => format!("连不上 ComfyUI（{url}）：{other}"),
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .build()
}

fn base64_image(text: &str) -> Result<Vec<u8>, String> {
    let body = match text.find(',') {
        Some(at) if text.starts_with("data:") => &text[at + 1..],
        _ => text,
    };
    BASE64
        .decode(body.trim())
        .map_err(|e| format!("参考图不是 base64：{e}"))
}

fn aspect_of(width: i32, height: i32) -> String {
    let want = width.max(1) as f64 / height.max(1) as f64;
    let options = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16"];
    options
        .iter()
        .copied()
        .min_by(|a, b| ratio_gap(a, want).total_cmp(&ratio_gap(b, want)))
        .unwrap_or("1:1")
        .to_string()
}

fn ratio_gap(text: &str, want: f64) -> f64 {
    let (w, h) = text.split_once(':').unwrap_or(("1", "1"));
    (w.parse::<f64>().unwrap_or(1.0) / h.parse::<f64>().unwrap_or(1.0) - want).abs()
}

fn trim_text(text: &str, limit: usize) -> String {
    let one_line = text.replace(['\r', '\n'], " ");
    let trimmed = one_line.trim();
    if trimmed.chars().count() <= limit {
        trimmed.to_string()
    } else {
        format!("{}…", trimmed.chars().take(limit).collect::<String>())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars() -> TokenValues {
        TokenValues {
            prompt: "一座未来城市".to_string(),
            negative: "模糊".to_string(),
            width: 1024,
            height: 768,
            seed: 42,
            strength: 0.6,
            image: "input.png".to_string(),
            mask: "mask.png".to_string(),
            aspect_ratio: "4:3".to_string(),
            megapixels: 0.8,
        }
    }

    #[test]
    fn replaces_string_and_numeric_tokens() {
        let mut workflow = json!({
            "1": { "inputs": {
                "text": "画：{{prompt}}",
                "width": "{{width}}",
                "height": "{{height}}",
                "seed": "{{seed}}"
            }}
        });
        let mut used = UsedTokens::default();
        replace_tokens(&mut workflow, &vars(), &mut used);
        assert_eq!(
            workflow.pointer("/1/inputs/text").and_then(Value::as_str),
            Some("画：一座未来城市")
        );
        assert_eq!(
            workflow.pointer("/1/inputs/width").and_then(Value::as_i64),
            Some(1024)
        );
        assert_eq!(
            workflow.pointer("/1/inputs/height").and_then(Value::as_i64),
            Some(768)
        );
        assert_eq!(
            workflow.pointer("/1/inputs/seed").and_then(Value::as_i64),
            Some(42)
        );
        assert!(used.prompt && used.width && used.height && used.seed);
    }

    #[test]
    fn auto_binds_common_nodes() {
        let mut workflow = json!({
            "prompt": {
                "class_type": "TextGenerate",
                "_meta": { "title": "提示词" },
                "inputs": { "prompt": "old" }
            },
            "size": {
                "class_type": "ResolutionSelector",
                "inputs": { "aspect_ratio": "1:1 (Square)", "megapixels": 1.0 }
            },
            "sample": {
                "class_type": "KSampler",
                "inputs": { "seed": 1 }
            }
        });
        let mut values = vars();
        values.mask.clear();
        let mut used = UsedTokens::default();
        bind_workflow(&mut workflow, &request(), Mode::Text, &values, &mut used).expect("bind");
        assert_eq!(
            workflow
                .pointer("/prompt/inputs/prompt")
                .and_then(Value::as_str),
            Some("一座未来城市")
        );
        assert_eq!(
            workflow
                .pointer("/size/inputs/aspect_ratio")
                .and_then(Value::as_str),
            Some("4:3 (Standard)")
        );
        assert_eq!(
            workflow
                .pointer("/sample/inputs/seed")
                .and_then(Value::as_i64),
            Some(42)
        );
    }

    #[test]
    fn binds_prompt_through_switch_and_preview() {
        let graph = |switch: bool| {
            json!({
                "459:452": {
                    "class_type": "TextEncodeQwenImage21",
                    "inputs": {
                        "prompt": ["459:472", 0],
                        "negative_prompt": ""
                    }
                },
                "459:472": {
                    "class_type": "PreviewAny",
                    "inputs": { "source": ["459:474", 0] }
                },
                "459:474": {
                    "class_type": "ComfySwitchNode",
                    "inputs": {
                        "switch": switch,
                        "on_false": "默认英文提示词",
                        "on_true": ["459:471", 0]
                    }
                },
                "459:471": {
                    "class_type": "TextGenerate",
                    "inputs": { "prompt": "旧的润色提示词" }
                }
            })
        };
        let mut values = vars();
        values.mask.clear();

        /* 开关关着：真正生效的是 on_false 字面量，改它、不碰被断开的润色节点 */
        let mut off = graph(false);
        let mut used = UsedTokens::default();
        bind_workflow(&mut off, &request(), Mode::Text, &values, &mut used).expect("bind off");
        assert_eq!(
            off.pointer("/459:474/inputs/on_false").and_then(Value::as_str),
            Some("一座未来城市")
        );
        assert_eq!(
            off.pointer("/459:471/inputs/prompt").and_then(Value::as_str),
            Some("旧的润色提示词")
        );

        /* 开关开着：跟着 on_true 的链接改到 TextGenerate.prompt */
        let mut on = graph(true);
        let mut used = UsedTokens::default();
        bind_workflow(&mut on, &request(), Mode::Text, &values, &mut used).expect("bind on");
        assert_eq!(
            on.pointer("/459:471/inputs/prompt").and_then(Value::as_str),
            Some("一座未来城市")
        );
        assert_eq!(
            on.pointer("/459:474/inputs/on_false").and_then(Value::as_str),
            Some("默认英文提示词")
        );
    }

    #[test]
    fn finds_output_image() {
        let entry = json!({
            "outputs": {
                "9": {
                    "images": [{
                        "filename": "out.png",
                        "subfolder": "batch",
                        "type": "output"
                    }]
                }
            }
        });
        assert_eq!(
            find_output_image(&entry),
            Some((
                "out.png".to_string(),
                "batch".to_string(),
                "output".to_string()
            ))
        );
    }

    fn request() -> GenRequest {
        GenRequest {
            block: "test".to_string(),
            prompt: "old".to_string(),
            negative: None,
            width: Some(1024),
            height: Some(768),
            steps: None,
            cfg: None,
            seed: Some(42),
            images: Vec::new(),
            mode: Some("t2i".to_string()),
            strength: None,
            mask: None,
            family: None,
            refine: None,
            refine_strength: None,
        }
    }
}
