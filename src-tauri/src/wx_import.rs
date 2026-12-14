/* 公众号文章链接导入：WebView2 里直接 fetch 微信文章会被跨域挡掉，
   图片还有防盗链，所以统一从主进程走。这里只做两件事：取回文章 HTML、
   把正文里的远程图片取回并编成 data URL。HTML 的解析/清洗交给前端 DOMParser，
   避免 Rust 侧再维护一套半吊子 HTML 解析器。 */

use base64::Engine;
use serde::Serialize;
use std::io::Read;
use std::time::Duration;

const ARTICLE_HOSTS: &[&str] = &["mp.weixin.qq.com"];
const IMAGE_HOSTS: &[&str] = &["mmbiz.qpic.cn", "res.wx.qq.com"];
const MAX_HTML_BYTES: u64 = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Serialize)]
pub struct FetchedArticle {
    pub url: String,
    pub html: String,
}

#[derive(Serialize)]
pub struct FetchedImage {
    pub url: String,
    pub data_url: String,
    pub mime: String,
    pub bytes: usize,
}

fn agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(6))
            .timeout_read(Duration::from_secs(25))
            .build()
    })
}

fn host_ok(url: &str, allowed: &[&str]) -> bool {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return false;
    }
    let without_scheme = url.split_once("://").map(|(_, r)| r).unwrap_or("");
    let authority = without_scheme.split('/').next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or(authority);
    let host = host.split(':').next().unwrap_or(host);
    allowed.iter().any(|h| {
        host.eq_ignore_ascii_case(h)
            || host
                .to_ascii_lowercase()
                .ends_with(&format!(".{}", h.to_ascii_lowercase()))
    })
}

fn clean_error(_: ureq::Error) -> String {
    /* ureq 的错误串里会带完整请求 URL；界面只该看到人话 */
    "抓取失败，请检查链接和网络连接".to_string()
}

#[tauri::command]
pub async fn wx_article_fetch_link(url: String) -> Result<FetchedArticle, String> {
    let url = url.trim();
    if !url.to_ascii_lowercase().starts_with("http://")
        && !url.to_ascii_lowercase().starts_with("https://")
    {
        return Err("请输入以 http:// 或 https:// 开头的公众号文章链接".to_string());
    }
    if !host_ok(url, ARTICLE_HOSTS) {
        return Err("只支持 mp.weixin.qq.com 的公众号文章链接".to_string());
    }
    let url = url.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let resp = agent()
            .get(&url)
            .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36")
            .set("Accept", "text/html,application/xhtml+xml")
            .set("Accept-Language", "zh-CN,zh;q=0.9")
            .call()
            .map_err(clean_error)?;
        let mut body = Vec::new();
        resp.into_reader()
            .take(MAX_HTML_BYTES)
            .read_to_end(&mut body)
            .map_err(|_| "读取文章内容失败".to_string())?;
        if body.is_empty() {
            return Err("文章返回了空内容".to_string());
        }
        let html = String::from_utf8_lossy(&body).into_owned();
        let lower = html.to_ascii_lowercase();
        /* 这类 /s?src=11&signature=... 链接在部分网络环境会被微信判成机器人，
           返回的是带 TCaptcha 的验证页。以前直接把它交给前端，结果就导入出两个空块。 */
        if lower.contains("mmbizwap:secitptpage/verify.html") || lower.contains("tcaptcha.js") {
            return Err("微信要求安全验证，请在浏览器打开链接完成验证后，复制地址栏里的正式文章链接再导入".to_string());
        }
        if !lower.contains("js_content") && !lower.contains("rich_media_content") {
            return Err("这个链接里没有公众号正文，可能已失效或需要登录".to_string());
        }
        Ok(FetchedArticle { url, html })
    })
    .await
    .map_err(|_| "抓取文章时任务中断".to_string())?
}

#[tauri::command]
pub async fn wx_article_fetch_image(url: String) -> Result<FetchedImage, String> {
    let url = url.trim();
    if !url.to_ascii_lowercase().starts_with("http://")
        && !url.to_ascii_lowercase().starts_with("https://")
    {
        return Err("图片链接不是 http(s) 地址".to_string());
    }
    if !host_ok(url, IMAGE_HOSTS) {
        return Err("图片来源不是公众号图片服务器，已跳过".to_string());
    }
    let url = url.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let resp = agent()
            .get(&url)
            .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36")
            .set("Referer", "https://mp.weixin.qq.com/")
            .set("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
            .call()
            .map_err(clean_error)?;
        let mime = resp
            .header("Content-Type")
            .unwrap_or("image/jpeg")
            .split(';')
            .next()
            .unwrap_or("image/jpeg")
            .trim()
            .to_ascii_lowercase();
        if !mime.starts_with("image/") {
            return Err("链接返回的不是图片".to_string());
        }
        let mut body = Vec::new();
        resp.into_reader()
            .take(MAX_IMAGE_BYTES + 1)
            .read_to_end(&mut body)
            .map_err(|_| "读取图片失败".to_string())?;
        if body.len() > MAX_IMAGE_BYTES as usize {
            return Err("图片太大（上限 8MB），已跳过".to_string());
        }
        if body.is_empty() {
            return Err("图片是空的".to_string());
        }
        let bytes = body.len();
        let encoded = base64::engine::general_purpose::STANDARD.encode(&body);
        Ok(FetchedImage {
            url,
            data_url: format!("data:{};base64,{}", mime, encoded),
            mime,
            bytes,
        })
    })
    .await
    .map_err(|_| "抓取图片时任务中断".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn article_host_is_limited() {
        assert!(host_ok("https://mp.weixin.qq.com/s/abc", ARTICLE_HOSTS));
        assert!(!host_ok("https://example.com/s/abc", ARTICLE_HOSTS));
        assert!(!host_ok("ftp://mp.weixin.qq.com/s/abc", ARTICLE_HOSTS));
    }

    #[test]
    fn wx_image_host_is_limited() {
        assert!(host_ok("https://mmbiz.qpic.cn/mmbiz/abc/640", IMAGE_HOSTS));
        assert!(!host_ok("https://evil.example.com/a.png", IMAGE_HOSTS));
    }
}
