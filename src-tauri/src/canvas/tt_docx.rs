//! 头条文章导出 Word（.docx）：给头条号后台「文档导入」用。
//!
//! 实测（探针文档导入头条后台）：文档导入认 Word 段落样式名「Code」（styleId=Code）为
//! 代码块，标准 Word 表格（w:tbl）原样保留为头条表格；其它样式名（HTML Preformatted /
//! Preformatted Text / Source Code / Code Block / Plain Text 等）都只当普通段落。
//!
//! 头条文档导入支持 doc/docx/pdf/txt，其中 docx 还原效果最好；导入只保留头条编辑器
//! 支持的格式（标题、正文、加粗/斜体/下划线/删除线、引用、有序/无序列表、代码块、表格、图片），
//! 颜色/底色/边框/字号都会被平台清洗掉，所以这里也只输出这些结构样式。
//!
//! 不引第三方 docx 库：按 OOXML 最小结构手写 zip 包（[Content_Types].xml / rels /
//! document.xml / styles.xml / numbering.xml / media 图片），用现成的 zip + image 依赖。

use base64::Engine;
use serde::Deserialize;

const XML_DECL: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const W_NS: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Run {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub code: bool,
    pub br: bool,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ListItem {
    pub runs: Vec<Run>,
}

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct TableCell {
    pub runs: Vec<Run>,
    /// 表头单元格（<th>）：导出时加粗 + 浅灰底
    pub header: bool,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Block {
    /// p / h1 / h2 / h3 / quote / ul / ol / pre / image / table
    pub kind: String,
    pub runs: Vec<Run>,
    pub items: Vec<ListItem>,
    /// table：按行组织的单元格
    pub rows: Vec<Vec<TableCell>>,
    /// 段落对齐：left / center / right
    pub align: String,
    pub indent: bool,
    /// 图片：data:image/...;base64,...
    pub src: String,
    pub alt: String,
    /// 图片宽度百分比 20-100
    pub width: Option<f64>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Document {
    pub blocks: Vec<Block>,
}

pub struct Built {
    pub bytes: Vec<u8>,
    pub images: usize,
}

fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\t' | '\n' | '\r' => out.push(c),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

fn run_xml(r: &Run) -> String {
    if r.br {
        return "<w:r><w:br/></w:r>".to_string();
    }
    if r.text.is_empty() {
        return String::new();
    }
    let mut rpr = String::new();
    if r.bold {
        rpr.push_str("<w:b/>");
    }
    if r.italic {
        rpr.push_str("<w:i/>");
    }
    if r.strike {
        rpr.push_str("<w:strike/>");
    }
    if r.underline {
        rpr.push_str(r#"<w:u w:val="single"/>"#);
    }
    if r.code {
        rpr.push_str(r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>"#);
    }
    let rpr = if rpr.is_empty() {
        String::new()
    } else {
        format!("<w:rPr>{rpr}</w:rPr>")
    };
    format!(
        "<w:r>{rpr}<w:t xml:space=\"preserve\">{}</w:t></w:r>",
        xml_escape(&r.text)
    )
}

fn runs_xml(runs: &[Run]) -> String {
    runs.iter().map(run_xml).collect::<Vec<_>>().join("")
}

/// Word 表格（<w:tbl>）：细边框、等宽列、首行表头加粗 + 浅灰底。
/// 头条「文档导入」对 Word 天然表格（w:tbl）是保留的，导入后就是头条编辑器里的表格。
fn table_xml(rows: &[Vec<TableCell>]) -> String {
    let cols = rows.iter().map(|r| r.len()).max().unwrap_or(0).max(1);
    let total_w: i64 = 9026; /* 与正文内容同宽（A4 减去左右页边距，twips） */
    let col_w = (total_w / cols as i64).max(400);
    let mut out = String::new();
    out.push_str(r#"<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/><w:tblBorders>"#);
    for side in ["top", "left", "bottom", "right", "insideH", "insideV"] {
        out.push_str(&format!(r#"<w:{side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>"#));
    }
    out.push_str(r#"</w:tblBorders><w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>"#);
    for _ in 0..cols {
        out.push_str(&format!(r#"<w:gridCol w:w="{col_w}"/>"#));
    }
    out.push_str("</w:tblGrid>");
    for row in rows {
        out.push_str("<w:tr>");
        for ci in 0..cols {
            let cell = row.get(ci);
            out.push_str("<w:tc><w:tcPr>");
            out.push_str(&format!(r#"<w:tcW w:w="{col_w}" w:type="dxa"/>"#));
            if cell.map(|c| c.header).unwrap_or(false) {
                out.push_str(r#"<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>"#);
            }
            out.push_str("</w:tcPr><w:p><w:pPr><w:spacing w:before=\"40\" w:after=\"40\" w:line=\"300\" w:lineRule=\"auto\"/></w:pPr>");
            if let Some(c) = cell {
                let mut runs = c.runs.clone();
                if c.header {
                    for r in runs.iter_mut() {
                        if !r.br {
                            r.bold = true;
                        }
                    }
                }
                out.push_str(&runs_xml(&runs));
            }
            out.push_str("</w:p></w:tc>");
        }
        out.push_str("</w:tr>");
    }
    out.push_str("</w:tbl>");
    out
}

fn jc_xml(align: &str) -> String {
    match align.trim().to_ascii_lowercase().as_str() {
        "center" => r#"<w:jc w:val="center"/>"#.to_string(),
        "right" => r#"<w:jc w:val="right"/>"#.to_string(),
        "justify" | "both" => r#"<w:jc w:val="both"/>"#.to_string(),
        _ => String::new(),
    }
}

struct ImageInfo {
    bytes: Vec<u8>,
    ext: &'static str,
    w: u32,
    h: u32,
}

/// 把 data URL 图片解出来并按需要压缩：超过 960 宽或 250KB 的转 JPEG（质量 78），
/// 让 docx 尽量落在头条「文档导入」常见的 2MB 上限内。解不开的图片直接跳过。
fn parse_image(data_url: &str) -> Option<ImageInfo> {
    let (meta, payload) = data_url.split_once(',')?;
    if !meta.starts_with("data:image/") || !meta.ends_with(";base64") {
        return None;
    }
    let subtype = meta
        .trim_start_matches("data:image/")
        .trim_end_matches(";base64")
        .to_ascii_lowercase();
    let raw = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .ok()?;
    if raw.is_empty() {
        return None;
    }
    let img = image::load_from_memory(&raw).ok()?;
    let (w0, h0) = (img.width(), img.height());
    if w0 == 0 || h0 == 0 {
        return None;
    }
    let need_jpeg = subtype != "jpeg" && subtype != "jpg";
    let big = w0 > 960 || raw.len() > 250_000;
    if !need_jpeg && !big {
        return Some(ImageInfo {
            bytes: raw,
            ext: "jpg",
            w: w0,
            h: h0,
        });
    }
    let max_w = 960u32;
    let (nw, nh) = if w0 > max_w {
        let nh = ((h0 as f64) * (max_w as f64) / (w0 as f64)).round().max(1.0) as u32;
        (max_w, nh)
    } else {
        (w0, h0)
    };
    let resized = if (nw, nh) != (w0, h0) {
        img.resize_exact(nw, nh, image::imageops::FilterType::CatmullRom)
    } else {
        img
    };
    let rgb = image::DynamicImage::ImageRgb8(resized.to_rgb8());
    let mut out = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 78);
    enc.encode_image(&rgb).ok()?;
    Some(ImageInfo {
        bytes: out,
        ext: "jpg",
        w: nw,
        h: nh,
    })
}

fn drawing_xml(rid: &str, doc_id: usize, name: &str, w_px: u32, h_px: u32, width_pct: f64) -> String {
    /* 页面内容宽约 9026 twips ≈ 5731000 EMU；图片宽度按 20-100% 取 */
    let content_w_emu: i64 = 5_731_000;
    let pct = width_pct.clamp(20.0, 100.0) / 100.0;
    let cx = ((content_w_emu as f64) * pct).round() as i64;
    let cy = ((cx as f64) * (h_px.max(1) as f64) / (w_px.max(1) as f64)).round() as i64;
    let cx = cx.max(1);
    let cy = cy.max(1);
    format!(
        r#"<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{doc_id}" name="图片 {doc_id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{doc_id}" name="{name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"#
    )
}

const STYLES_XML: &str = r##"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="300" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="260" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="34"/><w:szCs w:val="34"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="220" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="420" w:right="420"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="CCCCCC"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F7F7F7"/></w:pPr><w:rPr><w:color w:val="555555"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="420"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F5F5F5"/><w:spacing w:before="120" w:after="120" w:line="260" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style></w:styles>"##;

const NUMBERING_XML: &str = r##"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="420" w:hanging="420"/></w:pPr></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="420" w:hanging="420"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>"##;

pub fn build_docx(doc: &Document) -> Result<Built, String> {
    let mut body = String::new();
    let mut media: Vec<(String, ImageInfo)> = Vec::new();
    let mut image_count = 0usize;

    for b in &doc.blocks {
        let kind = b.kind.trim().to_ascii_lowercase();
        match kind.as_str() {
            "image" => {
                let Some(info) = parse_image(&b.src) else {
                    continue;
                };
                image_count += 1;
                let name = format!("image{}.{}", image_count, info.ext);
                let rid = format!("rIdImg{}", image_count);
                let pct = b.width.unwrap_or(100.0);
                let drawing = drawing_xml(&rid, image_count, &name, info.w, info.h, pct);
                let align = if b.align.trim().is_empty() { "center" } else { b.align.as_str() };
                let jc = jc_xml(align);
                body.push_str(&format!(
                    r#"<w:p><w:pPr><w:spacing w:before="120" w:after="120"/>{jc}</w:pPr>{drawing}</w:p>"#
                ));
                media.push((name, info));
            }
            "ul" | "ol" => {
                let num_id = if kind == "ol" { 1 } else { 2 };
                for item in &b.items {
                    body.push_str(&format!(
                        r#"<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="{num_id}"/></w:numPr></w:pPr>{}</w:p>"#,
                        runs_xml(&item.runs)
                    ));
                }
            }
            "table" => {
                if b.rows.is_empty() {
                    continue;
                }
                body.push_str(&table_xml(&b.rows));
                /* Word 里表格后紧跟表格会被合并成一张，强制插一个空段落隔开 */
                body.push_str(r#"<w:p><w:pPr><w:spacing w:before="0" w:after="120"/></w:pPr></w:p>"#);
            }
            "pre" => {
                body.push_str(&format!(
                    r#"<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr>{}</w:p>"#,
                    runs_xml(&b.runs)
                ));
            }
            "quote" => {
                let jc = jc_xml(&b.align);
                body.push_str(&format!(
                    r#"<w:p><w:pPr><w:pStyle w:val="Quote"/>{jc}</w:pPr>{}</w:p>"#,
                    runs_xml(&b.runs)
                ));
            }
            "h1" | "h2" | "h3" => {
                let style = match kind.as_str() {
                    "h1" => "Heading1",
                    "h2" => "Heading2",
                    _ => "Heading3",
                };
                let jc = jc_xml(&b.align);
                body.push_str(&format!(
                    r#"<w:p><w:pPr><w:pStyle w:val="{style}"/>{jc}</w:pPr>{}</w:p>"#,
                    runs_xml(&b.runs)
                ));
            }
            _ => {
                let jc = jc_xml(&b.align);
                let ind = if b.indent {
                    r#"<w:ind w:firstLine="420"/>"#
                } else {
                    ""
                };
                body.push_str(&format!(
                    r#"<w:p><w:pPr>{jc}{ind}</w:pPr>{}</w:p>"#,
                    runs_xml(&b.runs)
                ));
            }
        }
    }

    let document_xml = format!(
        r#"{XML_DECL}<w:document xmlns:w="{W_NS}" xmlns:r="{R_NS}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>"#
    );

    let content_types = format!(
        r#"{XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>"#
    );
    let root_rels = format!(
        r#"{XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#
    );
    let mut doc_rels = format!(
        r#"{XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>"#
    );
    for (i, (name, _)) in media.iter().enumerate() {
        let rid = format!("rIdImg{}", i + 1);
        doc_rels.push_str(&format!(
            r#"<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/{name}"/>"#
        ));
    }
    doc_rels.push_str("</Relationships>");

    let mut cursor = std::io::Cursor::new(Vec::new());
    {
        let mut zw = zip::ZipWriter::new(&mut cursor);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .unix_permissions(0o644);
        let put = |zw: &mut zip::ZipWriter<&mut std::io::Cursor<Vec<u8>>>, name: &str, bytes: &[u8]| -> Result<(), String> {
            zw.start_file(name, opts)
                .map_err(|e| format!("写入 docx 失败：{e}"))?;
            use std::io::Write;
            zw.write_all(bytes)
                .map_err(|e| format!("写入 docx 失败：{e}"))?;
            Ok(())
        };
        put(&mut zw, "[Content_Types].xml", content_types.as_bytes())?;
        put(&mut zw, "_rels/.rels", root_rels.as_bytes())?;
        put(&mut zw, "word/document.xml", document_xml.as_bytes())?;
        put(&mut zw, "word/styles.xml", STYLES_XML.as_bytes())?;
        put(&mut zw, "word/numbering.xml", NUMBERING_XML.as_bytes())?;
        put(&mut zw, "word/_rels/document.xml.rels", doc_rels.as_bytes())?;
        for (name, info) in &media {
            put(&mut zw, &format!("word/media/{name}"), &info.bytes)?;
        }
        zw.finish().map_err(|e| format!("写入 docx 失败：{e}"))?;
    }
    Ok(Built {
        bytes: cursor.into_inner(),
        images: image_count,
    })
}
