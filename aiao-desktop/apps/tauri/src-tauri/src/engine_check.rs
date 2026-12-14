//! 安装版的引擎矩阵自检（ADESK-US-010 AC#8）。
//!
//! 设置 [`REPORT_ENV`] 才开启：宿主在 main 窗口第一次加载完成后注入 `engine_check.js`，
//! 页面逐项探测 WebView 引擎能力，再经 `desktop_engine_check_report` 交回结果；宿主补上
//! WebView 版本、激活方式与下载是否落盘，写成 JSON 后退出。被探测的是安装包里同一个页面、
//! 同一份 CSP 与跨源隔离响应头，产品路径本身不因自检改变。
//!
//! 两个自检命令不在随包发布的 capability 里：只有自检模式在运行时追加一条只授权这两个命令的
//! capability（[`grant`]），普通启动时页面调用会被 ACL 拒绝。
//!
//! 配置写错（相对路径、目录不存在、报告文件已存在、激活方式不认识）在建窗前就以
//! [`CONFIG_EXIT_CODE`] 退出，不当成「没开自检」放过去。

use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, Runtime, Webview, WebviewWindow};

use aiao_rxdb_tauri::commands::DesktopHost;

/// 报告 JSON 的绝对路径；它的存在即自检开关。
pub const REPORT_ENV: &str = "AIAO_DESKTOP_ENGINE_CHECK_REPORT";

/// 需要用户激活的探针怎样拿到点击：`native`（仅 macOS，进程内合成系统鼠标事件）、
/// `manual`（等人点击页面上的按钮）或 `none`（跳过这些探针）。
pub const ACTIVATION_ENV: &str = "AIAO_DESKTOP_ENGINE_CHECK_ACTIVATION";

/// 环境变量配错时的退出码，与报告结论的 0/1/2 不重叠。
pub const CONFIG_EXIT_CODE: i32 = 3;

/// 运行时追加的 capability 只授权这两个命令。
pub const PERMISSIONS: [&str; 2] = [
    "allow-desktop-engine-check-report",
    "allow-desktop-engine-check-activate",
];

const CAPABILITY: &str = "engine-check";
const PROBE_SCRIPT: &str = include_str!("engine_check.js");
const REPORT_SCHEMA: u32 = 1;
const DOWNLOAD_PROBE: &str = "download.anchor";

/// 页面一直不上报时的兜底时限；人工点击模式下每个手势最多等 120 秒。
const WATCHDOG: Duration = Duration::from_secs(600);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Activation {
    Native,
    Manual,
    None,
}

impl Activation {
    fn as_str(self) -> &'static str {
        match self {
            Self::Native => "native",
            Self::Manual => "manual",
            Self::None => "none",
        }
    }

    fn parse(value: Option<&str>) -> Result<Self, String> {
        match value {
            None if cfg!(target_os = "macos") => Ok(Self::Native),
            None | Some("none") => Ok(Self::None),
            Some("native") if cfg!(target_os = "macos") => Ok(Self::Native),
            Some("native") => Err(format!(
                "{ACTIVATION_ENV}=native is only implemented on macOS; use manual or none"
            )),
            Some("manual") => Ok(Self::Manual),
            Some(other) => Err(format!(
                "{ACTIVATION_ENV} must be native, manual or none, got {other:?}"
            )),
        }
    }
}

pub struct EngineCheck {
    report: PathBuf,
    activation: Activation,
    injected: AtomicBool,
    finished: AtomicBool,
    /// 页面每跑一项前交来的进度与序号；看门狗超时时据此写出已完成的探针和卡住的那一项。
    checkpoint: Mutex<(u64, Option<Value>)>,
}

/// 从环境变量读出自检计划；没设报告路径时返回 `None`（正常启动）。
pub fn plan_from_env() -> Result<Option<EngineCheck>, String> {
    let report = std::env::var_os(REPORT_ENV).map(PathBuf::from);
    let activation = match std::env::var(ACTIVATION_ENV) {
        Ok(value) => Some(value),
        Err(std::env::VarError::NotPresent) => None,
        Err(std::env::VarError::NotUnicode(_)) => {
            return Err(format!("{ACTIVATION_ENV} is not valid UTF-8"))
        }
    };
    plan(report, activation.as_deref())
}

fn plan(report: Option<PathBuf>, activation: Option<&str>) -> Result<Option<EngineCheck>, String> {
    let Some(report) = report else {
        return match activation {
            Some(_) => Err(format!("{ACTIVATION_ENV} is set but {REPORT_ENV} is not")),
            None => Ok(None),
        };
    };
    if report.as_os_str().is_empty() || !report.is_absolute() {
        return Err(format!("{REPORT_ENV} must be an absolute path"));
    }
    if !report.parent().is_some_and(Path::is_dir) {
        return Err(format!("The directory of {REPORT_ENV} must already exist"));
    }
    if report.exists() {
        return Err(format!(
            "{REPORT_ENV} must name a file that does not exist yet"
        ));
    }
    Ok(Some(EngineCheck {
        report,
        activation: Activation::parse(activation)?,
        injected: AtomicBool::new(false),
        finished: AtomicBool::new(false),
        checkpoint: Mutex::new((0, None)),
    }))
}

impl EngineCheck {
    /// main 窗口第一次加载完成时注入探针；之后的导航不再重复注入。
    pub fn inject<R: Runtime>(&self, webview: &Webview<R>) {
        if self.injected.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Err(error) = webview.eval(PROBE_SCRIPT) {
            let report = json!({ "status": "failed", "error": format!("inject probe: {error}") });
            self.finish(webview.app_handle(), report, 1);
        }
    }

    /// 记下页面进度。进度带 `mayBlockMs` 时，这一项可能把页面主线程整个卡住（WebKit 的系统粘贴确认），
    /// 页面就再也交不出报告：到时仍没有新进度，由宿主把这一项记为卡住、其余未跑的记为 `not-run` 并收尾。
    fn record<R: Runtime>(&self, app: &AppHandle<R>, progress: Value) {
        let limit = progress["mayBlockMs"].as_u64();
        let generation = {
            let mut checkpoint = self.checkpoint.lock().unwrap();
            checkpoint.0 += 1;
            checkpoint.1 = Some(progress);
            checkpoint.0
        };
        let Some(limit) = limit else {
            return;
        };
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(limit));
            let Some(check) = app.try_state::<EngineCheck>() else {
                return;
            };
            let stalled = {
                let checkpoint = check.checkpoint.lock().unwrap();
                (checkpoint.0 == generation)
                    .then(|| checkpoint.1.clone())
                    .flatten()
            };
            if let Some(progress) = stalled {
                let mut report = blocked(progress);
                apply_download(&mut report, app.path().download_dir().ok().as_deref());
                check.finish(&app, report, 0);
            }
        });
    }

    /// 写报告并结束进程；只生效一次。
    fn finish<R: Runtime>(&self, app: &AppHandle<R>, mut report: Value, code: i32) {
        if self.finished.swap(true, Ordering::SeqCst) {
            return;
        }
        report["schema"] = json!(REPORT_SCHEMA);
        report["activation"] = json!(self.activation.as_str());
        report["host"] = json!({
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "webviewVersion": tauri::webview_version().ok(),
            "tauriVersion": tauri::VERSION,
            "appVersion": app.package_info().version.to_string(),
            "productName": app.package_info().name,
            "identifier": app.config().identifier,
        });
        let code = match write_report(&self.report, &report) {
            Ok(()) => code,
            Err(error) => {
                eprintln!("write engine check report: {error}");
                1
            }
        };
        if let Some(host) = app.try_state::<DesktopHost>() {
            host.close_all();
        }
        std::process::exit(code);
    }
}

fn write_report(path: &Path, report: &Value) -> std::io::Result<()> {
    let partial = path.with_extension("partial");
    let mut file = std::fs::File::create(&partial)?;
    file.write_all(&serde_json::to_vec_pretty(report)?)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    std::fs::rename(&partial, path)
}

/// 只给 main 窗口追加自检命令的授权；随包发布的 capability 不变。
pub fn grant<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let capability = PERMISSIONS.iter().fold(
        CapabilityBuilder::new(CAPABILITY)
            .window(crate::MAIN_WINDOW)
            .local(true),
        |capability, permission| capability.permission(*permission),
    );
    app.add_capability(capability)
}

/// 页面迟迟不上报时写一份 `timedOut` 报告并以 2 退出，免得自检挂成一次超时。
pub fn spawn_watchdog<R: Runtime>(app: AppHandle<R>) {
    std::thread::spawn(move || {
        std::thread::sleep(WATCHDOG);
        if let Some(check) = app.try_state::<EngineCheck>() {
            let progress = check.checkpoint.lock().unwrap().1.take();
            check.finish(&app, timed_out(progress), 2);
        }
    });
}

/// 超时报告保留最后一次进度（已完成的探针与正在跑的那一项），状态改为 `timedOut`。
fn timed_out(progress: Option<Value>) -> Value {
    let mut report = progress
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    report["status"] = json!("timedOut");
    report
}

/// 页面卡在可能阻塞的一项上：这一项记为宿主观察到的阻塞，排在它后面、页面声明过的项记为未运行。
fn blocked(progress: Value) -> Value {
    let mut report = progress;
    let stuck = report["running"].as_str().map(str::to_owned);
    let pending: Vec<String> = report["pending"]
        .as_array()
        .map(|ids| {
            ids.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let after = report["mayBlockMs"].clone();
    if !report["probes"].is_array() {
        report["probes"] = json!([]);
    }
    let probes = report["probes"].as_array_mut().unwrap();
    if let Some(id) = stuck {
        probes.push(json!({
            "id": id,
            "status": "unsupported",
            "detail": { "pageBlocked": true, "observedBy": "host", "afterMs": after }
        }));
    }
    for id in pending {
        probes.push(json!({
            "id": id,
            "status": "not-run",
            "detail": { "reason": "the page was still blocked by an earlier probe" }
        }));
    }
    if let Some(fields) = report.as_object_mut() {
        for key in ["running", "pending", "mayBlockMs"] {
            fields.remove(key);
        }
    }
    report["status"] = json!("completed");
    report["finalizedBy"] = json!("host");
    report
}

fn download_name(report: &Value) -> Option<&str> {
    let name = report.pointer("/download/name")?.as_str()?;
    let valid = name.starts_with("aiao-engine-check-")
        && name.ends_with(".txt")
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    valid.then_some(name)
}

/// 页面看不到 `<a download>` 是否真的落盘：宿主到下载目录核对，记入同一条探针后删掉文件。
fn apply_download(report: &mut Value, downloads: Option<&Path>) {
    let saved = download_name(report)
        .zip(downloads)
        .map(|(name, directory)| directory.join(name))
        .filter(|path| path.is_file());
    if let Some(path) = &saved {
        let _ = std::fs::remove_file(path);
    }
    let Some(probes) = report.get_mut("probes").and_then(Value::as_array_mut) else {
        return;
    };
    for probe in probes
        .iter_mut()
        .filter(|probe| probe["id"] == DOWNLOAD_PROBE)
    {
        probe["status"] = json!(if saved.is_some() {
            "supported"
        } else {
            "unsupported"
        });
        probe["detail"]["saved"] = json!(saved.is_some());
        probe["detail"]["checkedDownloadsFolder"] = json!(downloads.is_some());
    }
}

#[tauri::command]
pub(crate) async fn desktop_engine_check_report(
    report: Value,
    app: AppHandle,
) -> Result<(), String> {
    let check = app
        .try_state::<EngineCheck>()
        .ok_or("The engine check is not running")?;
    if report["status"] == "running" {
        check.record(&app, report);
        return Ok(());
    }
    let mut report = report;
    let code = if report["status"] == "completed" {
        0
    } else {
        1
    };
    apply_download(&mut report, app.path().download_dir().ok().as_deref());
    check.finish(&app, report, code);
    Ok(())
}

/// 不带坐标时只返回激活方式；带坐标且为 `native` 时在该 CSS 坐标合成一次系统鼠标点击。
#[tauri::command]
pub(crate) async fn desktop_engine_check_activate(
    x: Option<f64>,
    y: Option<f64>,
    window: WebviewWindow,
    app: AppHandle,
) -> Result<&'static str, String> {
    let activation = app
        .try_state::<EngineCheck>()
        .ok_or("The engine check is not running")?
        .activation;
    if let (Activation::Native, Some(x), Some(y)) = (activation, x, y) {
        native_click(&window, x, y)?;
    }
    Ok(activation.as_str())
}

#[cfg(target_os = "macos")]
fn native_click(window: &WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    window.set_focus().map_err(|error| error.to_string())?;
    window
        .with_webview(move |webview| {
            // SAFETY: Tauri 在主线程调用这个闭包，inner() 是 main 窗口当前的 WKWebView。
            unsafe { click_view(webview.inner().cast(), x, y) }
        })
        .map_err(|error| error.to_string())
}

/// 把 CSS 坐标换成窗口坐标，直接交给 WKWebView 一次左键按下与抬起。
#[cfg(target_os = "macos")]
unsafe fn click_view(view: *mut objc2_app_kit::NSView, x: f64, y: f64) {
    use objc2_app_kit::{NSEvent, NSEventModifierFlags, NSEventType};
    use objc2_foundation::{NSPoint, NSProcessInfo};

    let Some(view) = (unsafe { view.as_ref() }) else {
        return;
    };
    let Some(window) = view.window() else {
        return;
    };
    let height = view.bounds().size.height;
    let local = NSPoint::new(x, if view.isFlipped() { y } else { height - y });
    let point = view.convertPoint_toView(local, None);
    let time = NSProcessInfo::processInfo().systemUptime();
    for (kind, pressure) in [
        (NSEventType::LeftMouseDown, 1.0),
        (NSEventType::LeftMouseUp, 0.0),
    ] {
        let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
            kind,
            point,
            NSEventModifierFlags::empty(),
            time,
            window.windowNumber(),
            None,
            0,
            1,
            pressure,
        );
        match (event, kind) {
            (Some(event), NSEventType::LeftMouseDown) => view.mouseDown(&event),
            (Some(event), _) => view.mouseUp(&event),
            (None, _) => return,
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn native_click(_: &WebviewWindow, _: f64, _: f64) -> Result<(), String> {
    Err("Native activation is only implemented on macOS".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_off_without_a_report_path_and_rejects_a_stray_activation() {
        assert!(plan(None, None).unwrap().is_none());
        assert!(plan(None, Some("manual"))
            .err()
            .unwrap()
            .contains(REPORT_ENV));
    }

    #[test]
    fn rejects_report_paths_that_cannot_be_written_safely() {
        let directory = tempfile::tempdir().unwrap();
        let relative = PathBuf::from("report.json");
        assert!(plan(Some(relative), None).is_err());
        let missing = directory.path().join("missing/report.json");
        assert!(plan(Some(missing), None).is_err());
        let existing = directory.path().join("report.json");
        std::fs::write(&existing, b"{}").unwrap();
        assert!(plan(Some(existing), None).is_err());
        let fresh = directory.path().join("fresh.json");
        let check = plan(Some(fresh.clone()), Some("manual")).unwrap().unwrap();
        assert_eq!(check.report, fresh);
        assert_eq!(check.activation, Activation::Manual);
    }

    #[test]
    fn parses_activation_per_platform() {
        assert_eq!(Activation::parse(Some("none")).unwrap(), Activation::None);
        assert_eq!(
            Activation::parse(Some("manual")).unwrap(),
            Activation::Manual
        );
        assert!(Activation::parse(Some("robot")).is_err());
        if cfg!(target_os = "macos") {
            assert_eq!(Activation::parse(None).unwrap(), Activation::Native);
            assert_eq!(
                Activation::parse(Some("native")).unwrap(),
                Activation::Native
            );
        } else {
            assert_eq!(Activation::parse(None).unwrap(), Activation::None);
            assert!(Activation::parse(Some("native")).is_err());
        }
    }

    #[test]
    fn a_timeout_keeps_the_last_progress() {
        assert_eq!(timed_out(None), json!({ "status": "timedOut" }));
        let progress = json!({ "status": "running", "running": "blob.fetch", "probes": [{ "id": "env.page" }] });
        let report = timed_out(Some(progress));
        assert_eq!(report["status"], "timedOut");
        assert_eq!(report["running"], "blob.fetch");
        assert_eq!(report["probes"][0]["id"], "env.page");
        assert_eq!(
            timed_out(Some(json!("noise"))),
            json!({ "status": "timedOut" })
        );
    }

    #[test]
    fn a_blocked_page_is_finalized_by_the_host() {
        let progress = json!({
            "status": "running",
            "running": "clipboard.read.activation",
            "pending": ["clipboard.read.noActivation"],
            "mayBlockMs": 20000,
            "download": { "name": "aiao-engine-check-abc.txt" },
            "probes": [{ "id": "env.page", "status": "info" }]
        });
        let report = blocked(progress);
        assert_eq!(report["status"], "completed");
        assert_eq!(report["finalizedBy"], "host");
        assert_eq!(report["probes"].as_array().unwrap().len(), 3);
        assert_eq!(report["probes"][1]["id"], "clipboard.read.activation");
        assert_eq!(report["probes"][1]["status"], "unsupported");
        assert_eq!(report["probes"][1]["detail"]["pageBlocked"], true);
        assert_eq!(report["probes"][1]["detail"]["afterMs"], 20000);
        assert_eq!(report["probes"][2]["id"], "clipboard.read.noActivation");
        assert_eq!(report["probes"][2]["status"], "not-run");
        assert_eq!(report["download"]["name"], "aiao-engine-check-abc.txt");
        for key in ["running", "pending", "mayBlockMs"] {
            assert!(report.get(key).is_none(), "{key}");
        }
    }

    #[test]
    fn writes_the_report_in_one_step() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("report.json");
        write_report(&path, &json!({ "status": "completed" })).unwrap();
        let written: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(written["status"], "completed");
        assert!(!path.with_extension("partial").exists());
    }

    #[test]
    fn records_whether_the_anchor_download_reached_the_downloads_folder() {
        let downloads = tempfile::tempdir().unwrap();
        let report = |name: &str| {
            json!({
                "download": { "name": name },
                "probes": [{ "id": DOWNLOAD_PROBE, "status": "info", "detail": { "name": name } }]
            })
        };

        let mut missing = report("aiao-engine-check-abc.txt");
        apply_download(&mut missing, Some(downloads.path()));
        assert_eq!(missing["probes"][0]["status"], "unsupported");
        assert_eq!(missing["probes"][0]["detail"]["saved"], false);

        let saved_path = downloads.path().join("aiao-engine-check-abc.txt");
        std::fs::write(&saved_path, b"engine").unwrap();
        let mut saved = report("aiao-engine-check-abc.txt");
        apply_download(&mut saved, Some(downloads.path()));
        assert_eq!(saved["probes"][0]["status"], "supported");
        assert_eq!(saved["probes"][0]["detail"]["saved"], true);
        assert!(
            !saved_path.exists(),
            "the probe file is removed after the check"
        );

        let outside = downloads.path().join("keep.txt");
        std::fs::write(&outside, b"user").unwrap();
        let mut escaped = report("../keep.txt");
        apply_download(&mut escaped, Some(downloads.path()));
        assert_eq!(escaped["probes"][0]["detail"]["saved"], false);
        assert!(
            outside.exists(),
            "names outside the probe pattern are never touched"
        );
    }
}
