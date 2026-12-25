//! 逻辑数据库名 → 应用作用域内的物理路径。
//!
//! 对应 `packages/rx-adapter-sqlite-core/src/desktop/desktop-storage.ts` 的
//! `assertValidDesktopDatabaseName` 与 Electron 侧 `desktop-sqlite-bridge.ts` 的目录解析。
//!
//! renderer 传来的永远是**逻辑名**，物理根目录由 host 自己决定并且不回传（AC#4）：
//! renderer 拿到物理根目录等于拿到了额外的文件系统情报，而它并不需要这份情报就能工作。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use super::error::{ErrorCode, HostError, HostResult};

/// 数据库文件所在的子目录名。
///
/// **不能叫 `databases`**：US-207 踩过这个坑——Chromium 把同名目录当作 WebSQL 的地盘，
/// 会静默删除其中没有登记在案的文件。换个名字就完全绕开了这套回收逻辑。
pub const DATABASE_DIRECTORY: &str = "rx-data";

/// 文件内容所在的子目录名（US-505）。
///
/// 与 Electron 侧 `desktop-file-bridge.ts` 的 `DESKTOP_STORAGE_DIRECTORY` 逐字相同：
/// 两个桌面宿主写出的数据目录布局必须一致，否则同一份备份换个宿主恢复就找不到文件。
/// 它与 [`DATABASE_DIRECTORY`] 并列在应用数据目录下——同一个备份域，正是 US-505 的全部要点。
pub const STORAGE_DIRECTORY: &str = "rx-files";

/// 改名前（0.0.29 及更早）的宿主写下的目录名，与现名一一对应。
///
/// 旧名只用于 [`upgrade_legacy_directories`] 认出上一代的布局，新写入一律用现名。
/// 可删除条件：确认不再有用户从 0.0.29 及更早版本直接升级——即每一份装机都至少经过一次带本迁移的版本。
const LEGACY_DIRECTORIES: [(&str, &str); 2] = [("rxdb-data", DATABASE_DIRECTORY), ("rxdb-files", STORAGE_DIRECTORY)];

const DATABASE_NAME_MAX_LENGTH: usize = 128;

fn is_leading_character(character: char) -> bool {
    character.is_ascii_alphanumeric()
}

fn is_trailing_character(character: char) -> bool {
    character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '@' | '-')
}

/// Windows 保留设备名——白名单唯一挡不住的一类名字。
///
/// `CON`、`NUL`、`COM1` 这些在 Win32 命名空间里指向字符设备而不是文件，`CreateFile` 会连上设备本身。
/// 它们全都匹配 `^[A-Za-z0-9][A-Za-z0-9._@-]*$`，于是在 Windows 上失败点被推迟到 `open`，
/// 报出来的是 `open_failed` 这类含糊错误——而不是调用方能理解、且三平台一致的 `invalid_database_name`。
///
/// 匹配的是**第一个 `.` 之前**的部分：`CON.sqlite3` 与 `CON` 在 Windows 上是同一个设备。
/// 大小写不敏感。`COM0`/`LPT0` 不在其列（Windows 只保留 1–9），上标数字变体（`COM¹`）
/// 本就落在 ASCII 白名单之外。与 TS 侧 `desktop-storage.ts` 的
/// `WINDOWS_RESERVED_DEVICE_NAME_PATTERN`、`desktop-host-protocol.ts` 的
/// `RESERVED_SEGMENT_BASE_NAMES` 同义。
///
/// 入参既可以是逻辑库名，也可以是一个文件路径分段：两处的判据完全相同，
/// 各写一份只会让它们在下一次修订时分叉。
pub fn is_windows_reserved_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().as_bytes();
    if [&b"CON"[..], b"PRN", b"AUX", b"NUL"].iter().any(|reserved| stem.eq_ignore_ascii_case(reserved)) {
        return true;
    }
    stem.len() == 4
        && matches!(stem[3], b'1'..=b'9')
        && (stem[..3].eq_ignore_ascii_case(b"COM") || stem[..3].eq_ignore_ascii_case(b"LPT"))
}

/// 校验逻辑数据库名，等价于 TS 侧的 `/^[A-Za-z0-9][A-Za-z0-9._@-]*$/` 加 128 字符上限。
///
/// 允许集是白名单而非黑名单：字符集里没有 `/`、`\`、`:`，也不允许以 `.` 开头，
/// 于是 `..`、绝对路径、盘符、`~` 展开、URL scheme 全部落在集合外，不需要逐一枚举攻击形态。
/// `@` 必须在集合内：AiaoRX 的本地库名恒为 `<dbName>@<RX_DB_NAME_SUFFIX>`。
/// [`is_windows_reserved_device_name`] 是唯一必须补的黑名单——那类名字合法却不指向文件。
pub fn validate_database_name(database_name: &str) -> HostResult<()> {
    let invalid = |message: String| HostError::new(ErrorCode::InvalidDatabaseName, message);
    if database_name.chars().count() > DATABASE_NAME_MAX_LENGTH {
        return Err(invalid(format!(
            "database name exceeds {DATABASE_NAME_MAX_LENGTH} characters"
        )));
    }
    let mut characters = database_name.chars();
    let leading = characters.next().filter(|character| is_leading_character(*character));
    if leading.is_none() || !characters.all(is_trailing_character) {
        return Err(invalid(format!(
            "database name {database_name:?} must match ^[A-Za-z0-9][A-Za-z0-9._@-]*$; \
             it is an app-scoped logical name, not a path"
        )));
    }
    if is_windows_reserved_device_name(database_name) {
        return Err(invalid(format!(
            "database name {database_name:?} is a reserved Windows device name; \
             it would open a character device instead of a file"
        )));
    }
    Ok(())
}

/// 消息里只有目录的逻辑名：物理根目录不回传（AC#4），`io::Error` 自己也不带路径。
fn directory_error(error: std::io::Error) -> HostError {
    let code = if error.kind() == std::io::ErrorKind::PermissionDenied {
        ErrorCode::PermissionDenied
    } else {
        ErrorCode::OpenFailed
    };
    HostError::new(code, format!("failed to prepare the {DATABASE_DIRECTORY} directory: {error}"))
}

/// 解析出数据库文件的物理路径，必要时创建 `<app_data_dir>/rx-data/`。
///
/// **先校验库名再建目录**：顺序反过来的话，一个非法名字也会先把目录建出来，
/// 于是一次注定失败的连接在磁盘上留下痕迹。
///
/// # 参数
/// - `app_data_dir` —— 应用作用域的根目录（Tauri 下是 `app.path().app_data_dir()`，
///   stdio 测试二进制下是 `argv[1]` 指定的临时目录）
/// - `database_name` —— renderer 传来的逻辑名
pub fn resolve_database_path(app_data_dir: &Path, database_name: &str) -> HostResult<PathBuf> {
    let file_path = database_path(app_data_dir, database_name)?;
    fs::create_dir_all(app_data_dir.join(DATABASE_DIRECTORY)).map_err(directory_error)?;
    Ok(file_path)
}

/// 数据库文件的物理路径，只算不建：删库（US-042）不该为一个本就不在的库建出 `rx-data/`。
///
/// 库名同样先过 [`validate_database_name`]，与 [`resolve_database_path`] 是同一道信任边界。
pub fn database_path(app_data_dir: &Path, database_name: &str) -> HostResult<PathBuf> {
    validate_database_name(database_name)?;
    Ok(app_data_dir.join(DATABASE_DIRECTORY).join(database_name))
}

/// 一个旧目录要做的事，参数是（旧名，现名）。
#[derive(Clone, Copy)]
enum LegacyDirectoryStep {
    /// 只有旧名：改名成现名。
    Rename(&'static str, &'static str),
    /// 现名已在而旧名是空目录：删掉旧名。
    RemoveEmpty(&'static str, &'static str),
}

/// 在打开任何库之前，把改名前的目录布局升级成现名。
///
/// 旧目录升级规则（Tauri `rust/src/paths.rs` 与 Electron `desktop-legacy-directories.ts` 逐字相同）：
/// 1. 只有旧名：同级 rename 成现名（同一文件系统，原子）；
/// 2. 只有现名，或两者都没有：什么都不做（幂等）；
/// 3. 两者都在且旧名是空目录：删掉空的旧目录（它不承载任何数据）；
/// 4. 两者都在且旧名非空：拒绝启动并报告，交人工处理，不择一；
/// 5. rename 或删除失败（如 Windows 上目录被占用）：原样报错，不降级成复制；
/// 6. 旧名处是普通文件：它不是平台写的（平台只在这里建过目录），当作没有旧名，不动它、照常启动。
///
/// 全部目录先探测一遍，确认没有第 4 种情形之后才动手：冲突时一个目录都不动。
///
/// 两个宿主必须同一规则，理由与 [`STORAGE_DIRECTORY`] 要逐字相同是同一条：同一份应用数据换个宿主打开，
/// 看到的布局与处置必须完全一样。崩溃遗留的临时产物跟着目录一起搬，由文件宿主构造时的启动清扫回收
/// （它同时认新旧两种后缀）。
///
/// # Errors
///
/// 冲突时返回 `open_failed`；改名或删除被拒时返回 `permission_denied`，其余 I/O 失败返回 `open_failed`。
/// 消息里只有目录的逻辑名，物理根目录不进消息（与 [`directory_error`] 同一口径）。
pub fn upgrade_legacy_directories(app_data_dir: &Path) -> HostResult<()> {
    let steps = LEGACY_DIRECTORIES
        .iter()
        .map(|(legacy, current)| plan_legacy_directory(app_data_dir, legacy, current))
        .collect::<HostResult<Vec<_>>>()?;
    for step in steps.into_iter().flatten() {
        run_legacy_directory_step(app_data_dir, step)?;
    }
    Ok(())
}

/// 只探测、不动手：冲突在这里就报出来，[`upgrade_legacy_directories`] 因此能保证冲突时一个目录都不动。
fn plan_legacy_directory(
    app_data_dir: &Path,
    legacy: &'static str,
    current: &'static str,
) -> HostResult<Option<LegacyDirectoryStep>> {
    match entry_at(&app_data_dir.join(legacy), legacy)? {
        Some(entry) if !entry.is_file() => {}
        _ => return Ok(None),
    }
    if entry_at(&app_data_dir.join(current), current)?.is_none() {
        return Ok(Some(LegacyDirectoryStep::Rename(legacy, current)));
    }
    // 读目录出错的条目也算「有东西」：判空宁可保守，判错的代价只是交人工
    let mut entries = fs::read_dir(app_data_dir.join(legacy)).map_err(|error| legacy_directory_error(legacy, &error))?;
    match entries.next() {
        None => Ok(Some(LegacyDirectoryStep::RemoveEmpty(legacy, current))),
        Some(_) => Err(legacy_directory_conflict(legacy, current)),
    }
}

fn run_legacy_directory_step(app_data_dir: &Path, step: LegacyDirectoryStep) -> HostResult<()> {
    match step {
        LegacyDirectoryStep::Rename(legacy, current) => fs::rename(app_data_dir.join(legacy), app_data_dir.join(current))
            .map_err(|error| legacy_directory_error(legacy, &error)),
        // `remove_dir` 只删空目录：探测之后若有人往里写了东西，这里失败而不是连内容一起删掉
        LegacyDirectoryStep::RemoveEmpty(legacy, current) => match fs::remove_dir(app_data_dir.join(legacy)) {
            Err(error) if error.kind() == io::ErrorKind::DirectoryNotEmpty => {
                Err(legacy_directory_conflict(legacy, current))
            }
            other => other.map_err(|error| legacy_directory_error(legacy, &error)),
        },
    }
}

/// 条目本身的信息，不跟随符号链接；没有时为 `None`，不存在以外的错误原样上报。
fn entry_at(path: &Path, name: &str) -> HostResult<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(entry) => Ok(Some(entry)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(legacy_directory_error(name, &error)),
    }
}

fn legacy_directory_error(name: &str, error: &io::Error) -> HostError {
    let code = if error.kind() == io::ErrorKind::PermissionDenied {
        ErrorCode::PermissionDenied
    } else {
        ErrorCode::OpenFailed
    };
    HostError::new(code, format!("failed to upgrade the legacy {name} directory: {error}"))
}

fn legacy_directory_conflict(legacy: &str, current: &str) -> HostError {
    HostError::new(
        ErrorCode::OpenFailed,
        format!(
            "both {legacy} (written before the rename) and {current} exist and {legacy} is not empty; \
             refusing to choose one of them, keep the right one and remove the other before starting again"
        ),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_the_names_rx_actually_generates() {
        let longest = "x".repeat(DATABASE_NAME_MAX_LENGTH);
        let valid = ["app.sqlite3", "a", "todo@rx-local.sqlite3", "A1_b-c.d", &longest];
        for name in valid {
            assert!(validate_database_name(name).is_ok(), "{name} should be valid");
        }
    }

    /// 路径穿越、绝对路径、盘符与 URL scheme 全部落在白名单之外——
    /// 这些断言在于证明白名单本身就够，而不是靠逐条黑名单。
    #[test]
    fn rejects_anything_that_could_escape_the_app_scope() {
        let too_long = "x".repeat(DATABASE_NAME_MAX_LENGTH + 1);
        let invalid = [
            "",
            "..",
            "../escape.sqlite3",
            "sub/dir.sqlite3",
            "sub\\dir.sqlite3",
            "C:\\app.sqlite3",
            "~/app.sqlite3",
            ".hidden",
            "-leading-dash",
            "file:app.sqlite3",
            "app.sqlite3\0",
            "名字.sqlite3",
            &too_long,
        ];
        for name in invalid {
            let error = validate_database_name(name).unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidDatabaseName, "for {name:?}");
        }
    }

    /// 这些名字过得了字符白名单，却在 Windows 上指向字符设备。三平台统一在校验期拒绝，
    /// 免得同一个名字在 macOS 上建出文件、在 Windows 上连上串口。
    #[test]
    fn rejects_windows_reserved_device_names_on_every_platform() {
        let reserved = ["CON", "con", "NUL", "PRN", "AUX", "COM1", "lpt9", "CON.sqlite3", "nul.db"];
        for name in reserved {
            let error = validate_database_name(name).unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidDatabaseName, "for {name:?}");
        }
    }

    /// 黑名单只认设备名本身，不能顺手把以它开头的正常名字一起毙掉。
    #[test]
    fn keeps_accepting_names_that_merely_start_like_a_device() {
        let valid = ["CONFIG.sqlite3", "console", "COM0", "LPT0", "COM10", "nullable.db", "auxiliary"];
        for name in valid {
            assert!(validate_database_name(name).is_ok(), "{name} should be valid");
        }
    }

    #[test]
    fn creates_the_scoped_directory_and_joins_the_logical_name() {
        let root = std::env::temp_dir().join(format!("rx-paths-{}", uuid::Uuid::new_v4()));
        let path = resolve_database_path(&root, "app.sqlite3").unwrap();
        assert_eq!(path, root.join(DATABASE_DIRECTORY).join("app.sqlite3"));
        assert!(root.join(DATABASE_DIRECTORY).is_dir());
        fs::remove_dir_all(&root).unwrap();
    }

    /// 目录名是**跨宿主契约**：Electron 与 Tauri 写出的应用数据目录布局必须一致，
    /// 否则同一份备份换个宿主恢复就找不到文件。另一半在
    /// `apps/dev-rx-electron/src-electron/desktop-file-bridge.ts`。
    #[test]
    fn storage_directory_matches_the_electron_layout() {
        assert_eq!(STORAGE_DIRECTORY, "rx-files");
        assert_ne!(STORAGE_DIRECTORY, DATABASE_DIRECTORY);
    }

    /// 非法名字不得在磁盘上留下任何痕迹。
    #[test]
    fn does_not_create_anything_for_an_invalid_name() {
        let root = std::env::temp_dir().join(format!("rx-paths-{}", uuid::Uuid::new_v4()));
        let error = resolve_database_path(&root, "../escape").unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidDatabaseName);
        assert!(!root.exists());
    }

    /// 改名前（0.0.29 及更早）的目录布局，刻意保留旧名：它是升级的输入，不随改名替换。
    const OLD_DATABASE_DIRECTORY: &str = "rxdb-data";
    const OLD_STORAGE_DIRECTORY: &str = "rxdb-files";

    /// 用完即删的应用数据目录。
    struct AppData(PathBuf);

    impl AppData {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("rx-legacy-dirs-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }

        fn write(&self, relative: &str, content: &str) {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, content).unwrap();
        }

        fn read(&self, relative: &str) -> String {
            fs::read_to_string(self.0.join(relative)).unwrap()
        }

        fn has(&self, relative: &str) -> bool {
            fs::symlink_metadata(self.0.join(relative)).is_ok()
        }
    }

    impl Drop for AppData {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// 0.0.29 及更早留下的库与文件整目录改名，内容一个字节都不动；崩溃遗留的临时产物跟着走，交给文件宿主的启动清扫。
    #[test]
    fn upgrades_the_legacy_layout_by_renaming_each_directory_in_place() {
        let app = AppData::new();
        app.write(&format!("{OLD_DATABASE_DIRECTORY}/app@0_1.sqlite3"), "database");
        app.write(&format!("{OLD_STORAGE_DIRECTORY}/notes/a.txt"), "body");

        upgrade_legacy_directories(&app.0).unwrap();

        assert_eq!(app.read(&format!("{DATABASE_DIRECTORY}/app@0_1.sqlite3")), "database");
        assert_eq!(app.read(&format!("{STORAGE_DIRECTORY}/notes/a.txt")), "body");
        assert!(!app.has(OLD_DATABASE_DIRECTORY));
        assert!(!app.has(OLD_STORAGE_DIRECTORY));
    }

    /// 只有现名或什么都没有时不碰磁盘：不凭空建目录，连跑两次结果相同。
    #[test]
    fn leaves_a_current_or_empty_layout_untouched() {
        let empty = AppData::new();
        upgrade_legacy_directories(&empty.0).unwrap();
        upgrade_legacy_directories(&empty.0).unwrap();
        assert_eq!(fs::read_dir(&empty.0).unwrap().count(), 0);

        let current = AppData::new();
        current.write(&format!("{DATABASE_DIRECTORY}/app.sqlite3"), "current");
        upgrade_legacy_directories(&current.0).unwrap();
        upgrade_legacy_directories(&current.0).unwrap();
        assert_eq!(current.read(&format!("{DATABASE_DIRECTORY}/app.sqlite3")), "current");
        assert!(!current.has(STORAGE_DIRECTORY));
    }

    /// 两代都有数据时不择一：报错交人工。而且**哪个目录都不动**——冲突落在第二对上时，
    /// 第一对也不能已经被改名，否则人工面对的是一个一半新一半旧的现场。
    #[test]
    fn refuses_to_choose_when_both_generations_hold_data() {
        let app = AppData::new();
        app.write(&format!("{OLD_DATABASE_DIRECTORY}/app.sqlite3"), "old database");
        app.write(&format!("{OLD_STORAGE_DIRECTORY}/a.txt"), "old body");
        app.write(&format!("{STORAGE_DIRECTORY}/a.txt"), "new body");

        let error = upgrade_legacy_directories(&app.0).unwrap_err();

        assert_eq!(error.code, ErrorCode::OpenFailed);
        assert!(error.message.contains(OLD_STORAGE_DIRECTORY), "{}", error.message);
        assert!(error.message.contains(STORAGE_DIRECTORY), "{}", error.message);
        assert!(!error.message.contains(&app.0.display().to_string()), "physical root leaked: {}", error.message);
        assert_eq!(app.read(&format!("{OLD_DATABASE_DIRECTORY}/app.sqlite3")), "old database");
        assert!(!app.has(DATABASE_DIRECTORY));
        assert_eq!(app.read(&format!("{OLD_STORAGE_DIRECTORY}/a.txt")), "old body");
        assert_eq!(app.read(&format!("{STORAGE_DIRECTORY}/a.txt")), "new body");
    }

    /// 旧名是空目录时它不承载任何数据（多半是退回旧版本时旧宿主顺手建的），删掉即可，不必交人工。
    #[test]
    fn removes_an_empty_legacy_directory_next_to_the_current_one() {
        let app = AppData::new();
        fs::create_dir(app.0.join(OLD_STORAGE_DIRECTORY)).unwrap();
        app.write(&format!("{STORAGE_DIRECTORY}/a.txt"), "body");

        upgrade_legacy_directories(&app.0).unwrap();

        assert!(!app.has(OLD_STORAGE_DIRECTORY));
        assert_eq!(app.read(&format!("{STORAGE_DIRECTORY}/a.txt")), "body");
    }

    /// 只有旧名、而且是空目录：照样改名，不因为它空就跳过。
    #[test]
    fn renames_an_empty_legacy_directory_when_the_current_one_is_missing() {
        let app = AppData::new();
        fs::create_dir(app.0.join(OLD_STORAGE_DIRECTORY)).unwrap();

        upgrade_legacy_directories(&app.0).unwrap();

        assert!(!app.has(OLD_STORAGE_DIRECTORY));
        assert!(app.0.join(STORAGE_DIRECTORY).is_dir());
    }

    /// 旧名处是普通文件、现名还没有：文件不是平台写的，不能改名成现名——否则后面建目录会失败。另一对照常升级。
    #[test]
    fn leaves_a_plain_file_at_the_legacy_name_when_the_current_one_is_missing() {
        let app = AppData::new();
        app.write(OLD_DATABASE_DIRECTORY, "marker");
        app.write(&format!("{OLD_STORAGE_DIRECTORY}/a.txt"), "body");

        upgrade_legacy_directories(&app.0).unwrap();

        assert_eq!(app.read(OLD_DATABASE_DIRECTORY), "marker");
        assert!(!app.has(DATABASE_DIRECTORY));
        assert_eq!(app.read(&format!("{STORAGE_DIRECTORY}/a.txt")), "body");
        resolve_database_path(&app.0, "app.sqlite3").unwrap();
        assert!(app.0.join(DATABASE_DIRECTORY).is_dir());
    }

    /// 旧名处是普通文件、现名已在：不算两代都有数据，照常启动，两边都不动。
    #[test]
    fn leaves_a_plain_file_at_the_legacy_name_next_to_the_current_directory() {
        let app = AppData::new();
        app.write(OLD_DATABASE_DIRECTORY, "marker");
        app.write(&format!("{DATABASE_DIRECTORY}/app.sqlite3"), "current");

        upgrade_legacy_directories(&app.0).unwrap();

        assert_eq!(app.read(OLD_DATABASE_DIRECTORY), "marker");
        assert_eq!(app.read(&format!("{DATABASE_DIRECTORY}/app.sqlite3")), "current");
    }

    /// 看的是旧名处的条目本身：指向文件的符号链接不算普通文件，照旧改名。
    #[cfg(unix)]
    #[test]
    fn does_not_follow_a_symlink_when_telling_a_plain_file_apart() {
        let app = AppData::new();
        app.write("elsewhere", "body");
        std::os::unix::fs::symlink(app.0.join("elsewhere"), app.0.join(OLD_STORAGE_DIRECTORY)).unwrap();

        upgrade_legacy_directories(&app.0).unwrap();

        assert!(!app.has(OLD_STORAGE_DIRECTORY));
        assert!(fs::symlink_metadata(app.0.join(STORAGE_DIRECTORY)).unwrap().is_symlink());
    }

    /// 改名本身失败（Windows 上目录被占用是同一类）时原样报错，不降级成复制，旧目录完好。
    #[cfg(unix)]
    #[test]
    fn reports_a_failed_rename_without_falling_back_to_a_copy() {
        use std::os::unix::fs::PermissionsExt;

        let app = AppData::new();
        app.write(&format!("{OLD_DATABASE_DIRECTORY}/app.sqlite3"), "database");
        fs::set_permissions(&app.0, fs::Permissions::from_mode(0o555)).unwrap();

        let result = upgrade_legacy_directories(&app.0);
        fs::set_permissions(&app.0, fs::Permissions::from_mode(0o755)).unwrap();

        assert_eq!(result.unwrap_err().code, ErrorCode::PermissionDenied);
        assert_eq!(app.read(&format!("{OLD_DATABASE_DIRECTORY}/app.sqlite3")), "database");
        assert!(!app.has(DATABASE_DIRECTORY));
    }
}
