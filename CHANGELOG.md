## 0.0.31 (2026-12-23)

首次发布团队协作插件（`@aiao/rx-plugin-team` 与三端绑定）和四个 Supabase 服务端公共包，补齐工作树的分支、浅导入与状态流，并加上按身份移除本机数据的入口。系统 schema 仍为 10、change codec 仍为 1，不迁移本地库。各包之间按同一个补丁版本声明依赖，`@aiao/*` 须一起升级到 0.0.31。

### ⚠️ Breaking Changes

没有移除任何导出。下面几处是类型变宽、多了必填项或事件改名，改法见[迁移指南的 0.0.31 一节](https://docs.aiao.io/docs/migration/v1)。

- **rx / rx-plugin-sync / rx-plugin-history:** `PullResult` 与 `PullRepositoryResult` 多了必填的 `pulledRecords`（同一事务的变更算一条）。自己构造这两个对象的代码（测试替身、自定义同步编排）要补上。`SyncHistoryBridge.incrementPullableCount(count)` 换成 `incrementPullableRecords(changes)`。待拉数（`pullableCount$`）改按记录计，连到没升级的 Supabase 服务端时照旧按行计。→ [Supabase 待拉数按记录计](https://docs.aiao.io/docs/migration/supabase-pull-record-count)
- **rx-plugin-working-tree / rx-plugin-replay:** `restore()`、`checkBranchFromCommit()`、`createBranchFromCommit()` 与 `restoreToCommit()` 的拒绝原因多了 `beyond_shallow_boundary`，`CommitImportResult` 多了 `branch_checked_out`；穷举这些原因的代码要补分支。`CommitLogPage` 多了必填的 `shallow`，`WorkingTreeAsyncStates` 与三端 `useWorkingTree()` 的返回值多了六格状态，自己构造它们的测试替身要补上。
- **rx-model（三端）:** `CapabilityDeniedReason` 与 `EntityWriteBlockedReason` 多了 `read-only-host`。`EntityFormController.setRelatedEntityProvider()` 刷新候选时改发 `relatedItemsChanged`，不再发 `reset`；`EntityFormFieldSnapshot` 多了必填的 `hidden`。

**浅导入与旧客户端：** 用过浅导入（下文，可选）的库不要再用 0.0.30 的客户端做提交、丢弃、恢复或切分支：它会把「父提交没有下载」判成提交图损坏，并把那条分支持久标成只读。启用之前先让同一个库的所有客户端（包括还开着的旧标签页）升级。

### 🚀 Features

- **rx-plugin-team（新包）:** Supabase 上的团队协作：成员与六项权限、邀请、团队私有频道与在线状态、提交图的远端交换（按预期头上传、分页下载），以及仅经变更请求写入主干（不可变的合并候选、三方字段合并、按清单检查、审核聚合、原子合并并写审计）。参考 SQL 随包在 `sql/`，服务端入口是 `./server`，测试用的内存实现在 `./testing`。三端绑定 `@aiao/rx-plugin-team-angular`、`-react`、`-vue` 提供 `useTeamChannel`、`useTeamPull` 等同名入口。
- **supabase-jwt（新包）:** 用 WebCrypto 在本地校验 Supabase access token，JWKS（ES256 / RS256）与 HS256 显式二选一；Node、Deno 与 Workers 跑同一份代码。
- **error-reporting（新包）:** 服务端错误先脱敏再上报，自带控制台与 HTTP 收集器两种上报器。
- **supabase-sql（新包）:** 按参数生成迁移 SQL 的模板：授权快照、成员命令、审计归档、邀请与配额。
- **supabase-dev（新包）:** 本地 Supabase 的开发配套：幂等初始化、用完即删的隔离栈、只监听本机的开发导航页。
- **rx:** `removeAiaoRxIdentityData()` 从此设备移除一个身份的全部本机库：先核对待推送内容，再请其他标签页放开连接，最后逐库删除，任何一步拦下都一个库也不删。其他标签页默认随即断开，应用可用新选项 `onStorageReleaseRequest` 拒绝。
- **rx / 本地适配器:** `storageUsage()` 按库读占用的字节数，`inspectStorage()` 不连接、不建库就能判断库在不在、有没有数据；支持范围随后端与 VFS 不同，不支持时明确抛错。`@aiao/rx-adapter-tauri` 支持 `dropStorage()`。
- **rx-plugin-working-tree（三端）:** `useWorkingTree()` 新增建、删、列出、对比分支，全部分支的汇总，以及把远端提交导入非激活分支；`useWorkingTreeStatus()` 随每次写入（含其他标签页）推送状态。`importCommits()` 与 `importCommitsToBranch()` 支持浅导入，首次载入只取最近一段历史。`createBranchFromCommit()` 可用 `sourceBranchId` 指定源分支。
- **rx-model（三端）:** `EntityList` 新增 `readOnly`、`readOnlyReason`、`undoEnabled` 与 `rowDecoration`；默认列表与详情改用公开的控制器，`createRepositoryListController()`、`saveEntityDetail()` 等可直接用来搭自定义界面。

### 🩹 Fixes

- **rx-adapter-sqlite-wasm:** 页面自己卡过 250 毫秒时，没人占的锁不再被误判为被占而报 `database is locked`。浏览器存储配额用尽时报 `SQLITE_FULL`，不再是笼统的 IO 错误。
- **rx-adapter-sqlite-core:** `COMMIT` 撞上写锁时退避后只重发 `COMMIT`，不再让整笔事务失败。
- **rx:** 授权快照落库后读回的是真正的取得时间，先开始、后写完的刷新不再盖掉更新的授权。
- **rx-plugin-working-tree:** 推送常见的线性增量导出只读新增的那一段提交，不再走完整条历史。
- **rx-plugin-board（三端）:** 记下的看板晚于首个快照出现时也会恢复；恢复备份时空间不足、上次恢复中断都有明确提示。
- **rx-admin（三端）:** 在偏好抽屉里拖动顶栏部件、容器自动滚动之后放手，顺序照常保存。
- **rx-model:** 宿主没有调用 `dispose()` 时，查询构建器的控制器也能被回收。
- **rx-client-generator / rx-plugin-working-tree:** 发布包不再带没有用到的测试夹具声明。

### 🚧 Known Issues

- **rx-adapter-pglite:** 用 IndexedDB 存储（`store: 'idb'`）时，`save()` 与事务返回时数据还没写进 IndexedDB。一般约 0.1 秒内写入（开发机实测）；关掉变更日志的实体（`log: false`）要等到这个库的下一次读写或断开连接。在那之前刷新或关掉页面，刚保存的内容会丢失；另一个标签页此时调用 `inspectStorage()` 也看不到它。需要确保写入时，离开前先等 `disconnect()` 完成。0.0.30 同样如此。已在 main 修复，随下一版发布；升级后返回时就已写入，不用再等（显式打开 `relaxedDurability: true` 的除外）。→ [写入何时落盘](https://docs.aiao.io/docs/adapters/pglite#写入何时落盘)
- **rx-plugin-sync（在分支上拉取）:** 当前数据分支不是 `main` 时，一次拉取会对它和它的各条上级分支分别发请求。这几次请求之间，如果别人先后在上级分支和当前分支上提交，上级分支的那条变更会漏掉，以后也不补，没有报错。
  - 受影响：在 `main` 以外的分支上调用 `pullRepository()`、拉取按条件同步的实体、按分区增量拉取，或用没有实现 `pullChangesBatch()` 的自定义远端适配器。一直停在 `main` 上的不受影响。0.0.30 同样如此。
  - 自查：同一条记录在服务端已经更新，在用过其他分支的设备上却是旧的，或者没有。
  - 已在 main 修复，随下一版发布。升级后不再漏；已经漏掉的不会自动补回，目前没有验证过的补救办法。
- **rx / rx-plugin-sync（0.0.29 的本地库）:** 0.0.30 与 0.0.31 不认 0.0.29 写下的身份摘要，原主人用不了自己的旧库。
  - 受影响：在 0.0.29 上声明过 `identity`、没声明但连着 Supabase 同步过，或者按身份算过库名的应用。
  - 自查：打开库报 `AiaoRxIdentityMismatchError`，同步报 `IdentityMismatchError`，或者打开的是一个空库。旧数据还在原来的库里，不要因此删库。
  - 已在 main 修复，随下一版发布。升级后库里的身份绑定会自动改写。按身份算库名的应用还要改代码：先用新增的 `getLegacyAiaoRxIdentityDatabaseName()` 找旧库，再决定用哪个名字。→ [身份摘要也变了](https://docs.aiao.io/docs/migration/persisted-identifiers#按身份分开的本地库身份摘要也变了)
- **supabase-sql（审计归档）/ Admin 模板:** `auditArchiveSql()` 生成的合并只读投影要换成新的。
  - 受影响：执行过这份 SQL、且 `parts` 含 `projection`（默认就含）的库，以及用 Admin 模板部署的库。
  - 已在 main 修复，随下一版发布。只升级包不够：升级后要重新生成并执行 SQL；Admin 模板重新执行安装步骤 `pnpm nx run rx-collaboration:install`（改名之前的检出是 `admin-collaboration:install`）。
- **rx-plugin-team（带 `landing` 的拉取）:** 拉主干要分几页、中途失败时，已经导入的那几页里的压缩合并没有落地。
  - 自查：分支在服务端已经合并，本机却还停在这条分支上；从失败结果的 `head` 或本机主干头接着拉，也不再报出这次合并。
  - 已在 main 修复，随下一版发布。升级后 `afterCommitId` 要给应用自己保存的「上一次成功落地的拉取的 `head`」。
- **rx（活查询）:** 一次更新没有改动 `updatedAt`，通知到达之前另一个查询又先读到了新行，活查询会漏推这次更新，界面停在旧值。
  - 受影响：绕过实体直接改库、再调用 `notifyExternalUpdate()` 的应用。0.0.30 同样如此。
  - 自查：刷新页面后才看到新值。
  - 已在 main 修复，随下一版发布，升级后不用另外处理。
- **rx-adapter-pglite（适配器的 `saveMany()`）:** 新记录的主键与库里已有的行重复时不报错，直接覆盖那一行；同一批里主键重复时以最后一条为准。
  - 受影响：直接调用 PGlite 适配器 `saveMany()` 的代码。`entityManager.saveMany()` 不受影响。0.0.30 同样如此。
  - 已在 main 修复，随下一版发布。升级后遇到重复主键会抛错、整批回滚；靠它覆盖已有行的代码要改成先查出来再更新。已经被覆盖的内容不会恢复。
- **SQLite 系适配器:** 另一个标签页提交到一半卡住、一直占着锁时，本页打不开同一个库，报 `database is locked`，刷新后才恢复。
  - 受影响：同一个库开着多个标签页或多条连接的应用。
  - 已在 main 修复，随下一版发布。升级后打开时会等一会儿再试；锁一直不放仍会报错，关掉占着锁的标签页再刷新。
- **rx / rx-plugin-sync（清空本地库）:** 清空本地库后请刷新页面，再继续使用。
  - 受影响：接了远端同步、清空或删掉本地库之后，不刷新页面就接着用的应用。以前推送过的记录可能拉不回来；头几条新写入可能显示已推送，服务端却没有收到。
  - 已在 main 修复，随下一版发布。升级后可以在同一个页面里直接重新连接；应用自己指定了 `clientId` 的，重新连接之前要换一个没用过的。

### 📖 Documentation

- 各包的主页与 README 链接改为 [docs.aiao.io](https://docs.aiao.io)。

## 0.0.30 (2026-12-18)

改名发布：包名、公开 API 与落盘 / 跨进程标识符一起从 `rxdb` 改为 `rx`，系统 schema 从 9 升到 10。这也是仓库迁到 [aiao-io/aiao](https://github.com/aiao-io/aiao) 后的第一个版本，提交历史从这里重新开始。上一版是以旧包名 `@aiao/rxdb*` 发布的 `0.0.29`，也是这次迁移的桥接版本；0.0.29 及更早的发布记录见旧仓库 [aiao-io/rxdb 的 CHANGELOG](https://github.com/aiao-io/rxdb/blob/main/CHANGELOG.md)。

### ⚠️ Breaking Changes

- **包改名:** `@aiao/rxdb` 与对应的 `@aiao/rxdb-*` 发布包迁到 `@aiao/rx` 前缀（`@aiao/rx`、`@aiao/rx-{angular,react,vue}`、`@aiao/rx-adapter-*`、`@aiao/rx-plugin-*`、`@aiao/rx-{model,admin,i18n}*`、`@aiao/rx-{client-generator,devtools,taro,test}`），按[包改名迁移指南](https://docs.aiao.io/docs/migration/package-rename)更新依赖、导入与子路径。仓库内私有项目同步改名：Admin 模板 `@aiao/rx-admin-template-*`、DevTools 扩展 `rx-devtools-extension`、模块 `@modules/rx-devtools-panel`。文档站迁到 `docs.aiao.io`（旧域名 301），仓库迁到 `aiao-io/aiao`。
- **rx（公开标识符）:** 公开 API 的类名、函数名、类型名与导出名里的 `RxDB` 改为 `AiaoRx`（小驼峰 `aiaoRx`），如 `RxDB` → `AiaoRx`、`provideRxDB` → `provideAiaoRx`、`useRxDB` → `useAiaoRx`、`RxDBAdapterPGlite` → `AiaoRxAdapterPGlite`、`rxDBPluginSync` → `aiaoRxPluginSync`、`RxDBUniqueViolationError` → `AiaoRxUniqueViolationError`；实例属性 `rxdb` 改为 `rx`（如 `adapter.rx`），全大写常量 `RXDB_*` 改为 `RX_*`，`handle_rxdb_change` 改为 `handle_rx_change`，Angular 选择器、`data-testid` 与 CSS 类的 `rxdb` 前缀改为 `rx`。签名与行为不变。→ [package-rename「公开标识符改名」](https://docs.aiao.io/docs/migration/package-rename)
- **rx / rx-adapter-\*（落盘标识符）:** 系统表结构从 9 升到 10：系统表与物理名（`rxdb_*` → `rx_*`，SQLite `rxdb$rxdb_*` → `rx$rx_*`，PGlite schema `rxdb` → `rx`）、系统实体名（`'RxDBChange'` → `'AiaoRxChange'` 等）、迁移表行名前缀（`__rxdb_system_schema__:` → `__rx_system_schema__:` 等）、密钥环表、恢复标记、桌面数据目录与临时文件后缀（`rxdb-data` → `rx-data`、`.rxdb-tmp` → `.rx-tmp` 等）、Tauri 命令 `rxdb_desktop_request` 一并改名。本地库在新版本第一次 `connect()` 时按目录探测自动升级（停在 7、8、9 的库同一条路径，单事务、失败整体回滚），Tauri 宿主在打开库之前改目录名，新旧并存时拒绝启动、交人工核对；Electron 的目录由应用自己决定，适配器不改目录名，只改代码里的名字会打开一个空库。升级会在旧名迁移表里留一张只含 `__rxdb_system_schema__:10` 的墓碑：**0.0.29（系统 schema 9）及更早的客户端打开升级后的库会被拒绝**（`UnsupportedRxDBSystemVersionError`），同一个库的所有客户端须一起升级，没有降级路径。Tauri 的 `DesktopHost::new` 改为返回 `Result`。变更行前缀 `__rxdb_change_id__:`、值信封键 `$rxdbChangeValue`、哈希域 `rxdb.commit.*` / `rxdb.working-tree.*`、多对多连接行 id 前缀 `rxdb-junction:v1:`、备份魔数 `RXDBBAK` 刻意不改。→ [persisted-identifiers](https://docs.aiao.io/docs/migration/persisted-identifiers)
- **rx（备份）:** 新备份写 `format: 'rx-backup'` 与版本段键 `rx`，0.0.29 及更早的客户端读不了；旧归档（`rxdb-backup` / `rxdb`，系统 schema 7 起）照常能恢复，恢复后首次打开自动升级。要保留回退到 0.0.29 的退路，升级前先用旧版本导出一份。→ [persisted-identifiers](https://docs.aiao.io/docs/migration/persisted-identifiers)
- **rx-adapter-supabase:** 参考 SQL 的表、函数、触发器、策略、事务级设置与 Realtime 频道从 `rxdb_*` / `rxdb.*` / `rxdb:changes` 改为 `rx_*` / `rx.*` / `rx:changes`，`docker/sql` 文件名随之改为 `01-rx-system-tables.sql`、`production/rx-change-grants.sql` 等。服务端不留旧名别名，须**先于客户端**执行 `docker/sql/production/rx-rename-upgrade.sql`，再按迁移页顺序重放新版 02、04 与生产权限脚本。新客户端 `connect()` 先探 `rx_server_protocol()`（返回 `{ protocol: 1, release: '0.0.30' }`），服务端仍是 0.0.29 或更早的参考 SQL 时抛带升级指引的 `SupabaseConfigError`；旧客户端连到改过名的服务端会同步停住，升级客户端即可恢复。存量用户表上的分区列 `rxdb_bucket` 不改名、继续识别。→ [persisted-identifiers](https://docs.aiao.io/docs/migration/persisted-identifiers)
