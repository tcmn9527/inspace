/* 电子书只读解析：epub 是 zip + xhtml，mobi/azw3 是 Palm 数据库（PalmDOC 或 Huffman
 * 压缩，azw3 还要按骨架/碎片索引把 KF8 正文拼回去）。
 * 全自己解，不落临时文件、不调用外部程序。
 * 输出是已经清洗过的单章 HTML：图片内联成 data URL，脚本和事件属性全部丢掉，
 * 前端只管把它塞进一个不带 allow-scripts 的 iframe。 */

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

const MAX_ENTRY_BYTES: u64 = 48 * 1024 * 1024;
/* 一章拼起来超过这个长度就不再往同一节里塞了：有些书每一页都没有 <title>，
全并进去会变成一本「一节」的书。 */
const MAX_CHAPTER_BYTES: usize = 300_000;

/* KF8 的书普遍比 mobi6 大，几百兆的合集很常见；记录是懒读的，所以不占内存 */
const MAX_PDB_BYTES: u64 = 1024 * 1024 * 1024;
/* 一章里的图片全塞进 IPC 会撑爆内存：超过这个量就只留文字 */
const MAX_CHAPTER_ASSETS: usize = 10 * 1024 * 1024;

#[derive(serde::Serialize)]
pub struct Book {
    pub format: &'static str,
    pub title: String,
    pub author: String,
    pub chapters: Vec<String>,
}

#[derive(serde::Serialize, Clone)]
pub struct Chapter {
    pub title: String,
    pub html: String,
    /* 清洗后的正文片段（不含 reader_wrap 壳）。书页文档只在首次建帧时解析一次，
       后续翻章把这个片段发进帧里替换 <body>，字体 CSS 不必每章重新内联/解析。 */
    pub body: String,
}

/* 翻章缓存：整本书的目录解析结果 + 每章排好的 HTML 各留一份，按「路径 + 文件修改时间」
   认同一本书。文件没动就直接给缓存，翻章不再每次重解整本 epub、图片也不重复转 data URL。
   书被外部改过（mtime 变了）就整条作废重解。用 Mutex 是因为 Tauri 的命令在线程池里跑。 */
struct BookCacheEntry {
    modified: Option<SystemTime>,
    parsed: Option<EpubBody>,
    chapters: HashMap<usize, Chapter>,
}

static BOOK_CACHE: OnceLock<Mutex<HashMap<String, BookCacheEntry>>> = OnceLock::new();
/* 按「最近解过的 64 本」粗粒度淘汰整本，避免每章单独 LRU 在线程池里互相抢锁；
   每本内部最多留 48 章排好的 HTML（和前端章节缓存同量级），图片 data URL 很占内存。 */
const BOOK_CACHE_MAX: usize = 64;
const CHAPTER_CACHE_MAX: usize = 48;

fn cache_key(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn file_modified(path: &Path) -> Option<SystemTime> {
    std::fs::metadata(path).ok()?.modified().ok()
}

fn with_cache<T>(path: &Path, f: impl FnOnce(&mut BookCacheEntry) -> T) -> T {
    let cache = BOOK_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut map = cache.lock().unwrap_or_else(|e| e.into_inner());
    let key = cache_key(path);
    let modified = file_modified(path);
    let stale = map
        .get(&key)
        .map(|e| e.modified != modified)
        .unwrap_or(false);
    if stale {
        map.remove(&key);
    }
    if !map.contains_key(&key) && map.len() >= BOOK_CACHE_MAX {
        /* 随便丢一本最旧的：HashMap 无序，但缓存丢谁都不影响正确性 */
        if let Some(old) = map.keys().next().cloned() {
            map.remove(&old);
        }
    }
    let entry = map.entry(key).or_insert_with(|| BookCacheEntry {
        modified,
        parsed: None,
        chapters: HashMap::new(),
    });
    f(entry)
}

/// 从书里抽出来的封面图（原始字节，没转码）。没有封面就是 None。
pub struct Cover {
    pub mime: String,
    pub bytes: Vec<u8>,
}

pub fn open(path: &Path) -> Result<Book, String> {
    match ext_of(path).as_str() {
        "epub" => epub_open(path),
        "mobi" | "azw" | "azw3" => kindle_open(path),
        _ => Err("这种格式还不支持预览".to_string()),
    }
}

pub fn chapter(path: &Path, index: usize) -> Result<Chapter, String> {
    match ext_of(path).as_str() {
        "epub" => epub_chapter(path, index),
        "mobi" | "azw" | "azw3" => kindle_chapter(path, index),
        _ => Err("这种格式还不支持预览".to_string()),
    }
}

/* mobi 家族有两种壳：MOBI6（正文直接在记录里）和 KF8（正文要按索引拼回去）。
azw3 基本都是 KF8，但 .mobi 也有 KF8 的，所以按文件头里的版本号分流，不看扩展名。 */
fn kindle_open(path: &Path) -> Result<Book, String> {
    if kf8_is_kf8(path)? {
        kf8_open(path)
    } else {
        mobi_open(path)
    }
}

fn kindle_chapter(path: &Path, index: usize) -> Result<Chapter, String> {
    if kf8_is_kf8(path)? {
        kf8_chapter(path, index)
    } else {
        mobi_chapter(path, index)
    }
}

fn kf8_is_kf8(path: &Path) -> Result<bool, String> {
    let mut pdb = Pdb::open(path)?;
    let rec0 = pdb.record(0)?;
    Ok(be32(&rec0, 0x24).unwrap_or(0) >= 8)
}

/// 封面的三种出处，按可信度排：
///   1. OPF 里 `properties="cover-image"` 的那条（EPUB3 的标准写法）
///   2. `<meta name="cover" content="id"/>` 指到的那条（EPUB2 的老写法）
///   3. 兜底：manifest 里文件名带 cover 的第一张图
/// MOBI 的封面藏在 EXTH 里，暂时不抽——没有就退回文字封面，不影响阅读。
pub fn cover(path: &Path) -> Result<Option<Cover>, String> {
    match ext_of(path).as_str() {
        "epub" => epub_cover(path),
        /* mobi/azw 的封面是书里的一张图：EXTH 记录 201（封面）/202（缩略图）
        给的是「第几张图片」，配合 MOBI 头的 first image 记录号就能取到 */
        "mobi" | "azw" | "azw3" => mobi_cover(path),
        _ => Ok(None),
    }
}

/* mobi 包里那张封面图：EXTH 的 cover offset 是从首张图片记录开始数的序号 */
fn mobi_cover(path: &Path) -> Result<Option<Cover>, String> {
    let mut pdb = Pdb::open(path)?;
    let rec0 = pdb.record(0)?;
    let flags = be32(&rec0, 0x80).unwrap_or(0);
    let header_len = be32(&rec0, 0x14).unwrap_or(0) as usize;
    let start = 0x10usize.saturating_add(header_len);
    if flags & 0x40 == 0 || rec0.get(start..start + 4) != Some(&b"EXTH"[..]) {
        return Ok(None);
    }
    let count = be32(&rec0, start + 8).unwrap_or(0) as usize;
    let mut cover_at: Option<usize> = None;
    let mut thumb_at: Option<usize> = None;
    let mut at = start + 12;
    for _ in 0..count.min(512) {
        let kind = be32(&rec0, at).unwrap_or(0);
        let len = be32(&rec0, at + 4).unwrap_or(0) as usize;
        if len < 8 || at + len > rec0.len() {
            break;
        }
        /* 201/202 的值是 4 字节整数，不是字符串 */
        if len >= 12 {
            let value = be32(&rec0, at + 8).unwrap_or(0) as usize;
            if kind == 201 && cover_at.is_none() {
                cover_at = Some(value);
            } else if kind == 202 && thumb_at.is_none() {
                thumb_at = Some(value);
            }
        }
        at += len;
    }
    let explicit = cover_at.or(thumb_at).filter(|n| *n > 0);
    let first_image = be32(&rec0, 0x6C).unwrap_or(0) as usize;
    if first_image == 0 {
        return Ok(None);
    }
    let total = pdb.starts.len();
    let start = match explicit {
        Some(offset) => first_image + offset - 1,
        /* 不少 mobi 的 EXTH 里没有封面指针（实测这本只有作者和出版方），
        但封面确实排在首张图片记录上。这种情况往后多看几张，
        挑第一张「竖版、且不是几十像素小图标」的图。 */
        None => first_image,
    };
    let limit = if explicit.is_some() {
        (start + 1).min(total)
    } else {
        (start + 6).min(total)
    };
    for index in start..limit {
        let Ok(data) = pdb.record(index) else {
            continue;
        };
        let Some(mime) = sniff_image(&data) else {
            continue;
        };
        if explicit.is_none() {
            /* 没有指针时只认「竖版」的图，横版多半是插图。
            宽度门槛放到 120：mobi 的封面常常只有 150×220 这种小图 */
            let plausible = image::load_from_memory(&data)
                .map(|img| img.height() > img.width() && img.width() >= 120)
                .unwrap_or(false);
            if !plausible {
                continue;
            }
        }
        return Ok(Some(Cover {
            mime: mime.to_string(),
            bytes: data,
        }));
    }
    Ok(None)
}

fn sniff_image(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if data.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
        Some("image/png")
    } else if data.starts_with(b"GIF8") {
        Some("image/gif")
    } else if data.starts_with(b"BM") {
        Some("image/bmp")
    } else {
        None
    }
}

fn epub_cover(path: &Path) -> Result<Option<Cover>, String> {
    let mut zip = Zip::open(path)?;
    let container = decode_any(&zip.read("META-INF/container.xml")?);
    let opf_path = {
        let mut reader = quick_xml::Reader::from_str(&container);
        let mut found = None;
        loop {
            match reader.read_event() {
                Ok(quick_xml::events::Event::Start(tag))
                | Ok(quick_xml::events::Event::Empty(tag)) => {
                    if tag.local_name().as_ref() == "rootfile" {
                        found = xml_attr(&tag, "full-path");
                        if found.is_some() {
                            break;
                        }
                    }
                }
                Ok(quick_xml::events::Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        found.ok_or_else(|| "这本书里找不到正文索引".to_string())?
    };
    let opf = decode_any(&zip.read(&opf_path)?);
    let opf_dir = parent_dir(&opf_path);

    /* id -> (href, media-type, properties)；properties 只看有没有 cover-image */
    let mut items: HashMap<String, (String, String, bool)> = HashMap::new();
    let mut cover_id = String::new();
    {
        let mut reader = quick_xml::Reader::from_str(&opf);
        loop {
            match reader.read_event() {
                Ok(quick_xml::events::Event::Start(tag))
                | Ok(quick_xml::events::Event::Empty(tag)) => match tag.local_name().as_ref() {
                    "item" => {
                        if let (Some(id), Some(href)) =
                            (xml_attr(&tag, "id"), xml_attr(&tag, "href"))
                        {
                            let media = xml_attr(&tag, "media-type").unwrap_or_default();
                            let props = xml_attr(&tag, "properties").unwrap_or_default();
                            items.insert(id, (href, media, props.contains("cover-image")));
                        }
                    }
                    "meta" => {
                        if xml_attr(&tag, "name").as_deref() == Some("cover") {
                            if let Some(content) = xml_attr(&tag, "content") {
                                cover_id = content;
                            }
                        }
                    }
                    _ => {}
                },
                Ok(quick_xml::events::Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    let is_image = |media: &str, href: &str| {
        media.starts_with("image/")
            || matches!(
                href.rsplit('.')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .as_str(),
                "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "svg"
            )
    };

    let mut chosen: Option<(String, String)> = None;
    if let Some((href, media, true)) = items.values().find(|(_, _, flag)| *flag) {
        chosen = Some((href.clone(), media.clone()));
    }
    if chosen.is_none() {
        if let Some((href, media, _)) = items.get(&cover_id) {
            if is_image(media, href) {
                chosen = Some((href.clone(), media.clone()));
            }
        }
    }
    if chosen.is_none() {
        if let Some((href, media, _)) = items.values().find(|(href, media, _)| {
            href.to_ascii_lowercase().contains("cover") && is_image(media, href)
        }) {
            chosen = Some((href.clone(), media.clone()));
        }
    }

    let Some((href, media)) = chosen else {
        return Ok(None);
    };
    let bytes = zip.read(&join_path(&opf_dir, &href))?;
    /* 超过 8MB 的"封面"基本都是整页扫描件，塞进画布目录不划算，退回文字封面 */
    if bytes.is_empty() || bytes.len() > 8 * 1024 * 1024 {
        return Ok(None);
    }
    Ok(Some(Cover {
        mime: if media.is_empty() {
            "image/jpeg".to_string()
        } else {
            media
        },
        bytes,
    }))
}

const AZW3_HINT: &str = "这本书的正文压缩方式读不了，换成 epub 版本最稳";

fn ext_of(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

fn be16(data: &[u8], at: usize) -> Option<u16> {
    data.get(at..at + 2)
        .and_then(|s| s.try_into().ok())
        .map(u16::from_be_bytes)
}

fn be32(data: &[u8], at: usize) -> Option<u32> {
    data.get(at..at + 4)
        .and_then(|s| s.try_into().ok())
        .map(u32::from_be_bytes)
}

fn le16(data: &[u8], at: usize) -> Option<u16> {
    data.get(at..at + 2)
        .and_then(|s| s.try_into().ok())
        .map(u16::from_le_bytes)
}

fn le32(data: &[u8], at: usize) -> Option<u32> {
    data.get(at..at + 4)
        .and_then(|s| s.try_into().ok())
        .map(u32::from_le_bytes)
}

/* ---------- zip（epub 的容器） ---------- */

#[derive(Clone)]
struct ZipEntry {
    method: u16,
    csize: u64,
    offset: u64,
}

struct Zip {
    file: File,
    entries: HashMap<String, ZipEntry>,
}

impl Zip {
    fn open(path: &Path) -> Result<Zip, String> {
        let mut file = File::open(path).map_err(|e| format!("打不开这本书：{e}"))?;
        let len = file
            .metadata()
            .map_err(|e| format!("读不到文件信息：{e}"))?
            .len();
        if len < 22 {
            return Err("这本书不是一个完整的 epub".to_string());
        }
        /* 目录区在文件尾，签名也许被注释挤开，所以从后往前找 */
        let tail_len = len.min(66_000);
        let mut tail = vec![0u8; tail_len as usize];
        file.seek(SeekFrom::Start(len - tail_len))
            .map_err(|e| e.to_string())?;
        file.read_exact(&mut tail)
            .map_err(|e| format!("读不了文件尾：{e}"))?;
        let mut eocd = None;
        for i in (0..tail.len().saturating_sub(3)).rev() {
            if tail[i..i + 4] == [0x50, 0x4b, 0x05, 0x06] {
                eocd = Some(i);
                break;
            }
        }
        let eocd = eocd.ok_or_else(|| "这本书的目录结构读不出来".to_string())?;
        let count = le16(&tail, eocd + 10).unwrap_or(0) as usize;
        let cd_size = le32(&tail, eocd + 12).unwrap_or(0) as u64;
        let cd_off = le32(&tail, eocd + 16).unwrap_or(0) as u64;
        /* EOCD 里这两个字段顶满就是 zip64，得另读一份目录；书架上的书少见，直接说清楚 */
        if count == 0xffff || cd_off == u32::MAX as u64 || cd_size == u32::MAX as u64 {
            return Err("这本电子书用了 ZIP64 打包，暂时打不开".to_string());
        }
        let want = cd_size.min(16 * 1024 * 1024);
        let mut cd = vec![0u8; want as usize];
        file.seek(SeekFrom::Start(cd_off))
            .map_err(|e| e.to_string())?;
        file.read_exact(&mut cd)
            .map_err(|e| format!("读不了文件目录：{e}"))?;

        let mut entries = HashMap::new();
        let mut pos = 0usize;
        for _ in 0..count {
            if cd.get(pos..pos + 4) != Some(&[0x50, 0x4b, 0x01, 0x02]) {
                break;
            }
            let method = le16(&cd, pos + 10).unwrap_or(0);
            let csize = le32(&cd, pos + 20).unwrap_or(0) as u64;
            let name_len = le16(&cd, pos + 28).unwrap_or(0) as usize;
            let extra_len = le16(&cd, pos + 30).unwrap_or(0) as usize;
            let comment_len = le16(&cd, pos + 32).unwrap_or(0) as usize;
            let offset = le32(&cd, pos + 42).unwrap_or(0) as u64;
            let Some(name) = cd.get(pos + 46..pos + 46 + name_len) else {
                break;
            };
            let name = String::from_utf8_lossy(name).replace('\\', "/");
            entries.insert(
                name,
                ZipEntry {
                    method,
                    csize,
                    offset,
                },
            );
            pos += 46 + name_len + extra_len + comment_len;
        }
        if entries.is_empty() {
            return Err("这本书里没有可读的条目".to_string());
        }
        Ok(Zip { file, entries })
    }

    fn read(&mut self, name: &str) -> Result<Vec<u8>, String> {
        let entry = self
            .entries
            .get(name)
            .or_else(|| {
                /* 有的书目录里大小写和引用对不上，兜一次不区分大小写的查找 */
                let lower = name.to_ascii_lowercase();
                self.entries
                    .iter()
                    .find(|(key, _)| key.to_ascii_lowercase() == lower)
                    .map(|(_, value)| value)
            })
            .cloned()
            .ok_or_else(|| format!("这本书里缺 {name}"))?;
        if entry.csize > MAX_ENTRY_BYTES {
            return Err("这本电子书里有超大条目，先不支持".to_string());
        }
        self.file
            .seek(SeekFrom::Start(entry.offset))
            .map_err(|e| e.to_string())?;
        let mut head = [0u8; 30];
        self.file
            .read_exact(&mut head)
            .map_err(|_| "这本书的文件结构坏了".to_string())?;
        if head[0..4] != [0x50, 0x4b, 0x03, 0x04] {
            return Err("这本书的文件结构坏了".to_string());
        }
        let name_len = le16(&head, 26).unwrap_or(0) as u64;
        let extra_len = le16(&head, 28).unwrap_or(0) as u64;
        self.file
            .seek(SeekFrom::Start(entry.offset + 30 + name_len + extra_len))
            .map_err(|e| e.to_string())?;
        let mut raw = vec![0u8; entry.csize as usize];
        self.file
            .read_exact(&mut raw)
            .map_err(|_| "这本书的文件结构坏了".to_string())?;
        match entry.method {
            0 => Ok(raw),
            8 => {
                let mut out = Vec::new();
                flate2::read::DeflateDecoder::new(&raw[..])
                    .read_to_end(&mut out)
                    .map_err(|e| format!("解压失败：{e}"))?;
                Ok(out)
            }
            other => Err(format!("这个压缩方式（{other}）读不了")),
        }
    }
}

/* ---------- 公共的 HTML 清洗 ---------- */

/* 章节里的图从哪来：epub 按路径问 zip 要，mobi 按 recindex 问 PDB 要 */
trait Res {
    fn image(
        &mut self,
        attrs: &[(String, String)],
        base: &str,
        budget: &mut usize,
    ) -> Option<String>;
    fn css(&mut self, href: &str, base: &str, budget: &mut usize) -> Option<String>;
}

const KEEP_TAGS: &[&str] = &[
    "p",
    "div",
    "span",
    "br",
    "hr",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "b",
    "strong",
    "i",
    "em",
    "u",
    "small",
    "sup",
    "sub",
    "blockquote",
    "ul",
    "ol",
    "li",
    "table",
    "thead",
    "tbody",
    "tr",
    "td",
    "th",
    "img",
    "a",
    "section",
    "article",
    "pre",
    "code",
];

const KEEP_ATTRS: &[&str] = &["class", "style", "id", "colspan", "rowspan", "start"];

fn attr<'a>(attrs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    attrs
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

fn escape_attr(value: &str) -> String {
    value.replace('&', "&amp;").replace('"', "&quot;")
}

fn parse_tag(
    src: &str,
    start: usize,
) -> Option<(usize, String, Vec<(String, String)>, bool, bool)> {
    let bytes = src.as_bytes();
    let mut i = start + 1;
    let closing = bytes.get(i) == Some(&b'/');
    if closing {
        i += 1;
    }
    let name_start = i;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/'
    {
        i += 1;
    }
    let name = src[name_start..i].to_ascii_lowercase();
    let mut attrs = Vec::new();
    let mut self_closing = false;
    loop {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            return None;
        }
        if bytes[i] == b'>' {
            i += 1;
            break;
        }
        if bytes[i] == b'/' {
            self_closing = true;
            i += 1;
            continue;
        }
        let key_start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'>'
            && bytes[i] != b'/'
        {
            i += 1;
        }
        let key = src[key_start..i].to_ascii_lowercase();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut value = String::new();
        if bytes.get(i) == Some(&b'=') {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if let Some(quote) = bytes.get(i).copied().filter(|c| *c == b'"' || *c == b'\'') {
                i += 1;
                let value_start = i;
                while i < bytes.len() && bytes[i] != quote {
                    i += 1;
                }
                value = src[value_start..i].to_string();
                i += 1;
            } else {
                let value_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                value = src[value_start..i].to_string();
            }
        }
        if !key.is_empty() {
            attrs.push((key, value));
        }
    }
    Some((i, name, attrs, closing, self_closing))
}

/* CSS 里的 url(...) 换成 data URL；换不出来的（外链）整条声明留着也没用，原样丢掉引用 */
fn rewrite_css_urls(css: &str, res: &mut dyn Res, base: &str, budget: &mut usize) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(pos) = rest.to_ascii_lowercase().find("url(") {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 4..];
        let Some(end) = after.find(')') else {
            out.push_str(&rest[pos..]);
            return out;
        };
        let raw = after[..end].trim().trim_matches(|c| c == '"' || c == '\'');
        let replaced = res.css(raw, base, budget);
        match replaced {
            Some(data_url) => {
                out.push_str("url(\"");
                out.push_str(&data_url);
                out.push_str("\")");
            }
            None => out.push_str("none"),
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

/* 清洗一章：白名单标签、丢脚本、图片内联、外链一律不引。
base 是这一章在书里的位置，用来把相对路径拼成 zip 里的绝对条目名。 */
fn clean_html(src: &str, res: &mut dyn Res, base: &str, budget: &mut usize) -> String {
    let mut out = String::with_capacity(src.len());
    let mut i = 0usize;
    let bytes = src.as_bytes();
    while i < bytes.len() {
        if bytes[i] != b'<' {
            let start = i;
            while i < bytes.len() && bytes[i] != b'<' {
                i += 1;
            }
            for ch in src[start..i].chars() {
                /* 控制字符（含 NUL）在 HTML 里没有意义，只会把排版搞乱 */
                if ch == '\n' || ch == '\r' || ch == '\t' || ch >= ' ' {
                    out.push(ch);
                }
            }
            continue;
        }
        if src[i..].starts_with("<!--") {
            match src[i + 4..].find("-->") {
                Some(end) => i += 4 + end + 3,
                None => break,
            }
            continue;
        }
        if src[i..].starts_with("<!") || src[i..].starts_with("<?") {
            match src[i..].find('>') {
                Some(end) => i += end + 1,
                None => break,
            }
            continue;
        }
        let Some((next, name, attrs, closing, self_closing)) = parse_tag(src, i) else {
            out.push('<');
            i += 1;
            continue;
        };
        i = next;
        /* 脚本和样式整段丢掉：epub 的 CSS 另行内联，mobi 里的 style 也没内容 */
        if name == "script" || name == "style" || name == "title" {
            if !closing && !self_closing {
                let needle = format!("</{name}");
                if let Some(end) = src[i..].to_ascii_lowercase().find(&needle) {
                    let after = &src[i + end..];
                    i += end + after.find('>').map(|p| p + 1).unwrap_or(after.len());
                }
            }
            continue;
        }
        if name == "link" {
            let rel = attr(&attrs, "rel").unwrap_or("");
            if rel.eq_ignore_ascii_case("stylesheet") {
                if let Some(href) = attr(&attrs, "href") {
                    if let Some(css) = res.css(href, base, budget) {
                        out.push_str("<style>");
                        out.push_str(&css);
                        out.push_str("</style>");
                    }
                }
            }
            continue;
        }
        if name == "img" {
            if closing {
                continue;
            }
            if let Some(src_url) = res.image(&attrs, base, budget) {
                out.push_str("<img src=\"");
                out.push_str(&escape_attr(&src_url));
                out.push_str("\" alt=\"\">");
            }
            continue;
        }
        if !KEEP_TAGS.contains(&name.as_str()) {
            continue;
        }
        if closing {
            out.push_str("</");
            out.push_str(&name);
            out.push('>');
            continue;
        }
        out.push('<');
        out.push_str(&name);
        for (key, value) in &attrs {
            if !KEEP_ATTRS.contains(&key.as_str()) {
                if key == "href" && name == "a" && value.starts_with('#') {
                    out.push_str(" href=\"");
                    out.push_str(&escape_attr(value));
                    out.push('"');
                }
                continue;
            }
            if value.starts_with("javascript:") {
                continue;
            }
            out.push(' ');
            out.push_str(key);
            out.push_str("=\"");
            out.push_str(&escape_attr(value));
            out.push('"');
        }
        out.push('>');
    }
    out
}

const ENTITIES: &[(&str, &str)] = &[
    ("&nbsp;", " "),
    ("&amp;", "&"),
    ("&lt;", "<"),
    ("&gt;", ">"),
    ("&quot;", "\""),
    ("&#39;", "'"),
    ("&apos;", "'"),
    ("&mdash;", "—"),
    ("&ndash;", "–"),
    ("&hellip;", "…"),
    ("&ldquo;", "“"),
    ("&rdquo;", "”"),
    ("&middot;", "·"),
];

fn plain_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 4);
    let mut i = 0usize;
    let bytes = html.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'<' {
            match html[i..].find('>') {
                Some(end) => i += end + 1,
                None => break,
            }
            continue;
        }
        let start = i;
        while i < bytes.len() && bytes[i] != b'<' {
            i += 1;
        }
        out.push_str(&html[start..i]);
    }
    for (from, to) in ENTITIES {
        if out.contains(from) {
            out = out.replace(from, to);
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn first_heading(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    for tag in ["h1", "h2", "h3"] {
        let open = format!("<{tag}");
        let close = format!("</{tag}>");
        let Some(start) = lower.find(&open) else {
            continue;
        };
        let Some(text_start) = lower[start..].find('>') else {
            continue;
        };
        let from = start + text_start + 1;
        if let Some(end) = lower[from..].find(&close) {
            let text = plain_text(&html[from..from + end]);
            if !text.is_empty() && text.chars().count() <= 60 {
                return Some(text);
            }
        }
    }
    None
}

/* 书页里注入的那段脚本：单开一个常量，不塞进 format! 里。
format! 会把 JS 的每个花括号都当占位符，写起来全是 {{ }}，改一处错一处。 */
const READER_SHIM: &str = r#"<script>(function(){
var TOP=parent;
var report=function(){TOP.postMessage({type:"workbench:ebook",kind:"height",
h:document.documentElement.scrollHeight},"*")};
var setVar=function(k,v){if(v)document.documentElement.style.setProperty(k,v)};
/* 正文摊平成一条字符串：划词、批注定位都按「第几个字」算，
   这样换字号、换字体、改窗口宽度以后位置还能找回来。 */
/* 每次现算：帧里的正文可能还在长（图片、脚注陆续插进来），
   缓存一份过期的切片会让字偏移和屏幕上看到的对不上。 */
var flatten=function(){
var w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),n,o=0,s="",list=[],skip;
while((n=w.nextNode())){var t=n.nodeValue||"";if(!t)continue;
/* 书自带的 <style>/<script> 里的文字不是正文，别混进字偏移 */
skip=n.parentElement&&/^(STYLE|SCRIPT|NOSCRIPT|TITLE)$/.test(n.parentElement.tagName);if(skip)continue;
list.push({node:n,start:o,len:t.length});o+=t.length;s+=t}
return {text:s,list:list}};
var idx=function(){return flatten()};
var rangeOf=function(a,b,preIdx){var i=preIdx||idx(),r=document.createRange(),set=false,k,seg,end;
for(k=0;k<i.list.length;k++){seg=i.list[k];end=seg.start+seg.len;
if(!set&&a<=end){r.setStart(seg.node,Math.max(0,a-seg.start));set=true}
if(b<=end){r.setEnd(seg.node,Math.max(0,b-seg.start));break}}
return set?r:null};
var caretAt=function(x,y){var r=document.caretRangeFromPoint(x,y);if(!r)return -1;
var i=idx(),k;for(k=0;k<i.list.length;k++)if(i.list[k].node===r.startContainer)
return i.list[k].start+r.startOffset;return -1};
var hl=(function(){if(!(window.CSS&&CSS.highlights))return null;return CSS.highlights})();
/* 已挂上的 highlight 名字，体检时回给父层：有名字说明 CSS.highlights 真的在干活 */
var sel_names=function(){var out=[],k;if(!hl)return out;
try{for(k of hl.keys())out.push(String(k))}catch(e){}
return out};
var paintPending=function(a,b){
if(!hl)return;
if(a==null||a===b){hl.delete("reader-pending");return}
var r=rangeOf(Math.min(a,b),Math.max(a,b));if(!r)return;
hl.set("reader-pending",new Highlight(r))};
var notes=[],painted=[];
/* 去掉空白再匹配：换章重新拼正文时，块与块、折行处的空格留不留只是排版差异，
   引文和正文常差这一点（`乌苏娜。\n伊古阿兰` vs `乌苏娜。伊古阿兰`），
   按原样 indexOf 会找不到，批注就被列表误标成「原文已变」。
   返回 {text,map}，map[j] 是折叠后第 j 个字在正文里的下标。 */
var foldKey=function(s){var out="",map=[],k,ch;
 for(k=0;k<s.length;k++){ch=s[k];
  if(ch===" "||ch==="\t"||ch==="\n"||ch==="\r"||ch==="\f"||ch==="\v"||ch==="\u00a0"||ch==="\u3000")continue;
  map.push(k);out+=ch}
 return {text:out,map:map}};
var foldPos=function(map,at){var lo=0,hi=map.length,mid;
 while(lo<hi){mid=(lo+hi)>>1;if(map[mid]<at)lo=mid+1;else hi=mid}
 return lo};
var tailSame=function(a,b){var n=0;while(n<a.length&&n<b.length&&a[a.length-1-n]===b[b.length-1-n])n++;return n};
var headSame=function(a,b){var n=0;while(n<a.length&&n<b.length&&a[n]===b[n])n++;return n};
/* pos 是原文下标，匹配串去了空白：先把 pos 折过去，再把所有同文位置按
   前后文 + 偏移打分。只找第一处会把重复的句子贴到错误的那一段上。 */
var findQuote=function(text,quote,anchor,preFolded){
 var f=preFolded||foldKey(text),needle=foldKey(quote).text,at,k,endJ,endOrig,before,after,s,best=-1,bestS,from,hits=[],pre,suf;
 if(!needle)return null;
 at=f.text.indexOf(needle);
 while(at>=0&&hits.length<200){hits.push(at);at=f.text.indexOf(needle,at+1)}
 if(!hits.length)return null;
 anchor=anchor||{};from=foldPos(f.map,Math.max(0,Number(anchor.pos)||0));
 pre=typeof anchor.prefix==="string"?anchor.prefix:"";
 suf=typeof anchor.suffix==="string"?anchor.suffix:"";
 for(k=0;k<hits.length;k++){at=hits[k];
  before=text.slice(Math.max(0,f.map[at]-30),f.map[at]);
  endJ=at+needle.length;endOrig=endJ<f.map.length?f.map[endJ]:text.length;
  after=text.slice(endOrig,endOrig+30);s=0;
  if(pre)s+=tailSame(before,pre)*2;
  if(suf)s+=headSame(after,suf)*2;
  s-=Math.min(2000,Math.abs(from-at))/200;
  if(best<0||s>bestS){bestS=s;best=at}}
 k=best+needle.length-1;endOrig=k<f.map.length-1?f.map[k+1]:text.length;
 return {start:f.map[best],end:endOrig}};
var paintNotes=function(list){var c,k,buckets={},r,i,n,q,hit,folded,colors=["red","orange","yellow","green","cyan","blue","purple","magenta","brown","gray","pink"];
notes=list||[];painted=[];
if(hl)for(k=0;k<colors.length;k++)hl.delete("note-"+colors[k]);
i=idx();folded=foldKey(i.text);/* 正文只折一次：批注多时别每条都重折整章 */
for(k=0;k<notes.length;k++){n=notes[k];q=(n.anchor&&n.anchor.quote)||n.quote||"";if(!q)continue;
hit=findQuote(i.text,q,n.anchor||null,folded);
if(!hit)continue;
c=n.color||"yellow";if(c==="pink")c="red";/* 旧色键并进红色，和正文那边一致 */
painted.push({id:n.id,start:hit.start,end:hit.end,color:c});
r=rangeOf(hit.start,hit.end,i);if(!r)continue;
if(!buckets[c])buckets[c]=new Highlight();buckets[c].add(r)}
if(hl)for(k in buckets)hl.set("note-"+k,buckets[k]);
/* 报回哪些真画上了：父层靠这个标列表里的「原文已变」，不回就等于全部失联 */
TOP.postMessage({type:"workbench:ebook-notes-painted",ids:painted.map(function(p){return p.id})},"*")};
var jumpTo=function(d){var i,k,p,r,el,y;
for(k=0;k<painted.length;k++)if(painted[k].id===d.id){p=painted[k];break}
/* 没找到也得回执：父层要区分「没画上」和「帧根本没收到」，
   不回执会一直挂着等，看起来跟卡死一样 */
if(!p){TOP.postMessage({type:"workbench:ebook-note-at",id:d.id,y:null},"*");return}
r=rangeOf(p.start,p.end);if(!r)return;
el=r.startContainer.parentElement;
/* 位置一律按 range 自己算，不交给 scrollIntoView：本帧是不进鼠标路径的跨进程帧，
   scrollIntoView 会顺手把外层滚动祖先（阅读模式的 .canvas-ebook-scroll）也一起滚，
   两处各滚一份，正文就冲到批注上面去了。
   先把本帧滚到「批注在视口里居中偏上」，再把这段在帧里的纵向位置报给外层去摆。 */
y=Math.max(0,r.getBoundingClientRect().top+scrollY-Math.round(innerHeight*0.35));
scrollTo(0,y);
if(hl){hl.set("note-flash",new Highlight(r));
setTimeout(function(){hl.delete("note-flash")},900)}
TOP.postMessage({type:"workbench:ebook-note-at",id:d.id,y:y},"*")};
addEventListener("message",function(e){var d=e.data;if(!d)return;
if(d.type==="workbench:ebook-scroll")scrollTo(0,Number(d.y)||0);
else if(d.type==="workbench:ebook-font"){document.body.style.fontSize=(Number(d.px)||17)+"px";report()}
else if(d.type==="workbench:ebook-font-family"){setVar("--reader-font-family",d.family);report()}
else if(d.type==="workbench:ebook-theme"){
setVar("--reader-bg",d.bg);setVar("--reader-fg",d.fg);
setVar("--reader-quote",d.quote);setVar("--reader-link",d.link);setVar("--reader-line",d.line);
report()}
else if(d.type==="workbench:ebook-notes"){paintNotes(d.notes)}
/* 换章不重建整份文档：只换 <body> 内容，<head> 里的字体 CSS 留着不重复解析。
   旧高亮指向的正文节点会被 innerHTML 一起丢掉，先撤掉，等父层重发批注再画。 */
else if(d.type==="workbench:ebook-body"){
var nc=["red","orange","yellow","green","cyan","blue","purple","magenta","brown","gray","pink"],nk;
if(hl){for(nk=0;nk<nc.length;nk++)hl.delete("note-"+nc[nk]);hl.delete("reader-pending")}
notes=[];painted=[];
document.body.innerHTML=d.html||"";
if(d.title)document.title=d.title;
TOP.postMessage({type:"workbench:ebook",kind:"body-ready"},"*");
report()}
else if(d.type==="workbench:ebook-caret"){
TOP.postMessage({type:"workbench:ebook-caret-reply",id:d.id,off:caretAt(Number(d.x),Number(d.y))},"*")}
else if(d.type==="workbench:ebook-sel"){var a=Math.min(d.a,d.b),b=Math.max(d.a,d.b),i=idx();
paintPending(a,b);
TOP.postMessage({type:"workbench:ebook-sel-reply",id:d.id,quote:i.text.slice(a,b),
prefix:i.text.slice(Math.max(0,a-30),a),suffix:i.text.slice(b,b+30),pos:a},"*")}
else if(d.type==="workbench:ebook-sel-clear"){paintPending(null,null);
try{var gs=getSelection&&getSelection();if(gs)gs.removeAllRanges()}catch(e){}
if(d.id)TOP.postMessage({type:"workbench:ebook-sel-cleared",id:d.id},"*")}
else if(d.type==="workbench:ebook-note-hit"){var off=Number(d.off),hit="",k2,hr=null,hp,hb;
for(k2=0;k2<painted.length;k2++)if(off>=painted[k2].start&&off<painted[k2].end){hit=painted[k2].id;break}
 if(hit){for(k2=0;k2<painted.length;k2++)if(painted[k2].id===hit){hp=painted[k2];break}
  if(hp){hb=rangeOf(hp.start,hp.end);if(hb){hb=hb.getBoundingClientRect();
   hr={x:hb.left,y:hb.top,w:hb.width,h:hb.height}}}}
 TOP.postMessage({type:"workbench:ebook-note-hit-reply",id:d.id,noteId:hit,rect:hr},"*")}
else if(d.type==="workbench:ebook-note-rect"){var rp=null,rb,k3,rr;
 for(k3=0;k3<painted.length;k3++)if(painted[k3].id===d.id){rp=painted[k3];break}
 if(rp){rr=rangeOf(rp.start,rp.end);if(rr){rb=rr.getBoundingClientRect();
  rp={x:rb.left,y:rb.top,w:rb.width,h:rb.height}}else rp=null}
 TOP.postMessage({type:"workbench:ebook-note-rect-reply",id:d.id,rect:rp},"*")}
else if(d.type==="workbench:ebook-notes-jump"){jumpTo(d)}
/* 帧自己的体检：正文多长、批注列表几条、各自画没画上。父层拿不到帧里的 DOM，
   问「为什么没高亮」时只能靠这个回声，别再让它靠猜 */
else if(d.type==="workbench:ebook-probe"){
var pd=[],pk,pi=idx(),pq,ph;
for(pk=0;pk<notes.length;pk++){pq=(notes[pk].anchor&&notes[pk].anchor.quote)||notes[pk].quote||"";
ph=pq?findQuote(pi.text,pq,notes[pk].anchor||null):null;
pd.push({id:notes[pk].id,quote:String(pq).slice(0,24),found:!!ph,start:ph?ph.start:-1})}
TOP.postMessage({type:"workbench:ebook-probe-reply",id:d.id,
textLen:pi.text.length,listLen:(document.body.innerHTML||"").length,
selOk:!!(window.CSS&&CSS.highlights),
hl:sel_names(),notes:pd},"*")}});
var ro=new ResizeObserver(report);ro.observe(document.documentElement);ro.observe(document.body);
addEventListener("load",report);report()})();</script>"#;

fn reader_wrap(title: &str, body: &str) -> String {
    /* 阅读区默认按「纸」来排：应用本身是深色的，正文跟着深色反而难读，
    所以默认浅底深字；阅读模式切主题时，外层发 workbench:ebook-theme 把这几档
    颜色改掉（见下面的 shim），不改这里的默认值。 */
    format!(
        "<!DOCTYPE html><html lang=\"zh\"><head><meta charset=\"utf-8\">\
<title>{}</title>\
<style>\
html{{background:var(--reader-bg,#fbfaf6);scrollbar-width:none;}}\
html::-webkit-scrollbar{{display:none;}}\
body{{margin:0 auto !important;padding:30px 34px 44px;max-width:44em !important;color:var(--reader-fg,#1f2023);\
font-family:var(--reader-font-family,\"Noto Serif SC\",\"Source Han Serif SC\",\"Songti SC\",Georgia,serif);\
font-size:17px;line-height:1.85;word-wrap:break-word;overflow-wrap:break-word;}}\
/* 书自带的 CSS 会给 .text/.bodycontent 之流写 font-family（常见是空串），
   类选择器压过 body，导致切字体时正文不跟着变。这里对正文全体强制用同一个变量，
   !important 压过书里的类规则；只跳过代码块，保留它们的等宽字体。 */\
body,body *:not(code):not(pre):not(kbd):not(samp){{\
font-family:var(--reader-font-family,\"Noto Serif SC\",\"Source Han Serif SC\",\"Songti SC\",Georgia,serif)!important;}}\
img{{max-width:100%;height:auto;}}\
h1,h2,h3,h4{{line-height:1.4;margin:1.2em 0 .6em;}}\
h1{{font-size:1.5em;}}h2{{font-size:1.3em;}}h3{{font-size:1.15em;}}\
p{{margin:0 0 .85em;text-align:justify;}}\
blockquote{{margin:.9em 0;padding:.2em .9em;border-left:3px solid var(--reader-line,#d8d2c4);color:var(--reader-quote,#4a4a4a);}}\
table{{border-collapse:collapse;max-width:100%;}}td,th{{border:1px solid var(--reader-line,#ddd);padding:.3em .5em;}}\
a{{color:var(--reader-link,#8a5a1f);text-decoration:none;}}\
/* 划词/批注的高亮：用 CSS Custom Highlight 画，不动正文 DOM，
   书页里的标签结构、行内样式一概不碰 */\
::highlight(reader-pending){{background:color-mix(in srgb,var(--reader-link,#8a5a1f) 34%,transparent);}}\
::highlight(note-red),::highlight(note-pink){{background:rgba(255,95,87,.42);}}\
::highlight(note-orange){{background:rgba(255,159,67,.42);}}\
::highlight(note-yellow){{background:rgba(255,208,92,.55);}}\
::highlight(note-green){{background:rgba(126,217,87,.4);}}\
::highlight(note-cyan){{background:rgba(77,216,232,.42);}}\
::highlight(note-blue){{background:rgba(122,162,255,.45);}}\
::highlight(note-purple){{background:rgba(177,140,255,.42);}}\
::highlight(note-magenta){{background:rgba(255,121,198,.42);}}\
::highlight(note-brown){{background:rgba(201,154,110,.42);}}\
::highlight(note-gray){{background:rgba(160,166,176,.42);}}\
::highlight(note-flash){{background:rgba(250,204,21,.75);}}\
</style></head><body>{body}</body>{shim}</html>",
        escape_attr(title),
        body = body,
        /* 书页只负责排版，不进鼠标路径：悬停光标、按下拖动、滚轮、右键、滚动条全在外层那份
           文档里做（跨进程帧一压上去就把整条手势吃掉，2026-10-26/27 两轮实测踩过）。
           所以这里跟外层只交换几个值：
           - 报正文排到多高：外层拿它撑出一段可滚的内容，滚动条、滚轮都归外层；
           - 收外层给的偏移：scrollTo 把自己滚过去。帧自己的滚动条用 scrollbar-width:none
             藏掉（实测 overflow:hidden 连程序滚动一起废，scrollTo 当场无效）；
           - 收字号、收主题色：阅读模式的字号和主题要落到书页里。
           代价是书页里拿不到原生选区，2026-10-26 用户定的口径：这块地方归拖块。
           读书划词要靠外层问、帧里答：外层把鼠标坐标发进来（workbench:ebook-caret），
           帧用 caretRangeFromPoint 换成「第几个字」，再用自定义高亮画选区
           （workbench:ebook-sel / -sel-clear），批注也按同一套字偏移存。
           正文已过 clean_html 白名单，书自带的 script 和 on* 属性进不来，这里跑着的只有这一段。 */
        shim = READER_SHIM,
    )
}

/* ---------- epub ---------- */

struct EpubRes<'a> {
    zip: &'a mut Zip,
}

/* mobi 家族的图片记录前面常带一段偏移数据，从图片签名处切出来才解得出格式 */
fn image_bytes_to_url(bytes: &[u8], budget: &mut usize) -> Option<String> {
    if bytes.len() > *budget {
        return None;
    }
    for sig in [&[0xffu8, 0xd8][..], b"\x89PNG\r\n\x1a\n", b"GIF8"] {
        if let Some(pos) = bytes.windows(sig.len()).position(|w| w == sig) {
            let image = &bytes[pos..];
            let url = data_url(image)?;
            *budget = budget.saturating_sub(image.len());
            return Some(url);
        }
    }
    None
}

fn data_url(bytes: &[u8]) -> Option<String> {
    let mime = if bytes.starts_with(&[0xff, 0xd8]) {
        "image/jpeg"
    } else if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
        "image/png"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if bytes.starts_with(b"RIFF") {
        "image/webp"
    } else if bytes.starts_with(b"<svg") || bytes.windows(4).any(|w| w == b"<svg") {
        "image/svg+xml"
    } else {
        return None;
    };
    use base64::Engine;
    Some(format!(
        "data:{};base64,{}",
        mime,
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

impl Res for EpubRes<'_> {
    fn image(
        &mut self,
        attrs: &[(String, String)],
        base: &str,
        budget: &mut usize,
    ) -> Option<String> {
        let src = attr(attrs, "src").or_else(|| attr(attrs, "xlink:href"))?;
        if src.starts_with("data:") {
            return Some(src.to_string());
        }
        if src.starts_with("http:") || src.starts_with("https:") {
            return None;
        }
        let path = join_path(base, src);
        let bytes = self.zip.read(&path).ok()?;
        if bytes.len() > *budget {
            return None;
        }
        let url = data_url(&bytes)?;
        *budget = budget.saturating_sub(bytes.len());
        Some(url)
    }

    fn css(&mut self, href: &str, base: &str, budget: &mut usize) -> Option<String> {
        if href.starts_with("http:") || href.starts_with("https:") || href.starts_with("data:") {
            return None;
        }
        let path = join_path(base, href);
        let raw = self.zip.read(&path).ok()?;
        let css = decode_any(&raw);
        let css_base = parent_dir(&path);
        Some(rewrite_css_urls(&css, self, &css_base, budget))
    }
}

fn decode_any(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => {
            /* epub 规定 UTF-8；真遇到别的编码交给已有的 GB18030 兜底思路，这里用替换字符保底 */
            String::from_utf8_lossy(bytes).to_string()
        }
    }
}

fn parent_dir(path: &str) -> String {
    match path.rfind('/') {
        Some(pos) => path[..pos].to_string(),
        None => String::new(),
    }
}

/* 相对 href → zip 里的条目名；顺手把 %20 这类转义还原、把 ../ 折掉 */
fn join_path(base: &str, href: &str) -> String {
    let href = href.split('#').next().unwrap_or(href);
    let decoded = percent_decode(href);
    let raw = if decoded.starts_with('/') {
        decoded.trim_start_matches('/').to_string()
    } else if base.is_empty() {
        decoded
    } else {
        format!("{base}/{decoded}")
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in raw.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(value) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[derive(Clone)]
struct EpubDoc {
    path: String,
    title: String,
}

#[derive(Clone)]
struct EpubBody {
    docs: Vec<EpubDoc>,
    title: String,
    author: String,
}

fn xml_attr(tag: &quick_xml::events::BytesStart, want: &str) -> Option<String> {
    tag.attributes().flatten().find_map(|a| {
        if a.key.local_name().as_ref() == want {
            Some(a.value.to_string())
        } else {
            None
        }
    })
}

/* 0.42 把实体引用单独拆成 GeneralRef 事件，标题里的 &amp; 这类得自己接回去 */
fn ref_char(name: &str) -> Option<char> {
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some(' '),
        _ => {
            if let Some(num) = name.strip_prefix("#x").or_else(|| name.strip_prefix("#X")) {
                u32::from_str_radix(num, 16).ok().and_then(char::from_u32)
            } else if let Some(num) = name.strip_prefix('#') {
                num.parse::<u32>().ok().and_then(char::from_u32)
            } else {
                None
            }
        }
    }
}

fn event_text(event: &quick_xml::events::Event) -> String {
    match event {
        quick_xml::events::Event::Text(text) => text.as_ref().to_string(),
        quick_xml::events::Event::GeneralRef(reference) => ref_char(reference.as_ref())
            .map(String::from)
            .unwrap_or_default(),
        quick_xml::events::Event::CData(text) => text.as_ref().to_string(),
        _ => String::new(),
    }
}

/* 有 encryption.xml 不一定是 DRM：很多书只把字体做了混淆，正文照样能读。
只有当被加密的资源不是字体时才算真加密——掌阅、ADEPT 都是这种。 */
fn epub_drm(zip: &mut Zip) -> Option<String> {
    let raw = zip.read("META-INF/encryption.xml").ok()?;
    let xml = decode_any(&raw);
    let lower = xml.to_ascii_lowercase();
    let mut at = 0usize;
    while let Some(pos) = lower[at..].find("cipherreference") {
        let start = at + pos;
        let tag_end = match xml[start..].find('>') {
            Some(end) => start + end,
            None => break,
        };
        let tag = &xml[start..tag_end];
        if let Some(uri_at) = tag.find("URI=\"") {
            let rest = &tag[uri_at + 5..];
            if let Some(uri_end) = rest.find('"') {
                let uri = rest[..uri_end].to_ascii_lowercase();
                let font = [".ttf", ".otf", ".woff", ".woff2"]
                    .iter()
                    .any(|ext| uri.ends_with(ext));
                if !font {
                    return Some("这本书带 DRM（加密），打不开；请用没加密的版本".to_string());
                }
            }
        }
        at = tag_end;
    }
    None
}

fn epub_parse(path: &Path) -> Result<(Zip, EpubBody), String> {
    let mut zip = Zip::open(path)?;
    if let Some(err) = epub_drm(&mut zip) {
        return Err(err);
    }
    let container = zip.read("META-INF/container.xml")?;
    let container = decode_any(&container);
    let opf_path = {
        let mut reader = quick_xml::Reader::from_str(&container);
        let mut found = None;
        loop {
            match reader.read_event() {
                Ok(quick_xml::events::Event::Start(tag))
                | Ok(quick_xml::events::Event::Empty(tag)) => {
                    if tag.local_name().as_ref() == "rootfile" {
                        found = xml_attr(&tag, "full-path");
                        if found.is_some() {
                            break;
                        }
                    }
                }
                Ok(quick_xml::events::Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        found.ok_or_else(|| "这本书里找不到正文索引".to_string())?
    };
    let opf = zip.read(&opf_path)?;
    let opf = decode_any(&opf);
    let opf_dir = parent_dir(&opf_path);

    let mut items: HashMap<String, String> = HashMap::new();
    let mut spine: Vec<String> = Vec::new();
    let mut ncx_path: Option<String> = None;
    let mut title = String::new();
    let mut author = String::new();
    {
        let mut reader = quick_xml::Reader::from_str(&opf);
        let mut text_target = String::new();
        loop {
            match reader.read_event() {
                /* OPF 里 <item/>、<itemref/> 几乎总是自闭合，Start 和 Empty 都得接 */
                Ok(quick_xml::events::Event::Start(tag))
                | Ok(quick_xml::events::Event::Empty(tag)) => match tag.local_name().as_ref() {
                    "item" => {
                        if let (Some(id), Some(href)) =
                            (xml_attr(&tag, "id"), xml_attr(&tag, "href"))
                        {
                            let media = xml_attr(&tag, "media-type").unwrap_or_default();
                            if media.contains("ncx") {
                                ncx_path = Some(join_path(&opf_dir, &href));
                            }
                            items.insert(id, href);
                        }
                    }
                    "itemref" => {
                        if let Some(idref) = xml_attr(&tag, "idref") {
                            spine.push(idref);
                        }
                    }
                    "title" => text_target = "title".to_string(),
                    "creator" => text_target = "creator".to_string(),
                    _ => {}
                },
                Ok(
                    event @ (quick_xml::events::Event::Text(_)
                    | quick_xml::events::Event::GeneralRef(_)
                    | quick_xml::events::Event::CData(_)),
                ) => {
                    if !text_target.is_empty() {
                        let value = event_text(&event);
                        let slot = if text_target == "title" {
                            &mut title
                        } else {
                            &mut author
                        };
                        if slot.is_empty() {
                            *slot = value.trim().to_string();
                        }
                    }
                }
                Ok(quick_xml::events::Event::End(_)) => text_target.clear(),
                Ok(quick_xml::events::Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    /* ncx 里的目录名：按 href 对齐到 spine 的文档，章节名比正文里的 h1 更准 */
    let mut labels: HashMap<String, String> = HashMap::new();
    if let Some(ncx_path) = ncx_path {
        if let Ok(raw) = zip.read(&ncx_path) {
            let ncx = decode_any(&raw);
            let ncx_dir = parent_dir(&ncx_path);
            let mut reader = quick_xml::Reader::from_str(&ncx);
            let mut pending = String::new();
            loop {
                match reader.read_event() {
                    /* ncx 里 <content src="..."/> 也基本是自闭合 */
                    Ok(quick_xml::events::Event::Start(tag))
                    | Ok(quick_xml::events::Event::Empty(tag)) => {
                        if tag.local_name().as_ref() == "content" {
                            if let (Some(src), false) = (xml_attr(&tag, "src"), pending.is_empty())
                            {
                                labels.insert(join_path(&ncx_dir, &src), pending.clone());
                                pending.clear();
                            }
                        }
                    }
                    Ok(
                        event @ (quick_xml::events::Event::Text(_)
                        | quick_xml::events::Event::GeneralRef(_)
                        | quick_xml::events::Event::CData(_)),
                    ) => {
                        if pending.is_empty() {
                            let value = event_text(&event);
                            let value = value.trim().to_string();
                            if !value.is_empty() {
                                pending = value;
                            }
                        }
                    }
                    Ok(quick_xml::events::Event::Eof) | Err(_) => break,
                    _ => {}
                }
            }
        }
    }

    let mut docs = Vec::new();
    for (index, id) in spine.iter().enumerate() {
        let Some(href) = items.get(id) else { continue };
        let path = join_path(&opf_dir, href);
        let title = labels
            .get(&path)
            .cloned()
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| format!("第 {} 节", index + 1));
        docs.push(EpubDoc { path, title });
    }
    if docs.is_empty() {
        return Err("这本书里没有正文".to_string());
    }
    Ok((
        zip,
        EpubBody {
            docs,
            title: if title.is_empty() {
                "未命名电子书".to_string()
            } else {
                title
            },
            author,
        },
    ))
}

/* 整本书的目录解析结果：第一次解完就缓存，后续翻章直接复用，不再重读 container/OPF/NCX。 */
fn epub_body(path: &Path) -> Result<EpubBody, String> {
    if let Some(body) = with_cache(path, |e| e.parsed.clone()) {
        return Ok(body);
    }
    let (_zip, body) = epub_parse(path)?;
    with_cache(path, |e| {
        if e.parsed.is_none() {
            e.parsed = Some(body.clone());
        }
    });
    Ok(body)
}

fn epub_open(path: &Path) -> Result<Book, String> {
    let body = epub_body(path)?;
    Ok(Book {
        format: "epub",
        title: body.title,
        author: body.author,
        chapters: body.docs.iter().map(|d| d.title.clone()).collect(),
    })
}

fn epub_chapter(path: &Path, index: usize) -> Result<Chapter, String> {
    /* 同一章已经排好过就原样给，图片 data URL 不重复转 */
    if let Some(hit) = with_cache(path, |e| e.chapters.get(&index).cloned()) {
        return Ok(hit);
    }
    let body = epub_body(path)?;
    let doc = body
        .docs
        .get(index)
        .ok_or_else(|| "这本书没有这一章".to_string())?;
    /* 目录复用缓存的那份，但章节原文件还得从 zip 里现取——zip 句柄不能跨调用存 */
    let mut zip = Zip::open(path)?;
    let raw = zip.read(&doc.path)?;
    let html = decode_any(&raw);
    let base = parent_dir(&doc.path);
    let mut budget = MAX_CHAPTER_ASSETS;
    let mut res = EpubRes { zip: &mut zip };
    let cleaned = clean_html(&html, &mut res, &base, &mut budget);
    let chapter = Chapter {
        title: doc.title.clone(),
        html: reader_wrap(&doc.title, &cleaned),
        body: cleaned,
    };
    let out = chapter.clone();
    with_cache(path, |e| {
        if e.chapters.len() >= CHAPTER_CACHE_MAX {
            /* HashMap 无序，丢谁都不影响正确性，只影响下次是否命中 */
            if let Some(old) = e.chapters.keys().next().cloned() {
                e.chapters.remove(&old);
            }
        }
        e.chapters.insert(index, chapter);
    });
    Ok(out)
}

/* ---------- mobi ---------- */

struct Pdb {
    file: File,
    starts: Vec<u64>,
    sizes: Vec<u64>,
}

impl Pdb {
    fn open(path: &Path) -> Result<Pdb, String> {
        let mut file = File::open(path).map_err(|e| format!("打不开这本书：{e}"))?;
        let len = file
            .metadata()
            .map_err(|e| format!("读不到文件信息：{e}"))?
            .len();
        if len > MAX_PDB_BYTES {
            return Err("这本书太大了，暂时打不开".to_string());
        }
        let mut head = [0u8; 78];
        file.read_exact(&mut head)
            .map_err(|_| "这本书不是 mobi 格式".to_string())?;
        let count = be16(&head, 0x4C).unwrap_or(0) as usize;
        if count == 0 || count > 100_000 {
            return Err("这本书不是 mobi 格式".to_string());
        }
        let mut list = vec![0u8; count * 8];
        file.read_exact(&mut list)
            .map_err(|_| "这本书的文件结构坏了".to_string())?;
        let mut starts = Vec::with_capacity(count);
        for i in 0..count {
            starts.push(be32(&list, i * 8).unwrap_or(0) as u64);
        }
        let mut sizes = Vec::with_capacity(count);
        for i in 0..count {
            let end = starts.get(i + 1).copied().unwrap_or(len);
            let start = starts[i];
            sizes.push(if end > start { end - start } else { 0 });
        }
        Ok(Pdb {
            file,
            starts,
            sizes,
        })
    }

    fn record(&mut self, index: usize) -> Result<Vec<u8>, String> {
        let start = *self
            .starts
            .get(index)
            .ok_or_else(|| "这本书的文件结构坏了".to_string())?;
        let size = *self
            .sizes
            .get(index)
            .ok_or_else(|| "这本书的文件结构坏了".to_string())?;
        self.file
            .seek(SeekFrom::Start(start))
            .map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; size as usize];
        self.file
            .read_exact(&mut buf)
            .map_err(|_| "这本书的文件结构坏了".to_string())?;
        Ok(buf)
    }
}

struct Mobi {
    pdb: Pdb,
    compression: u16,
    text_records: usize,
    text_len: usize,
    first_image: usize,
    /* 这本书的文本记录有没有 2 字节长度头：按正文第一个字节判断，见 has_prefix */
    has_prefix: bool,
    /* EXTH 里的书名和作者，比正文里的第一个标题靠谱 */
    title: Option<String>,
    author: Option<String>,
}

/* EXTH 是 mobi 的元数据区：文件名的「04乌合之众」不是书名，这里才有真名。
EXTH 标志在 MOBI 头的 0x70，紧接着整个 MOBI 头。 */
fn mobi_meta(rec0: &[u8]) -> (Option<String>, Option<String>) {
    let mut title = mobi_full_name(rec0);
    let flags = be32(rec0, 0x80).unwrap_or(0);
    let header_len = be32(rec0, 0x14).unwrap_or(0) as usize;
    let start = 0x10usize.saturating_add(header_len);
    if flags & 0x40 == 0 || rec0.get(start..start + 4) != Some(&b"EXTH"[..]) {
        return (title, None);
    }
    let count = be32(rec0, start + 8).unwrap_or(0) as usize;
    let mut author = None;
    let mut at = start + 12;
    for _ in 0..count.min(512) {
        let kind = be32(rec0, at).unwrap_or(0);
        let len = be32(rec0, at + 4).unwrap_or(0) as usize;
        if len < 8 || at + len > rec0.len() {
            break;
        }
        let value = String::from_utf8_lossy(&rec0[at + 8..at + len])
            .trim()
            .to_string();
        if !value.is_empty() {
            if kind == 100 && author.is_none() {
                author = Some(value);
            } else if kind == 503 && title.is_none() {
                title = Some(value);
            }
        }
        at += len;
    }
    (title, author)
}

/* MOBI 头 0x44 是书名在记录 0 里的偏移，0x48 是长度 */
fn mobi_full_name(rec0: &[u8]) -> Option<String> {
    let at = be32(rec0, 0x54)? as usize;
    let len = be32(rec0, 0x58)? as usize;
    let bytes = rec0.get(at..at.checked_add(len)?)?;
    let name = decode_mobi_text(bytes).trim().to_string();
    if name.is_empty() { None } else { Some(name) }
}

fn mobi_open_file(path: &Path) -> Result<Mobi, String> {
    let mut pdb = Pdb::open(path)?;
    let rec0 = pdb.record(0)?;
    if rec0.len() < 0x10 + 0x18 {
        return Err("这本书不是 mobi 格式".to_string());
    }
    let compression = be16(&rec0, 0).unwrap_or(0);
    let text_len = be32(&rec0, 4).unwrap_or(0) as usize;
    let text_records = be16(&rec0, 8).unwrap_or(0) as usize;
    let encryption = be16(&rec0, 0x0C).unwrap_or(0);
    if encryption != 0 {
        return Err("这本书带 DRM（加密），打不开；请用没加密的版本".to_string());
    }
    if compression == 17480 {
        return Err(AZW3_HINT.to_string());
    }
    if !matches!(compression, 1 | 2) {
        return Err(format!("这个压缩方式（{compression}）读不了"));
    }
    if rec0.get(0x10..0x14) != Some(&b"MOBI"[..]) {
        return Err("这本书不是 mobi 格式".to_string());
    }
    let version = be32(&rec0, 0x24).unwrap_or(0);
    /* MOBI 8 及以上是 KF8：正文已不在这份 PalmDOC 记录里 */
    if version >= 8 {
        return Err(AZW3_HINT.to_string());
    }
    let first_image = be32(&rec0, 0x6C).unwrap_or(0) as usize;
    if text_records == 0 || text_len == 0 {
        return Err("这本书里没有正文".to_string());
    }
    let (title, author) = mobi_meta(&rec0);
    let mut mobi = Mobi {
        pdb,
        compression,
        text_records,
        text_len,
        first_image,
        has_prefix: false,
        title,
        author,
    };
    mobi.has_prefix = mobi.detect_prefix();
    Ok(mobi)
}

impl Mobi {
    /* 规范说每条文本记录开头有 2 字节解压后长度，但实际有书（比如混合了 MOBI7 和 KF8
    的合订本）没有。两条路各解前几条记录，谁解出来的字节多就用谁：
    开头差 2 字节时字典距离立刻对不上，解几条就断，长度差得很明显。 */
    fn detect_prefix(&mut self) -> bool {
        if self.compression == 1 {
            return false;
        }
        let mut with = 0usize;
        let mut without = 0usize;
        let mut probe = Vec::new();
        for index in 1..=self.text_records.min(3) {
            let Ok(rec) = self.pdb.record(index) else {
                continue;
            };
            if rec.is_empty() {
                continue;
            }
            probe.clear();
            palmdoc(rec.get(2..).unwrap_or(&[]), &mut probe, 4096);
            with += probe.len();
            probe.clear();
            palmdoc(&rec, &mut probe, 4096);
            without += probe.len();
        }
        with > without
    }

    /* 拼出整本书的正文：输出缓冲区跨记录连续。这不只是为了省内存——
    有的书的压缩字典会跨记录引用，按记录各自解会直接解错。 */
    fn raw_text(&mut self) -> Result<Vec<u8>, String> {
        let mut out: Vec<u8> = Vec::with_capacity(self.text_len + 4096);
        for index in 1..=self.text_records {
            let rec = self.pdb.record(index)?;
            let skip = if self.has_prefix && self.compression == 2 {
                2
            } else {
                0
            };
            let body = rec.get(skip..).unwrap_or(&[]);
            if self.compression == 1 {
                out.extend_from_slice(body);
            } else {
                /* 一条记录最多 4096 字节正文，后面紧跟着 trailing entries
                （多字节重叠之类的附加数据）。不设上限的话它们会被当成
                正文解出来，在每条记录末尾留下几个乱码字节。 */
                let limit = out.len() + 4096;
                palmdoc(body, &mut out, limit);
                out.truncate(limit);
            }
        }
        if out.len() > self.text_len {
            out.truncate(self.text_len);
        }
        Ok(out)
    }

    fn image_record(&mut self, n: usize) -> Option<Vec<u8>> {
        if self.first_image == 0 || n == 0 {
            return None;
        }
        let index = self.first_image + n - 1;
        self.pdb.record(index).ok()
    }
}

/* PalmDOC 的 LZ77：输出直接追加到 out 上，跨记录共享同一个缓冲区（见 raw_text）。
limit 是这条记录解到哪儿为止——记录末尾的附加数据不算正文。 */
fn palmdoc(data: &[u8], target: &mut Vec<u8>, limit: usize) {
    let mut i = 0usize;
    while i < data.len() && target.len() < limit {
        let c = data[i];
        i += 1;
        match c {
            0x00 => target.push(0),
            0x01..=0x08 => {
                let count = c as usize;
                let end = (i + count).min(data.len());
                target.extend_from_slice(&data[i..end]);
                i = end;
            }
            0x09..=0x7f => target.push(c),
            0x80..=0xbf => {
                if i >= data.len() {
                    break;
                }
                let pair = ((c as usize) << 8) | data[i] as usize;
                i += 1;
                let distance = (pair >> 3) & 0x07ff;
                let length = (pair & 0x07) + 3;
                if distance == 0 || distance > target.len() {
                    break;
                }
                let start = target.len() - distance;
                for k in 0..length {
                    let byte = target[start + k];
                    target.push(byte);
                }
            }
            _ => {
                target.push(b' ');
                target.push(c ^ 0x80);
            }
        }
    }
}

struct MobiRes<'a> {
    mobi: &'a mut Mobi,
}

impl Res for MobiRes<'_> {
    fn image(
        &mut self,
        attrs: &[(String, String)],
        _base: &str,
        budget: &mut usize,
    ) -> Option<String> {
        let recindex = attr(attrs, "recindex")?;
        let n: usize = recindex.trim().parse().ok()?;
        let bytes = self.mobi.image_record(n)?;
        image_bytes_to_url(&bytes, budget)
    }

    fn css(&mut self, _href: &str, _base: &str, _budget: &mut usize) -> Option<String> {
        None
    }
}

/* 分页标记是 mobi 自己的私有标签，正文里用它切开 */
fn split_sections(text: &str) -> Vec<String> {
    let mut sections = Vec::new();
    let mut current = String::new();
    let mut rest = text;
    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(pos) = lower.find("<mbp:pagebreak") else {
            current.push_str(rest);
            break;
        };
        current.push_str(&rest[..pos]);
        sections.push(std::mem::take(&mut current));
        let after = &rest[pos..];
        let Some(end) = after.find('>') else {
            break;
        };
        rest = &after[end + 1..];
    }
    if !current.trim().is_empty() {
        sections.push(current);
    }
    sections
}

struct MobiDoc {
    index: usize,
    title: String,
}

fn mobi_text(mobi: &mut Mobi) -> Result<String, String> {
    let raw = mobi.raw_text()?;
    Ok(text_cut(&decode_mobi_text(&raw)).to_string())
}

fn mobi_docs(sections: &[String]) -> Vec<MobiDoc> {
    let mut docs = Vec::new();
    for (index, section) in sections.iter().enumerate() {
        let has_image = section.to_ascii_lowercase().contains("<img");
        let plain = plain_text(section);
        if plain.is_empty() && !has_image {
            continue;
        }
        let title = if let Some(heading) = first_heading(section) {
            heading
        } else if plain.is_empty() {
            "插图".to_string()
        } else {
            plain.chars().take(18).collect::<String>()
        };
        docs.push(MobiDoc { index, title });
    }
    docs
}

fn decode_mobi_text(bytes: &[u8]) -> String {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_string();
    }
    /* 只断在最后一个完整字符之后：截断位置的残字节不是编码错 */
    let cut = match std::str::from_utf8(bytes) {
        Ok(_) => bytes.len(),
        Err(err) => err.valid_up_to(),
    };
    String::from_utf8_lossy(&bytes[..cut]).to_string()
}

fn text_cut(text: &str) -> &str {
    /* 文本流末尾常带索引区，切到最后一个 </html> 为止。只在它明显靠后时切：
    有的书每条记录都是独立的一小段 HTML，只按「最后一个」切会把正文腰斩 */
    let lower = text.to_ascii_lowercase();
    match lower.rfind("</html>") {
        Some(pos) if pos * 2 >= text.len() => &text[..pos + 7],
        _ => text,
    }
}

fn mobi_open(path: &Path) -> Result<Book, String> {
    let mut mobi = mobi_open_file(path)?;
    let text = mobi_text(&mut mobi)?;
    let docs = mobi_docs(&split_sections(&text));
    if docs.is_empty() {
        return Err("这本书里没有正文".to_string());
    }
    let title = mobi
        .title
        .clone()
        .filter(|t| usable_meta(t))
        .or_else(|| first_heading(&text))
        .unwrap_or_else(|| {
            Path::new(path)
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "未命名电子书".to_string())
        });
    Ok(Book {
        format: "mobi",
        title,
        author: mobi
            .author
            .clone()
            .filter(|a| usable_meta(a))
            .unwrap_or_default(),
        chapters: docs.iter().map(|d| d.title.clone()).collect(),
    })
}

/* 元数据里常有人懒得填，「index」「Unknown」这种当没填 */
fn usable_meta(value: &str) -> bool {
    let value = value.trim();
    !value.is_empty()
        && !matches!(
            value.to_ascii_lowercase().as_str(),
            "index" | "untitled" | "unknown" | "anonymous" | "佚名" | "未知"
        )
}

fn mobi_chapter(path: &Path, index: usize) -> Result<Chapter, String> {
    let mut mobi = mobi_open_file(path)?;
    let text = mobi_text(&mut mobi)?;
    let sections = split_sections(&text);
    let docs = mobi_docs(&sections);
    let doc = docs
        .get(index)
        .ok_or_else(|| "这本书没有这一节".to_string())?;
    let section = sections
        .get(doc.index)
        .ok_or_else(|| "这本书没有这一节".to_string())?;
    let mut budget = MAX_CHAPTER_ASSETS;
    let mut res = MobiRes { mobi: &mut mobi };
    let cleaned = clean_html(section, &mut res, "", &mut budget);
    Ok(Chapter {
        title: doc.title.clone(),
        html: reader_wrap(&doc.title, &cleaned),
        body: cleaned,
    })
}

/* ------------------------------- azw3 / KF8 ------------------------------- */

/* KF8 的正文不是一条条顺下来的记录：骨架上留空位，碎片按偏移插进去，再靠
两个索引表（skeleton / fragment）重建出一个个 xhtml。压缩也换成了 Huffman +
CDIC 字典，和 mobi6 的 PalmDOC 是两套东西。 */

const KF8_BROKEN: &str = "这本书的结构读不了";

fn be64(data: &[u8], at: usize) -> Option<u64> {
    data.get(at..at + 8)
        .and_then(|s| s.try_into().ok())
        .map(u64::from_be_bytes)
}

/* 索引里的数字是变宽整数：低 7 位有效，最高位 1 表示到此为止 */
fn read_vwi(data: &[u8], at: &mut usize) -> Option<u32> {
    let mut value: u32 = 0;
    for _ in 0..5 {
        let byte = *data.get(*at)?;
        *at += 1;
        value = (value << 7) | (byte & 0x7f) as u32;
        if byte & 0x80 != 0 {
            break;
        }
    }
    Some(value)
}

fn indx_header(data: &[u8]) -> Option<[u32; 13]> {
    if data.get(0..4) != Some(&b"INDX"[..]) {
        return None;
    }
    let mut out = [0u32; 13];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = be32(data, 4 + i * 4)?;
    }
    Some(out)
}

/* HUFF：256 张"整字节码"表 + 32 位范围码；CDIC 里存的是按位拼起来的短语，
没拼完的短语还要再解一层，所以字典项带一个"是否已解开"的标记。 */
struct Huff {
    codes: Vec<(u8, bool, u32)>,
    mincode: Vec<u32>,
    maxcode: Vec<u32>,
    words: Vec<Option<(Vec<u8>, bool)>>,
}

impl Huff {
    fn load(huff: &[u8], cdics: &[Vec<u8>]) -> Result<Huff, String> {
        if huff.get(0..8) != Some(&b"HUFF\x00\x00\x00\x18"[..]) {
            return Err(KF8_BROKEN.to_string());
        }
        let off1 = be32(huff, 8).unwrap_or(0) as usize;
        let off2 = be32(huff, 12).unwrap_or(0) as usize;
        let mut codes = Vec::with_capacity(256);
        for i in 0..256 {
            let value = be32(huff, off1 + i * 4).ok_or_else(|| KF8_BROKEN.to_string())?;
            let len = (value & 0x1f) as u8;
            if len == 0 {
                return Err(KF8_BROKEN.to_string());
            }
            let ready = value & 0x80 != 0;
            let maxcode = (((value as u64 >> 8) + 1) << (32 - len)).wrapping_sub(1) as u32;
            codes.push((len, ready, maxcode));
        }
        /* 表里存的是每种码长的上下界，左移补齐到 32 位才能直接比 */
        let mut mincode = vec![0u32; 33];
        let mut maxcode = vec![0u32; 33];
        for len in 1..=32u32 {
            let slot = (len as usize - 1) * 2;
            let low = be32(huff, off2 + slot * 4).unwrap_or(0) as u64;
            let high = be32(huff, off2 + (slot + 1) * 4).unwrap_or(0) as u64;
            mincode[len as usize] = (low << (32 - len)) as u32;
            maxcode[len as usize] = ((high + 1) << (32 - len)).wrapping_sub(1) as u32;
        }
        let mut words: Vec<Option<(Vec<u8>, bool)>> = Vec::new();
        for cdic in cdics {
            if cdic.get(0..8) != Some(&b"CDIC\x00\x00\x00\x10"[..]) {
                continue;
            }
            let count = be32(cdic, 8).unwrap_or(0) as usize;
            let bits = (be32(cdic, 12).unwrap_or(0) as usize).min(16);
            let n = (1usize << bits).min(count.saturating_sub(words.len()));
            for i in 0..n {
                let Some(off) = be16(cdic, 16 + i * 2) else {
                    break;
                };
                let off = off as usize;
                let size = be16(cdic, 16 + off).unwrap_or(0);
                let len = (size & 0x7fff) as usize;
                let bytes = cdic
                    .get(18 + off..18 + off + len)
                    .map(|s| s.to_vec())
                    .unwrap_or_default();
                words.push(Some((bytes, size & 0x8000 != 0)));
            }
        }
        Ok(Huff {
            codes,
            mincode,
            maxcode,
            words,
        })
    }

    fn unpack(&mut self, data: &[u8]) -> Result<Vec<u8>, String> {
        let mut left = data.len() as i64 * 8;
        let mut body = data.to_vec();
        body.extend_from_slice(&[0u8; 8]);
        let mut pos = 0usize;
        let mut window = be64(&body, 0).unwrap_or(0);
        let mut n: i32 = 32;
        let mut out = Vec::new();
        loop {
            if n <= 0 {
                pos += 4;
                window = be64(&body, pos).unwrap_or(0);
                n += 32;
            }
            let code = ((window >> n as u32) & 0xffff_ffff) as u32;
            let &(base_len, ready, mut top) = self
                .codes
                .get((code >> 24) as usize)
                .ok_or_else(|| KF8_BROKEN.to_string())?;
            let mut len = base_len as u32;
            if !ready {
                while len < 32 && code < self.mincode[len as usize] {
                    len += 1;
                }
                if len >= 32 {
                    break;
                }
                top = self.maxcode[len as usize];
            }
            n -= len as i32;
            left -= len as i64;
            if left < 0 {
                break;
            }
            let index = top.wrapping_sub(code) >> (32 - len);
            let Some(Some((bytes, done))) = self.words.get(index as usize).cloned() else {
                break;
            };
            let part = if done {
                bytes
            } else {
                let expanded = self.unpack(&bytes)?;
                if let Some(slot) = self.words.get_mut(index as usize) {
                    *slot = Some((expanded.clone(), true));
                }
                expanded
            };
            out.extend_from_slice(&part);
        }
        Ok(out)
    }
}

struct Kf8IndexEntry {
    key: Vec<u8>,
    tags: std::collections::HashMap<u8, Vec<u32>>,
}

struct Kf8Index {
    entries: Vec<Kf8IndexEntry>,
}

struct Kf8Doc {
    title: String,
    html: String,
    /* 标题是兜底编出来的（「第 N 节」），说明这一页本身没有章名 */
    synth: bool,
}

struct Kf8 {
    pdb: Pdb,
    fdst: usize,
    skel_idx: usize,
    frag_idx: usize,
    compression: u32,
    text_recs: usize,
    first_image: usize,
    huff_off: usize,
    huff: Option<Huff>,
    title: Option<String>,
    author: Option<String>,
}

impl Kf8 {
    fn open(path: &Path) -> Result<Kf8, String> {
        let mut pdb = Pdb::open(path)?;
        let rec0 = pdb.record(0)?;
        if rec0.get(0x10..0x14) != Some(&b"MOBI"[..]) {
            return Err("这本书不是 mobi 格式".to_string());
        }
        if be16(&rec0, 0x0c).unwrap_or(1) != 0 {
            return Err("这本书带 DRM（加密），打不开；请用没加密的版本".to_string());
        }
        if be32(&rec0, 0x24).unwrap_or(0) < 8 {
            return Err(KF8_BROKEN.to_string());
        }
        let compression = be16(&rec0, 0x00).unwrap_or(0) as u32;
        if !matches!(compression, 1 | 2 | 17480) {
            return Err("这本书的压缩方式还不支持".to_string());
        }
        let text_recs = be16(&rec0, 0x08).unwrap_or(0) as usize;
        let fdst = be32(&rec0, 0xc0).unwrap_or(0) as usize;
        let frag_idx = be32(&rec0, 0xf8).unwrap_or(0) as usize;
        let skel_idx = be32(&rec0, 0xfc).unwrap_or(0) as usize;
        if text_recs == 0 || frag_idx == 0 || skel_idx == 0 {
            return Err(KF8_BROKEN.to_string());
        }
        let huff_off = be32(&rec0, 0x60).unwrap_or(0) as usize;
        let (title, author) = mobi_meta(&rec0);
        Ok(Kf8 {
            pdb,
            fdst,
            skel_idx,
            frag_idx,
            compression,
            text_recs,
            first_image: be32(&rec0, 0x6c).unwrap_or(0) as usize,
            huff_off,
            huff: None,
            title,
            author,
        })
    }

    /* 整本书的正文流：逐条解开、去掉记录尾巴上的填充 0，最后按索引给的长度截断。
    填充只会在最后一条出现，所以后面拼装用的偏移仍然是对得上的。 */
    fn raw_ml(&mut self) -> Result<Vec<u8>, String> {
        let flows = self.flows()?;
        /* 解压缓冲区要按整条流的大小给，不能按单条记录 */
        let limit = flows
            .last()
            .map(|f| f.1)
            .unwrap_or(usize::MAX)
            .max(self.text_recs * 4096);
        let mut out: Vec<u8> = Vec::with_capacity(limit.min(64 << 20));
        for index in 1..=self.text_recs {
            let rec = self.pdb.record(index)?;
            match self.compression {
                17480 => {
                    if self.huff.is_none() {
                        self.load_huff()?;
                    }
                    let huff = self.huff.as_mut().ok_or_else(|| KF8_BROKEN.to_string())?;
                    let bytes = huff.unpack(&rec)?;
                    out.extend_from_slice(&bytes);
                }
                1 => out.extend_from_slice(&rec),
                _ => palmdoc(&rec, &mut out, limit),
            }
            while out.last() == Some(&0) {
                out.pop();
            }
        }
        if let Some(&(_, end)) = flows.first() {
            if end > 0 && end <= out.len() {
                out.truncate(end);
            }
        }
        Ok(out)
    }

    fn load_huff(&mut self) -> Result<(), String> {
        /* 头部 0x60/0x64 给的是 HUFF 和 CDIC 的记录号，但真有不少书这两格是 0，
        所以还要按 HUFF/CDIC 魔数扫记录，哪条路能走通就用哪条。 */
        let total = self.pdb.starts.len();
        let mut chosen = None;
        if self.huff_off > 0 && self.huff_off < total {
            if let Ok(rec) = self.pdb.record(self.huff_off) {
                if rec.starts_with(b"HUFF") {
                    chosen = Some((self.huff_off, rec));
                }
            }
        }
        if chosen.is_none() {
            for i in 1..total {
                if let Ok(rec) = self.pdb.record(i) {
                    if rec.starts_with(b"HUFF") {
                        chosen = Some((i, rec));
                        break;
                    }
                }
            }
        }
        let (at, huff) = chosen.ok_or_else(|| "这本书的压缩表找不着".to_string())?;
        let mut cdics = Vec::new();
        let mut i = at + 1;
        while i < total && cdics.len() < 4000 {
            let Ok(rec) = self.pdb.record(i) else { break };
            if !rec.starts_with(b"CDIC") {
                break;
            }
            cdics.push(rec);
            i += 1;
        }
        if cdics.is_empty() {
            return Err("这本书的压缩字典找不着".to_string());
        }
        self.huff = Some(Huff::load(&huff, &cdics)?);
        Ok(())
    }

    /* FDST 把正文流切成一个个 flow，第一个是 HTML 正文，后面是 css/svg。
    有的书头部这两格是 0xFFFFFFFF，那就按魔数找；再找不着就把整条流当一段。 */
    fn flows(&mut self) -> Result<Vec<(usize, usize)>, String> {
        let total = self.pdb.starts.len();
        let mut data = None;
        if self.fdst > 0 && self.fdst < total {
            if let Ok(rec) = self.pdb.record(self.fdst) {
                if rec.starts_with(b"FDST") {
                    data = Some(rec);
                }
            }
        }
        if data.is_none() {
            for i in 1..total {
                if let Ok(rec) = self.pdb.record(i) {
                    if rec.starts_with(b"FDST") {
                        data = Some(rec);
                        break;
                    }
                }
            }
        }
        let Some(data) = data else {
            /* 找不到就用整条流，后面按一条流切 */
            return Ok(vec![(0, usize::MAX)]);
        };
        let count = be32(&data, 8).unwrap_or(0) as usize;
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let start = be32(&data, 12 + i * 8).unwrap_or(0) as usize;
            let end = be32(&data, 16 + i * 8).unwrap_or(0) as usize;
            out.push((start, end));
        }
        if out.is_empty() {
            out.push((0, usize::MAX));
        }
        Ok(out)
    }

    /* INDX 主记录里带表结构（TAGX），每条子记录是一条 entry：
    一个"键"加一串 tag→数值。SKEL 和 FRAG 两个表结构一模一样。 */
    fn index(&mut self, base: usize) -> Result<Kf8Index, String> {
        let data = self.pdb.record(base)?;
        let head = indx_header(&data).ok_or_else(|| KF8_BROKEN.to_string())?;
        let count = head[5] as usize;
        let (control_bytes, table) = {
            let start = head[0] as usize;
            let mut control = 0usize;
            let mut table: Vec<(u8, u8, u8, u8)> = Vec::new();
            if data.get(start..start + 4) == Some(&b"TAGX"[..]) {
                let first = be32(&data, start + 4).unwrap_or(0) as usize;
                control = be32(&data, start + 8).unwrap_or(0) as usize;
                let mut at = 12;
                while at + 4 <= first {
                    if let Some(quad) = data.get(start + at..start + at + 4) {
                        table.push((quad[0], quad[1], quad[2], quad[3]));
                    }
                    at += 4;
                }
            }
            (control, table)
        };
        if table.is_empty() {
            return Err(KF8_BROKEN.to_string());
        }
        let mut entries = Vec::new();
        for i in 1..=count {
            let Ok(sub) = self.pdb.record(base + i) else {
                break;
            };
            let Some(head) = indx_header(&sub) else {
                break;
            };
            let idxt = head[4] as usize;
            let n = head[5] as usize;
            let mut starts = Vec::with_capacity(n + 1);
            for j in 0..n {
                starts.push(be16(&sub, idxt + 4 + j * 2).unwrap_or(0) as usize);
            }
            starts.push(idxt);
            for j in 0..n {
                let from = starts[j];
                let Some(&len) = sub.get(from) else {
                    continue;
                };
                let mut key = sub
                    .get(from + 1..from + 1 + len as usize)
                    .unwrap_or(&[])
                    .to_vec();
                key.shrink_to_fit();
                let at = from + 1 + len as usize;
                let mut tags = std::collections::HashMap::new();
                /* entry 开头是那几个"控制字节"，按 TAGX 里的掩码读出每个 tag 有几个值 */
                let mut cursor = at + control_bytes;
                let mut picked: Vec<(u8, Option<u8>, Option<u32>, u32)> = Vec::new();
                let mut used = 0usize;
                for &(tag, per, mask, end) in &table {
                    if end == 0x01 {
                        used += 1;
                        continue;
                    }
                    let Some(&byte) = sub.get(at + used) else {
                        continue;
                    };
                    let mut value = byte & mask;
                    if value == 0 {
                        continue;
                    }
                    if value == mask {
                        if mask.count_ones() > 1 {
                            let bytes = read_vwi(&sub, &mut cursor).unwrap_or(0);
                            picked.push((tag, None, Some(bytes), per as u32));
                        } else {
                            picked.push((tag, Some(1), None, per as u32));
                        }
                    } else {
                        let mut m = mask;
                        while m & 1 == 0 {
                            m >>= 1;
                            value >>= 1;
                        }
                        picked.push((tag, Some(value), None, per as u32));
                    }
                }
                for (tag, count, bytes, per) in picked {
                    let mut values = Vec::new();
                    match count {
                        Some(c) => {
                            for _ in 0..c {
                                for _ in 0..per {
                                    if let Some(v) = read_vwi(&sub, &mut cursor) {
                                        values.push(v);
                                    }
                                }
                            }
                        }
                        None => {
                            let target = bytes.unwrap_or(0) as usize;
                            let mut taken = 0usize;
                            while taken < target {
                                let before = cursor;
                                let Some(v) = read_vwi(&sub, &mut cursor) else {
                                    break;
                                };
                                taken += cursor - before;
                                values.push(v);
                            }
                        }
                    }
                    tags.insert(tag, values);
                }
                entries.push(Kf8IndexEntry { key, tags });
            }
        }
        Ok(Kf8Index { entries })
    }

    /* 拼装：每条骨架按 fragment 顺序把碎片插回占位处。
    碎片键就是它在正文流里的绝对偏移，所以"插入点 - 骨架起点"就是插入位置。 */
    fn docs(&mut self) -> Result<Vec<Kf8Doc>, String> {
        let text = self.raw_ml()?;
        let flows = self.flows()?;
        let (fstart, fend) = flows.first().copied().unwrap_or((0, text.len()));
        let body = text
            .get(fstart..fend.min(text.len()))
            .unwrap_or(&[])
            .to_vec();
        let sketch = self.index(self.skel_idx)?;
        let frags = self.index(self.frag_idx)?;
        let mut parts: Vec<(usize, String)> = Vec::new();
        let mut fp = 0usize;
        for entry in &sketch.entries {
            let fragcnt = entry
                .tags
                .get(&1)
                .and_then(|v| v.first())
                .copied()
                .unwrap_or(0) as usize;
            let pos = entry
                .tags
                .get(&6)
                .and_then(|v| v.first())
                .copied()
                .unwrap_or(0) as usize;
            let len = entry
                .tags
                .get(&6)
                .and_then(|v| v.get(1))
                .copied()
                .unwrap_or(0) as usize;
            let Some(mut skeleton) = body.get(pos..pos + len).map(|s| s.to_vec()) else {
                continue;
            };
            let mut base = pos + len;
            let mut file_no = 0usize;
            for _ in 0..fragcnt {
                let Some(f) = frags.entries.get(fp) else {
                    break;
                };
                let insert = String::from_utf8_lossy(&f.key)
                    .trim()
                    .parse::<usize>()
                    .unwrap_or(0);
                let flen = f.tags.get(&6).and_then(|v| v.get(1)).copied().unwrap_or(0) as usize;
                file_no = f
                    .tags
                    .get(&3)
                    .and_then(|v| v.first())
                    .copied()
                    .unwrap_or(file_no as u32) as usize;
                if let Some(slice) = body.get(base..base + flen) {
                    let at = insert.saturating_sub(pos).min(skeleton.len());
                    skeleton.splice(at..at, slice.iter().copied());
                }
                base += flen;
                fp += 1;
            }
            parts.push((file_no, String::from_utf8_lossy(&skeleton).to_string()));
        }
        /* 一章常被切成好几个 xhtml：标题一样就接回去；标题被切在文件末尾、
        或者干脆没有 <title> 的，就是上一章的续页，直接并进去。 */
        let mut docs: Vec<Kf8Doc> = Vec::new();
        for (i, (_, html)) in parts.into_iter().enumerate() {
            let found = part_title(&html);
            let (title, cut) = match found {
                Some(pair) => pair,
                /* 没标题：续页 */
                None => (String::new(), true),
            };
            let merge = match docs.last() {
                Some(last) if last.html.len() + html.len() > MAX_CHAPTER_BYTES => false,
                Some(last) => {
                    /* 没标题的续页：上一章有真名字才并，否则自己成一节 */
                    if cut {
                        !last.synth
                    } else {
                        let same = last.title == title;
                        let shares = last.title.chars().count() >= 4
                            && title.chars().count() >= 4
                            && (last.title.starts_with(title.as_str())
                                || title.starts_with(last.title.as_str()));
                        same || shares
                    }
                }
                None => false,
            };
            if merge {
                if let Some(last) = docs.last_mut() {
                    last.html.push_str(&html);
                    if !cut && title.chars().count() > last.title.chars().count() {
                        last.title = title;
                        last.synth = false;
                    }
                    continue;
                }
            }
            let (title, synth) = if title.is_empty() {
                match first_heading(&html) {
                    Some(head) => (head, false),
                    None => (format!("第 {} 节", i + 1), true),
                }
            } else {
                (title, false)
            };
            docs.push(Kf8Doc { title, html, synth });
        }
        /* 纯图片页没有正文字，留下会变成空白章节 */
        docs.retain(|d| {
            !plain_text(&d.html).trim().is_empty() || d.html.to_ascii_lowercase().contains("<img")
        });
        if docs.is_empty() {
            return Err("这本书里没有正文".to_string());
        }
        Ok(docs)
    }

    fn image_record(&mut self, number: usize) -> Option<Vec<u8>> {
        if number == 0 || self.first_image == 0 {
            return None;
        }
        self.pdb.record(self.first_image + number - 1).ok()
    }
}

/* KF8 的正文里，图片写的是 kindle:embed:0001X 这种 32 进制编号 */
fn base32_number(text: &str) -> Option<usize> {
    let mut value = 0usize;
    for ch in text.chars() {
        let digit = match ch {
            '0'..='9' => ch as usize - '0' as usize,
            'A'..='V' => ch as usize - 'A' as usize + 10,
            'a'..='v' => ch as usize - 'a' as usize + 10,
            _ => return None,
        };
        value = value * 32 + digit;
    }
    if value == 0 { None } else { Some(value) }
}

struct Kf8Res<'a> {
    kf8: &'a mut Kf8,
}

impl Res for Kf8Res<'_> {
    fn image(
        &mut self,
        attrs: &[(String, String)],
        _base: &str,
        budget: &mut usize,
    ) -> Option<String> {
        let src = attr(attrs, "src").unwrap_or("");
        let number = if let Some(rest) = src.split("kindle:embed:").nth(1) {
            let digits: String = rest
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric())
                .collect();
            base32_number(&digits)?
        } else {
            attr(attrs, "recindex")?.trim().parse().ok()?
        };
        let bytes = self.kf8.image_record(number)?;
        image_bytes_to_url(&bytes, budget)
    }

    fn css(&mut self, _href: &str, _base: &str, _budget: &mut usize) -> Option<String> {
        None
    }
}

/* 返回 (标题, 是否被切在文件末尾) */
fn part_title(html: &str) -> Option<(String, bool)> {
    let lower = html.to_ascii_lowercase();
    let at = lower.find("<title")?;
    let open = html[at..].find('>')? + at + 1;
    let (raw, cut) = match lower[open..].find("</title") {
        Some(close) => (&html[open..open + close], false),
        None => (&html[open..], true),
    };
    let text = plain_text(raw);
    let text = text.trim().trim_end_matches('\u{fffd}').trim();
    /* 偶尔 <title> 里躺着的是半截标签（yy_1_10" aid="11 这种），不能当章名 */
    let junk = text.contains('"')
        || text.contains('=')
        || text.contains('<')
        || text.contains('>')
        || text.contains('\u{fffd}');
    if text.is_empty() || junk {
        None
    } else {
        Some((text.to_string(), cut))
    }
}

fn kf8_open(path: &Path) -> Result<Book, String> {
    let mut kf8 = Kf8::open(path)?;
    let docs = kf8.docs()?;
    let title = kf8
        .title
        .clone()
        .filter(|t| usable_meta(t))
        .or_else(|| docs.first().map(|d| d.title.clone()))
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| {
            Path::new(path)
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "未命名电子书".to_string())
        });
    Ok(Book {
        format: "mobi",
        title,
        author: kf8
            .author
            .clone()
            .filter(|a| usable_meta(a))
            .unwrap_or_default(),
        chapters: docs.iter().map(|d| d.title.clone()).collect(),
    })
}

fn kf8_chapter(path: &Path, index: usize) -> Result<Chapter, String> {
    let mut kf8 = Kf8::open(path)?;
    let docs = kf8.docs()?;
    let doc = docs
        .get(index)
        .ok_or_else(|| "这本书没有这一节".to_string())?;
    let title = doc.title.clone();
    let html = doc.html.clone();
    let mut budget = MAX_CHAPTER_ASSETS;
    let mut res = Kf8Res { kf8: &mut kf8 };
    let cleaned = clean_html(&html, &mut res, "", &mut budget);
    Ok(Chapter {
        title: title.clone(),
        html: reader_wrap(&title, &cleaned),
        body: cleaned,
    })
}

/* 只用环境变量驱动的冒烟测试：INSPACE_KF8_DIR 指向一个装满 azw3 的目录 */
#[cfg(test)]
mod kf8_smoke {
    use super::*;

    fn collect(where_: &str) -> Vec<std::path::PathBuf> {
        let mut files: Vec<std::path::PathBuf> = Vec::new();
        let mut pending = vec![std::path::PathBuf::from(where_)];
        while let Some(next) = pending.pop() {
            let Ok(read) = std::fs::read_dir(&next) else {
                continue;
            };
            for entry in read.filter_map(|e| e.ok()) {
                let path = entry.path();
                if path.is_dir() {
                    pending.push(path);
                } else if ext_of(&path) == "azw3" {
                    files.push(path);
                }
            }
        }
        files.sort();
        files
    }

    /* 只给开发时看结构用的：INSPACE_KF8_DEBUG 指向一个 azw3 或目录（取第一本） */
    #[test]
    fn dump_one() {
        let where_ = std::env::var("INSPACE_KF8_DEBUG").unwrap_or_default();
        if where_.is_empty() {
            return;
        }
        let path = if where_.to_ascii_lowercase().ends_with(".azw3") {
            std::path::PathBuf::from(&where_)
        } else {
            match collect(&where_).into_iter().next() {
                Some(p) => p,
                None => return,
            }
        };
        println!("文件：{}", path.display());
        let mut k = match Kf8::open(&path) {
            Ok(k) => k,
            Err(e) => {
                println!("open 失败：{e}");
                return;
            }
        };
        println!(
            "text_recs={} compression={} fdst={} skel={} frag={} huff_off={}",
            k.text_recs, k.compression, k.fdst, k.skel_idx, k.frag_idx, k.huff_off
        );
        let flows = match k.flows() {
            Ok(v) => v,
            Err(e) => {
                println!("FDST 失败：{e}");
                return;
            }
        };
        println!("flows={} 个，首段 {:?}", flows.len(), flows.first());
        if let Ok(rec0) = k.pdb.record(0) {
            println!(
                "记录0 长 {}，0x50..0x80 = {:02x?}",
                rec0.len(),
                rec0.get(0x50..0x80).unwrap_or(&[])
            );
            let mut found = Vec::new();
            let total = k.pdb.starts.len();
            for i in 0..total.min(4000) {
                if let Ok(rec) = k.pdb.record(i) {
                    if rec.starts_with(b"HUFF") || rec.starts_with(b"CDIC") {
                        found.push((i, String::from_utf8_lossy(&rec[..4]).to_string()));
                    }
                }
            }
            println!("整本里以 HUFF/CDIC 开头的记录：{:?}", found);
        }
        let text = match k.raw_ml() {
            Ok(t) => t,
            Err(e) => {
                println!("解压失败：{e}");
                return;
            }
        };
        println!("正文流 {} 字节", text.len());
        let sk = match k.index(k.skel_idx) {
            Ok(v) => v,
            Err(e) => {
                println!("骨架表失败：{e}");
                return;
            }
        };
        println!("骨架 {} 条", sk.entries.len());
        for e in sk.entries.iter().take(4) {
            println!(
                "  key={:?} tags={:?}",
                String::from_utf8_lossy(&e.key),
                e.tags
            );
        }
        let fr = match k.index(k.frag_idx) {
            Ok(v) => v,
            Err(e) => {
                println!("碎片表失败：{e}");
                return;
            }
        };
        println!("碎片 {} 条", fr.entries.len());
        for e in fr.entries.iter().take(4) {
            println!(
                "  key={:?} tags={:?}",
                String::from_utf8_lossy(&e.key),
                e.tags
            );
        }
        let docs = match k.docs() {
            Ok(v) => v,
            Err(e) => {
                println!("拼装失败：{e}");
                return;
            }
        };
        println!("拼出 {} 节", docs.len());
        for d in docs.iter().take(6) {
            println!(
                "  《{}》{} 字",
                d.title,
                plain_text(&d.html).chars().count()
            );
        }
    }

    #[test]
    fn read_every_azw3() {
        let dir = std::env::var("INSPACE_KF8_DIR").unwrap_or_default();
        if dir.is_empty() {
            return;
        }
        let files = collect(&dir);
        let (mut ok, mut failed) = (0usize, Vec::new());
        let mut total_chapters = 0usize;
        for (i, path) in files.iter().enumerate() {
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            match open(path) {
                Ok(book) => match chapter(path, 0) {
                    Ok(chapter) => {
                        ok += 1;
                        total_chapters += book.chapters.len();
                        if i < 6 || book.chapters.len() < 2 {
                            println!(
                                "OK   {} | 书名《{}》| {} 节 | 首节《{}》{} 字",
                                name,
                                book.title,
                                book.chapters.len(),
                                chapter.title,
                                plain_text(&chapter.html).chars().count()
                            );
                        }
                    }
                    Err(e) => failed.push((name, format!("首节：{e}"))),
                },
                Err(e) => failed.push((name, e)),
            }
        }
        println!(
            "== {} 本成功 / {} 本失败，共 {} 节",
            ok,
            failed.len(),
            total_chapters
        );
        for (name, why) in failed.iter().take(20) {
            println!("FAIL {} -> {}", name, why);
        }
    }

    /* 单本探针：INSPACE_EBOOK_PATH 指到哪本就试哪本，把 open()/chapter() 的真实错误原样打出来，
    省得从界面上的提示倒推是哪一道闸门拦住的。 */
    #[test]
    fn probe_one() {
        let path = std::env::var("INSPACE_EBOOK_PATH").unwrap_or_default();
        if path.is_empty() {
            return;
        }
        let p = std::path::Path::new(&path);
        let size = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        println!("probe {} ({} MB)", path, size / (1024 * 1024));
        match open(p) {
            Ok(book) => {
                println!("open OK: 《{}》 {} 节", book.title, book.chapters.len());
                let last = book.chapters.len().saturating_sub(1);
                for idx in [0usize, book.chapters.len() / 2, last] {
                    match chapter(p, idx) {
                        Ok(c) => println!(
                            "  ch{idx} 《{}》 {} 字",
                            c.title,
                            plain_text(&c.html).chars().count()
                        ),
                        Err(e) => println!("  ch{idx} ERR {e}"),
                    }
                }
            }
            Err(e) => println!("open ERR {e}"),
        }
    }
}
