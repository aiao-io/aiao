//! 一条 IPC 通道上的两套协议：SQL（US-210）与文件（US-505）。
//!
//! renderer 侧的 `DesktopHostTransport` 只有一个 `request()`，两套协议共用它，
//! 因此分流必须发生在 host 侧。Electron 的 `desktop-host-bridge.ts` 干的是同一件事，
//! 判据也一样：按 `kind` **精确成员判定**，不是按 `file.` 前缀。
//!
//! **顺序不能反。** TS 侧的注释写明了理由：SQLite host 的 dispatch 把「不是
//! open/close/version 的」一律当 `execute` 处理，一旦文件请求先落到那边，
//! 一条 `file.writeChunk` 会被当作 SQL 送进 SQLite。Rust 侧的 `parse_request`
//! 对未知 kind 是显式报错而不是兜底成 `execute`，但这里仍然照同样的顺序写：
//! 分流规则与 SQL 解析器的内部行为解耦，才不会在下一次修订时被悄悄推翻。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::Value;

use super::error::{ErrorCode, HostError};
use super::file::protocol::is_file_request;
use super::file::FileHost;
use super::paths::STORAGE_DIRECTORY;
use super::protocol::error_response;
use super::session::{Host, HostOptions};

/// 一个窗口开出的会话，按协议分开记。
///
/// 分开是必要的：两套宿主的会话 id 都是 UUID，混在一张表里就无从知道该拿哪套宿主去关，
/// 而「两边都试一遍」会在另一套宿主上留下一条无意义的 `session_closed`。
#[derive(Default)]
struct OwnedSessions {
    files: HashSet<String>,
    sqlite: HashSet<String>,
}

/// 会话归属表，外加一份每个 label 的回收代数。
#[derive(Default)]
struct Ownership {
    sessions: HashMap<String, OwnedSessions>,
    /// 每个 window label 被 [`DesktopRouter::close_owner`] 回收过的次数。
    ///
    /// 存在的理由是一个真实存在的竞态：`handle_owned` 先派发、后记账，而窗口销毁事件跑在
    /// 另一条线程上。`open` 已经在宿主里建出了会话、`remember` 还没把 id 写进表，此刻
    /// `close_owner` 插进来——它扫到的表里没有这条，扫完就走；随后 `remember` 把 id 记到一个
    /// 已经死掉的 label 名下，从此再没有任何一条路径会去关它。那正是 [`Self::close_owner`]
    /// 注释里点名的最坏结果：一把没放掉的独占锁，让另一个窗口的 `lockAcquire` 永远等下去。
    ///
    /// 用代数而不是「已关闭 label 集合」，是因为 Tauri 允许销毁后用同一个 label 再开一扇窗口。
    /// 永久拉黑会让重开的窗口一个会话都记不上，泄漏就换了个方向。
    reclaimed: HashMap<String, u64>,
}

impl Ownership {
    /// 当前代数；从未回收过的 label 记作 0。
    fn generation(&self, owner: &str) -> u64 {
        self.reclaimed.get(owner).copied().unwrap_or(0)
    }
}

/// 同时持有两套宿主，并把请求送到对的那一套。
///
/// 不派生 `Debug`：`Host` 持有一个 `Arc<dyn Fn>` 的事件投递闭包，本身就不可打印。
pub struct DesktopRouter {
    sqlite: Arc<Host>,
    files: Arc<FileHost>,
    /// 会话归属。放在路由器这一层而不是各自的宿主里：两套宿主都是传输无关的，
    /// 一致性测试的 stdio 二进制原样复用它们，那里根本没有「窗口」这个概念。
    owners: Mutex<Ownership>,
}

impl DesktopRouter {
    /// 用一份宿主配置构造路由器。
    ///
    /// 文件存储根固定为 `<app_data_dir>/rx-files`，与 SQLite 的 `rx-data` 并列。
    /// 两者同在应用数据目录之下——同一个备份域，正是 US-505 的全部要点。
    pub fn new(options: HostOptions) -> Self {
        let root = options.app_data_dir.join(STORAGE_DIRECTORY);
        Self {
            sqlite: Arc::new(Host::new(options)),
            files: Arc::new(FileHost::new(root)),
            owners: Mutex::new(Ownership::default()),
        }
    }

    /// 处理一条 renderer 请求。两套宿主都保证不 panic、不 reject。
    ///
    /// 不记归属：调用方（stdio 一致性二进制）没有窗口可言，它的会话只在进程退出时回收。
    pub fn handle(&self, request: &Value) -> Value {
        if is_file_request(request) {
            return self.files.handle(request);
        }
        self.sqlite.handle(request)
    }

    /// 处理一条 renderer 请求，并把它开出/关掉的会话记在 `owner` 名下。
    ///
    /// `owner` 是 Tauri 的 window label。窗口销毁后没有任何一条 renderer 请求会再来关它的
    /// 会话，唯一的回收时机是 [`Self::close_owner`]，而那时只剩下一个 label 可用——
    /// 所以归属必须在请求经过时就记下来。
    ///
    /// 归属同时是**授权判据**：带 session 的请求在派发前先过 [`Self::reject_foreign_session`]，
    /// 别的窗口的会话根本进不到宿主里。会话 id 随每条变更事件发到 renderer，它是个公开的
    /// 标识而不是凭证；不验主的话，任一窗口都能对另一个窗口的连接执行 SQL、提交、回滚或直接关掉。
    pub fn handle_owned(&self, request: &Value, owner: &str) -> Value {
        let files = is_file_request(request);
        if let Some(denial) = self.reject_foreign_session(request, owner, files) {
            return denial;
        }
        // 派发前读代数，派发后比对：这中间窗口若被销毁，`open` 开出的会话就无人认领了。
        let generation = self.owners().generation(owner);
        let response = match files {
            true => self.files.handle(request),
            false => self.sqlite.handle(request),
        };
        self.track(owner, request, &response, files, generation);
        response
    }

    /// 一个会话记在哪个窗口名下。
    ///
    /// 变更事件靠它定向投递：事件里带着 session id，收件人只能是开出这个会话的那个窗口。
    /// 两套协议的 id 都是 UUID，不会串；查不到即表示该会话不属于任何活着的窗口
    /// （由 [`Self::handle`] 开出，或已经关掉）。
    pub fn session_owner(&self, session_id: &str) -> Option<String> {
        self.owners()
            .sessions
            .iter()
            .find(|(_, owned)| owned.files.contains(session_id) || owned.sqlite.contains(session_id))
            .map(|(label, _)| label.clone())
    }

    /// 回收一个窗口的全部会话：放掉它持有的锁、丢弃它未提交的写入、关掉它的数据库连接。
    ///
    /// 逐个关闭，单个失败不影响其余：窗口已经没了，「尽量都关掉」比「第一个出错就停手」更有用。
    /// 特别是文件侧——一把没放掉的独占锁会让另一个窗口的 `lockAcquire` 永远等下去，
    /// 而那条等待没有任何超时能解开。
    pub fn close_owner(&self, owner: &str) {
        let owned = {
            let mut owners = self.owners();
            // 先升代数，再取走会话，两步在同一次持锁里完成。此刻正在飞行中的 `open` 之后
            // 会拿它开始时读到的旧代数来记账，对不上，那条会话会被 [`Self::remember`] 就地关掉。
            *owners.reclaimed.entry(owner.to_string()).or_default() += 1;
            owners.sessions.remove(owner)
        };
        let Some(owned) = owned else {
            return;
        };
        for session_id in &owned.files {
            let _ = self.files.close_session(session_id);
        }
        for session_id in &owned.sqlite {
            let _ = self.sqlite.close(session_id);
        }
    }

    /// 关闭两套宿主的全部会话。
    pub fn close_all(&self) {
        {
            let mut owners = self.owners();
            for label in owners.sessions.keys().cloned().collect::<Vec<_>>() {
                *owners.reclaimed.entry(label).or_default() += 1;
            }
            owners.sessions.clear();
        }
        self.files.close_all();
        self.sqlite.close_all();
    }

    /// 某个窗口名下还记着的会话数，用于诊断与测试。
    pub fn owned_session_count(&self, owner: &str) -> usize {
        self.owners()
            .sessions
            .get(owner)
            .map_or(0, |owned| owned.files.len() + owned.sqlite.len())
    }

    /// 两套宿主共同的应用数据根目录，见 [`Host::app_data_dir`]。
    pub fn app_data_dir(&self) -> &Path {
        self.sqlite.app_data_dir()
    }

    /// SQL 宿主，供诊断与关停检查使用。
    pub fn sqlite(&self) -> &Host {
        &self.sqlite
    }

    /// 文件宿主，供诊断与关停检查使用。
    pub fn files(&self) -> &FileHost {
        &self.files
    }

    /// 跨窗口访问会话时的拒绝应答，放行时返回 `None`。
    ///
    /// 只拒绝**确实属于别人**的会话：查不到归属就交给宿主，由它照旧回 `session_closed`。
    /// 把「不存在」也说成越权会误导 renderer——那两件事的处理方式相反，
    /// `session_closed` 该重连，`permission_denied` 该放弃。
    ///
    /// 判据用的是路由器自己的归属表，不是请求里的任何字段：请求整个来自 renderer。
    fn reject_foreign_session(&self, request: &Value, owner: &str, files: bool) -> Option<Value> {
        let session_id = request["sessionId"].as_str()?;
        let owners = self.owners();
        let holder = owners.sessions.iter().find(|(_, owned)| match files {
            true => owned.files.contains(session_id),
            false => owned.sqlite.contains(session_id),
        })?;
        if holder.0 == owner {
            return None;
        }
        // 不回显持有者的 label：那是另一个窗口的信息，对发起方没有用处。
        Some(error_response(&HostError::new(
            ErrorCode::PermissionDenied,
            format!("session {session_id} belongs to another window"),
        )))
    }

    /// 按**应答**更新归属表。
    ///
    /// 判据取应答而不是请求：只有宿主真的接下了才算开出一个会话，一条被拒的 `open`
    /// 不该在表里留下任何东西，否则窗口销毁时会拿着一个从不存在的 id 去关。
    fn track(&self, owner: &str, request: &Value, response: &Value, files: bool, generation: u64) {
        match response["kind"].as_str() {
            Some("file.open" | "open") => {
                self.remember(owner, files, response["result"]["sessionId"].as_str(), generation);
            }
            Some("file.close" | "close") => self.forget(files, request["sessionId"].as_str()),
            _ => (),
        }
    }

    /// 记下一条新会话——除非它的窗口在派发途中已经被回收掉了。
    ///
    /// 代数对不上就说明 [`Self::close_owner`] 在这条 `open` 飞行期间跑过。那一趟扫表时这条
    /// 会话还不在表里，扫不到；记进去又不会再有第二次回收。所以此处**就地关掉**它，
    /// 这是它唯一的回收时机。关闭放在锁外：文件侧的 `close_session` 会去放锁，
    /// 而放锁要唤醒等待者，持着归属表的锁做这件事是在自找死锁。
    fn remember(&self, owner: &str, files: bool, session_id: Option<&str>, generation: u64) {
        let Some(session_id) = session_id else {
            return;
        };
        {
            let mut owners = self.owners();
            if owners.generation(owner) == generation {
                let owned = owners.sessions.entry(owner.to_string()).or_default();
                match files {
                    true => owned.files.insert(session_id.to_string()),
                    false => owned.sqlite.insert(session_id.to_string()),
                };
                return;
            }
        }
        match files {
            true => drop(self.files.close_session(session_id)),
            false => drop(self.sqlite.close(session_id)),
        }
    }

    /// 从**所有**窗口名下抹掉一个会话 id。
    ///
    /// 实际只会命中发起方自己的那一条：属于别的窗口的会话在派发前就被
    /// [`Self::reject_foreign_session`] 拒掉，走不到这里。仍然按全表扫——归属表是这套
    /// 回收机制的唯一真相，多看几个 label 是常数代价，漏删一条却是一条泄漏到进程退出的记录。
    fn forget(&self, files: bool, session_id: Option<&str>) {
        let Some(session_id) = session_id else {
            return;
        };
        for owned in self.owners().sessions.values_mut() {
            match files {
                true => owned.files.remove(session_id),
                false => owned.sqlite.remove(session_id),
            };
        }
    }

    fn owners(&self) -> MutexGuard<'_, Ownership> {
        self.owners.lock().expect("ownership table mutex poisoned")
    }
}

/// 文件存储根的物理路径，仅用于诊断与测试。**不回传给 renderer**（AC#4）。
pub fn storage_root(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(STORAGE_DIRECTORY)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::mpsc;

    fn router(root: &Path) -> DesktopRouter {
        let (sender, _receiver) = mpsc::channel::<Value>();
        DesktopRouter::new(HostOptions {
            app_data_dir: root.to_path_buf(),
            deliver: Arc::new(move |event| {
                let _ = sender.send(event);
            }),
        })
    }

    /// 以某个窗口的名义开一个文件会话，返回它的 id。
    fn open_file_session(router: &DesktopRouter, owner: &str) -> String {
        router.handle_owned(&json!({ "kind": "file.open" }), owner)["result"]["sessionId"]
            .as_str()
            .expect("file.open returns a session id")
            .to_string()
    }

    /// 以某个窗口的名义开一个 SQL 会话，返回它的 id。
    fn open_sql_session(router: &DesktopRouter, owner: &str, database_name: &str) -> String {
        let response = router.handle_owned(
            &json!({
                "kind": "open",
                "storage": { "engine": "sqlite", "databaseName": database_name }
            }),
            owner,
        );
        response["result"]["sessionId"]
            .as_str()
            .unwrap_or_else(|| panic!("open failed: {response}"))
            .to_string()
    }

    /// 一条独占锁申请。
    fn acquire(session_id: &str, name: &str) -> Value {
        json!({ "kind": "file.lockAcquire", "sessionId": session_id, "name": name, "mode": "exclusive" })
    }

    /// 窗口在一条 `open` 派发途中被销毁：会话已经在宿主里建出来了，但还没记进归属表，
    /// 那一趟回收因此扫不到它。不处理的话它会一直开到进程退出——文件侧还会连着一把
    /// 独占锁，让别的窗口 `lockAcquire` 永远等下去。
    ///
    /// 这里直接按 `handle_owned` 的三步（读代数 → 派发 → 记账）手工展开，把销毁插在中间。
    /// 用线程去撞这个窗口是撞不稳的，而这条缝本来就窄。
    #[test]
    fn closes_a_session_whose_window_died_while_the_open_was_in_flight() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let request = json!({ "kind": "file.open" });

        let generation = router.owners().generation("main");
        let response = router.handle(&request);
        router.close_owner("main");
        router.track("main", &request, &response, true, generation);

        let session_id = response["result"]["sessionId"].as_str().expect("file.open returns a session id");
        // 光是「表里没有」不够：那正是不修的时候也成立的状态，会话照样开着。
        // 判据必须落在宿主上——它得真的不认识这个 id 了。
        assert_eq!(router.owned_session_count("main"), 0);
        assert_eq!(router.files().open_session_count(), 0);
        let after = router.handle(&acquire(session_id, "files:/x"));
        assert_eq!(after["kind"], "error");
        assert_eq!(after["code"], "session_closed");
    }

    /// 分流错了不会「报个错」，而是把一条文件请求送进 SQLite——所以两个方向都要断言。
    #[test]
    fn routes_each_protocol_to_its_own_host() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);

        let file_session = router.handle(&json!({ "kind": "file.open" }));
        assert_eq!(file_session["kind"], "file.open");
        assert_eq!(router.files().open_session_count(), 1);
        assert_eq!(router.sqlite().open_session_count(), 0);

        let sql_session = router.handle(&json!({
            "kind": "open",
            "storage": { "engine": "sqlite", "databaseName": "app.sqlite3" }
        }));
        assert_eq!(sql_session["kind"], "open");
        assert_eq!(router.sqlite().open_session_count(), 1);
        assert_eq!(router.files().open_session_count(), 1);

        router.close_all();
        assert_eq!(router.files().open_session_count(), 0);
        assert_eq!(router.sqlite().open_session_count(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 两个存储根必须分开：文件写进 `rx-data` 会和数据库文件混在一个目录里，
    /// 而 SQLite 的 WAL / journal 文件恰好是靠文件名约定被识别的。
    #[test]
    fn keeps_the_two_storage_roots_apart() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let session = router.handle(&json!({ "kind": "file.open" }))["result"]["sessionId"]
            .as_str()
            .expect("file.open returns a session id")
            .to_string();

        assert_eq!(
            router.handle(&json!({ "kind": "file.mkdir", "sessionId": session, "path": "" }))["kind"],
            "file.mkdir"
        );
        assert!(storage_root(&root).is_dir());
        assert!(!root.join(super::super::paths::DATABASE_DIRECTORY).exists());

        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 一个窗口没了，另一个窗口必须**立刻**能拿到它持有的锁。
    ///
    /// 这是「session 绑定窗口生命周期」唯一说得清的判据。只在 `RunEvent::Exit` 回收的话，
    /// 崩掉的窗口带着它的独占锁一直留到整个应用退出，而活着的窗口看到的现象是
    /// 「`lockAcquire` 再也不返回」——与死锁不可区分，且没有任何超时会把它解开。
    #[test]
    fn reclaims_a_dead_window_sessions_and_frees_its_locks() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let dead = open_file_session(&router, "main");
        let alive = open_file_session(&router, "second");
        assert_eq!(
            router.handle_owned(&acquire(&dead, "/a"), "main")["kind"],
            "file.lockAcquire"
        );

        std::thread::scope(|scope| {
            let waiter = scope.spawn(|| router.handle_owned(&acquire(&alive, "/a"), "second"));
            // 先确认它真的排上了队，再去销毁窗口：反过来就成了一次无竞争的申请，测的东西悄悄没了。
            while router.files().queued_lock_count("/a") < 1 {
                std::thread::yield_now();
            }
            router.close_owner("main");
            let granted = waiter.join().expect("the waiter thread does not panic");
            assert_eq!(granted["kind"], "file.lockAcquire");
        });

        assert_eq!(router.files().open_session_count(), 1);
        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 回收只能针对那一个窗口：连坐会把还活着的窗口的连接一起关掉。
    #[test]
    fn leaves_the_sql_sessions_of_other_windows_alone() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        open_sql_session(&router, "main", "main.sqlite3");
        open_sql_session(&router, "second", "second.sqlite3");
        assert_eq!(router.sqlite().open_session_count(), 2);

        router.close_owner("main");
        assert_eq!(router.sqlite().open_session_count(), 1);
        assert_eq!(router.owned_session_count("second"), 1);

        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// renderer 自己关掉的会话不能一直挂在归属表上：一个长命窗口开开关关几千次，
    /// 那张表就成了另一处只增不减的泄漏，窗口销毁时还要拿着一堆早已作废的 id 各关一遍。
    #[test]
    fn forgets_a_session_the_renderer_closed_itself() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let session = open_file_session(&router, "main");
        assert_eq!(router.owned_session_count("main"), 1);

        let closed = router.handle_owned(&json!({ "kind": "file.close", "sessionId": session }), "main");
        assert_eq!(closed["kind"], "file.close");
        assert_eq!(router.owned_session_count("main"), 0);

        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 会话 id 会随每条变更事件发给 renderer，所以它**不是**凭证。
    /// 另一个窗口拿到它之后必须什么都做不了——尤其是不能关掉别人正在用的连接。
    #[test]
    fn refuses_a_sql_session_owned_by_another_window() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let session = open_sql_session(&router, "main", "main.sqlite3");

        for request in [
            json!({ "kind": "execute", "sessionId": session, "sql": "SELECT 1", "bindings": [] }),
            json!({ "kind": "version", "sessionId": session }),
            // 静音同样越权：它能让原窗口的响应式查询再也收不到变更。
            json!({ "kind": "mute", "sessionId": session, "muted": true }),
            json!({ "kind": "close", "sessionId": session }),
        ] {
            let response = router.handle_owned(&request, "second");
            assert_eq!(response["kind"], "error", "for {request}");
            assert_eq!(response["code"], "permission_denied", "for {request}");
        }

        // 被拒的请求不能留下任何痕迹：连接还在，归属也还记在原窗口名下。
        assert_eq!(router.sqlite().open_session_count(), 1);
        assert_eq!(router.owned_session_count("main"), 1);

        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 文件侧同理，而且更危险：一把跨窗口 `lockRelease` 能放掉别人正持有的独占锁。
    #[test]
    fn refuses_a_file_session_owned_by_another_window() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let session = open_file_session(&router, "main");

        for request in [
            acquire(&session, "/a"),
            json!({ "kind": "file.mkdir", "sessionId": session, "path": "" }),
            json!({ "kind": "file.close", "sessionId": session }),
        ] {
            let response = router.handle_owned(&request, "second");
            assert_eq!(response["kind"], "error", "for {request}");
            assert_eq!(response["code"], "permission_denied", "for {request}");
        }

        assert_eq!(router.files().open_session_count(), 1);
        assert_eq!(router.owned_session_count("main"), 1);

        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 归属校验不能顺手把「会话不存在」也吞成越权：那两件事的处理方式完全不同，
    /// renderer 侧按 `session_closed` 重连，按 `permission_denied` 则是放弃。
    #[test]
    fn still_answers_an_unknown_session_with_session_closed() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let response = router.handle_owned(
            &json!({ "kind": "version", "sessionId": "3f2504e0-4f89-41d3-9a0c-0305e82c3301" }),
            "main",
        );
        assert_eq!(response["code"], "session_closed");
        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 变更事件按 owner 定向投递，所以路由器必须能反查一个会话属于哪个窗口。
    #[test]
    fn reports_which_window_owns_a_session() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let session = open_sql_session(&router, "main", "main.sqlite3");

        assert_eq!(router.session_owner(&session).as_deref(), Some("main"));
        assert_eq!(router.session_owner("3f2504e0-4f89-41d3-9a0c-0305e82c3301"), None);

        assert_eq!(
            router.handle_owned(&json!({ "kind": "close", "sessionId": session }), "main")["kind"],
            "close"
        );
        assert_eq!(router.session_owner(&session), None);

        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 未知 kind 落到 SQL 侧后必须报协议违规，而不是被当成一条 `execute`。
    #[test]
    fn refuses_a_kind_that_belongs_to_neither_protocol() {
        let root = std::env::temp_dir().join(format!("rx-router-{}", uuid::Uuid::new_v4()));
        let router = router(&root);
        let response = router.handle(&json!({ "kind": "file.explode", "sessionId": "x" }));
        assert_eq!(response["kind"], "error");
        assert_eq!(response["code"], "protocol_violation");
        router.close_all();
        let _ = std::fs::remove_dir_all(&root);
    }
}
