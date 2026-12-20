//! 把文章正文写进系统剪贴板：同时写 CF_HTML（带 StartFragment/EndFragment 偏移）
//! 和 CF_UNICODETEXT 纯文本。
//!
//! 为什么不让前端 execCommand('copy')：WebView2 里它可能返回 true，但剪贴板什么都没写
//! （没有写权限/焦点切换/选区落在离屏节点上时都会这样），导出按钮提示「已复制」，
//! 用户去头条后台粘贴却是空的。这里直接调 Windows 剪贴板接口，结果确定、可报错。

/// 写剪贴板：html 是清洗后的正文片段（可含内联 data:image 图片），text 是纯文本兜底。
#[tauri::command]
pub fn clipboard_write_html(html: String, text: String) -> Result<(), String> {
    let html = html.trim();
    if html.is_empty() {
        return Err("没有可复制的正文".into());
    }
    #[cfg(windows)]
    {
        win::write(html, &text)
    }
    #[cfg(not(windows))]
    {
        let _ = text;
        Err("当前系统暂不支持直接写入系统剪贴板".into())
    }
}

/// 构造 Windows CF_HTML 数据。
/// 头部四组偏移必须用固定 10 位十进制，且按 UTF-8 字节数计；html 片段放进
/// StartFragment/EndFragment 标记之间，编辑器（头条/微信后台）读 text/html 时取这段。
fn cf_html_bytes(html: &str) -> Vec<u8> {
    const VERSION: &str = "Version:0.9\r\n";
    const PREFIX: &str = "<html><body>\r\n<!--StartFragment-->";
    const SUFFIX: &str = "<!--EndFragment-->\r\n</body></html>";
    const START_HTML: &str = "StartHTML:0000000000\r\n";
    const END_HTML: &str = "EndHTML:0000000000\r\n";
    const START_FRAG: &str = "StartFragment:0000000000\r\n";
    const END_FRAG: &str = "EndFragment:0000000000\r\n";

    let header_len = VERSION.len() + START_HTML.len() + END_HTML.len() + START_FRAG.len() + END_FRAG.len();
    let start_html = header_len;
    let start_frag = start_html + PREFIX.len();
    let end_frag = start_frag + html.len();
    let end_html = end_frag + SUFFIX.len();
    let header = format!(
        "{VERSION}StartHTML:{start_html:010}\r\nEndHTML:{end_html:010}\r\nStartFragment:{start_frag:010}\r\nEndFragment:{end_frag:010}\r\n"
    );

    let mut out = Vec::with_capacity(end_html + 1);
    out.extend_from_slice(header.as_bytes());
    out.extend_from_slice(PREFIX.as_bytes());
    out.extend_from_slice(html.as_bytes());
    out.extend_from_slice(SUFFIX.as_bytes());
    out.push(0);
    out
}

#[cfg(windows)]
mod win {
    use super::cf_html_bytes;
    use windows::Win32::Foundation::{GlobalFree, HANDLE};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Ole::CF_UNICODETEXT;
    use windows::core::w;

    /// 分配一块全局内存并交给剪贴板（成功后内存归系统管，不能再 GlobalFree）。
    fn set_clipboard_bytes(format: u32, bytes: &[u8]) -> Result<(), String> {
        unsafe {
            let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes.len())
                .map_err(|e| format!("分配剪贴板内存失败：{e}"))?;
            let ptr = GlobalLock(hmem);
            if ptr.is_null() {
                let _ = GlobalFree(Some(hmem));
                return Err("锁定剪贴板内存失败".into());
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr as *mut u8, bytes.len());
            let _ = GlobalUnlock(hmem);
            match SetClipboardData(format, Some(HANDLE(hmem.0))) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let _ = GlobalFree(Some(hmem));
                    Err(format!("写入剪贴板失败：{e}"))
                }
            }
        }
    }

    pub fn write(html: &str, text: &str) -> Result<(), String> {
        let html_bytes = cf_html_bytes(html);
        let mut wide: Vec<u16> = text.encode_utf16().collect();
        wide.push(0);
        let text_bytes: Vec<u8> = wide.iter().flat_map(|u| u.to_le_bytes()).collect();

        unsafe {
            OpenClipboard(None).map_err(|e| format!("打开剪贴板失败：{e}"))?;
            let res = (|| -> Result<(), String> {
                EmptyClipboard().map_err(|e| format!("清空剪贴板失败：{e}"))?;
                let fmt = RegisterClipboardFormatW(w!("HTML Format"));
                if fmt != 0 {
                    set_clipboard_bytes(fmt, &html_bytes)?;
                }
                set_clipboard_bytes(CF_UNICODETEXT.0 as u32, &text_bytes)?;
                Ok(())
            })();
            let _ = CloseClipboard();
            res
        }
    }
}
