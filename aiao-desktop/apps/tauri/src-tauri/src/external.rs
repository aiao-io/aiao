//! 主窗口的新窗口与下载（ADESK-US-010 AC#6、AC#8）。
//!
//! 2026-12-14 的引擎矩阵自检在 macOS WKWebView 上实测：宿主不处理时，可信点击后的 `window.open`
//! 也返回 null，`<a download>` 被取消，外部链接、Safari「在浏览器中打开」和 Finder「下载文件」
//! 都静默失败。这里与 GitHub Desktop 一致：http(s) 链接交给系统默认浏览器，应用内不开新窗口；
//! 下载按引擎给出的建议名存进系统「下载」文件夹（重名时引擎自动加序号，不覆盖），结束后通知主窗口
//! 显示结果。其他协议（`about:`、`file:`、`javascript:`、自定义协议）的新窗口一律拒绝。

use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{Emitter, EventTarget, Manager, Runtime, Url, WebviewWindowBuilder};

/// 下载结束时发给主窗口的事件。
pub const DOWNLOAD_EVENT: &str = "desktop-download";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DownloadNotice {
    /// 落在「下载」文件夹里的文件名；引擎没有给出时为 `None`。
    pub name: Option<String>,
    pub saved: bool,
}

/// 只把带主机名、不带凭据的 http(s) 链接交给系统浏览器。
pub fn opens_in_browser(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|host| !host.is_empty())
        && url.username().is_empty()
        && url.password().is_none()
}

/// 记下每个下载的目标文件名：macOS 的结束事件拿不到路径，只能按地址对回开始时的名字。
#[derive(Default)]
struct Downloads(Mutex<HashMap<String, String>>);

impl Downloads {
    fn start(&self, url: &Url, destination: &Path) {
        if let Some(name) = destination.file_name() {
            let name = name.to_string_lossy().into_owned();
            self.0.lock().unwrap().insert(url.to_string(), name);
        }
    }

    fn finish(&self, url: &Url, path: Option<&Path>, success: bool) -> DownloadNotice {
        let started = self.0.lock().unwrap().remove(url.as_str());
        let reported = path
            .and_then(Path::file_name)
            .map(|name| name.to_string_lossy().into_owned());
        DownloadNotice {
            name: started.or(reported),
            saved: success,
        }
    }
}

/// 给主窗口装上新窗口与下载的处理。
pub fn attach<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    let downloads = Arc::new(Downloads::default());
    builder
        .on_new_window(|url, _| {
            if opens_in_browser(&url) {
                if let Err(error) = open_in_browser(url.as_str()) {
                    eprintln!("open link in the system browser: {error}");
                }
            }
            NewWindowResponse::Deny
        })
        .on_download(move |webview, event| match event {
            DownloadEvent::Requested { url, destination } => {
                // 「下载」文件夹不存在时 WebKit 直接写入失败（2026-12-14 在空白测试 HOME 实测），先建出来。
                if let Err(error) = prepare_destination(destination) {
                    eprintln!("prepare the download folder: {error}");
                    return false;
                }
                downloads.start(&url, destination);
                true
            }
            DownloadEvent::Finished { url, path, success } => {
                let notice = downloads.finish(&url, path.as_deref(), success);
                let target = EventTarget::webview_window(crate::MAIN_WINDOW);
                if let Err(error) = webview.emit_to(target, DOWNLOAD_EVENT, notice) {
                    eprintln!("report download result: {error}");
                }
                true
            }
            _ => true,
        })
}

/// 引擎给出的目标必须是绝对路径；只补建它所在的目录，不改文件名。
fn prepare_destination(destination: &Path) -> std::io::Result<()> {
    let parent = destination
        .parent()
        .filter(|parent| destination.is_absolute() && !parent.as_os_str().is_empty())
        .ok_or_else(|| {
            std::io::Error::other("The download destination is not an absolute file path")
        })?;
    std::fs::create_dir_all(parent)
}

#[cfg(target_os = "macos")]
fn open_in_browser(url: &str) -> Result<(), String> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSString, NSURL};

    let url =
        NSURL::URLWithString(&NSString::from_str(url)).ok_or("The link is not a valid URL")?;
    if NSWorkspace::sharedWorkspace().openURL(&url) {
        Ok(())
    } else {
        Err("The system could not open the link".into())
    }
}

#[cfg(windows)]
fn open_in_browser(url: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (verb, file) = (wide("open"), wide(url));
    // SAFETY: 两个缓冲区都以 0 结尾，并在调用期间存活。
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    // ShellExecuteW 以大于 32 的返回值表示成功。
    if result as isize > 32 {
        Ok(())
    } else {
        Err(format!("ShellExecuteW failed ({})", result as isize))
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
fn open_in_browser(_: &str) -> Result<(), String> {
    Err("Opening links is only supported on macOS and Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        value.parse().unwrap()
    }

    #[test]
    fn only_plain_web_links_leave_the_app() {
        assert!(opens_in_browser(&url("https://github.com/desktop/desktop")));
        assert!(opens_in_browser(&url("http://example.com/path?q=1")));
        for refused in [
            "about:blank",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "tauri://localhost/index.html",
            "mailto:someone@example.com",
            "https://user:secret@example.com/",
            "https://user@example.com/",
        ] {
            assert!(!opens_in_browser(&url(refused)), "{refused}");
        }
    }

    #[test]
    fn names_the_finished_download_from_the_requested_destination() {
        let downloads = Downloads::default();
        let blob = url("blob:tauri://localhost/5f0c0b1e-2f9a-4c55-9a63-2d1d6f4c7a10");
        downloads.start(&blob, Path::new("/Users/me/Downloads/Report (1).pdf"));
        assert_eq!(
            downloads.finish(&blob, None, true),
            DownloadNotice {
                name: Some("Report (1).pdf".into()),
                saved: true
            }
        );
        assert_eq!(
            downloads.finish(&blob, None, true).name,
            None,
            "a finished download is forgotten"
        );
    }

    #[test]
    fn creates_a_missing_downloads_folder_but_rejects_relative_targets() {
        let home = tempfile::tempdir().unwrap();
        let target = home.path().join("Downloads/report.pdf");
        prepare_destination(&target).unwrap();
        assert!(home.path().join("Downloads").is_dir());
        assert!(
            !target.exists(),
            "only the folder is created; the engine writes the file"
        );
        assert!(prepare_destination(Path::new("report.pdf")).is_err());
    }

    #[test]
    fn falls_back_to_the_reported_path_and_keeps_failures() {
        let downloads = Downloads::default();
        let link = url("https://example.com/archive.zip");
        assert_eq!(
            downloads.finish(
                &link,
                Some(Path::new("C:/Users/me/Downloads/archive.zip")),
                false
            ),
            DownloadNotice {
                name: Some("archive.zip".into()),
                saved: false
            }
        );
        assert_eq!(
            downloads.finish(&link, None, false),
            DownloadNotice {
                name: None,
                saved: false
            }
        );
    }
}
