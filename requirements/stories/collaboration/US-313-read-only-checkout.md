---
id: US-313
title: 只读检出位：不切换分支就打开另一条分支或一个可达提交的完整数据
status: Done
priority: Medium
epic: epic-006-working-tree-commits
created: 2026-10-16
updated: 2026-12-24
tags: [collaboration, branch, checkout, history, tri-framework]
---

<!--
INVEST 检查清单:
- [x] Independent (独立): 只依赖阶段 2（US-312）放开起点的增量计算；不依赖可写检出位与隔离写入方
- [x] Negotiable (可协商): 快照库存储、API 落点、第二实例的实体类、首批后端由 owner 2026-10-16 确认（见「设计决定」）
- [ ] Valuable (有价值): 价值待证，见「价值待证」
- [x] Estimable (可估算): 按交付阶段 A～D 估
- [x] Small (小): 只读、不实时；可写检出位与往非 active 线写不在本故事
- [x] Testable (可测试): 快照与「切过去读到的数据」逐行比对
-->

# 用户故事：只读检出位：不切换分支就打开另一条分支或一个可达提交的完整数据

## 作为/我想要/以便

**作为** 在本地优先应用里用分支隔离改动的用户
**我想要** 不切换当前分支、不动工作树，以只读方式打开另一条分支或当前线上某个可达提交的完整数据，用平常的查询与列表浏览它
**以便** 看清另一条线的全貌，而不只是差异；在另一个标签页里看着另一条分支，当前标签页的工作照常进行

## 症状

epic-006 多检出位[场景二](../../epics/epic-006-working-tree-commits.md#场景二不切换就预览或对比)在
[US-312](US-312-branch-compare-merge-preview.md)（对比与合并预览）之后仍成立的部分，由读源码确认：

1. **看另一条分支只能切过去。** active 分支全库唯一（epic-006 现状 1），切换会带走所有标签页的活查询；
   三端 demo 的切换带 `requireClean`，工作树不空就被拒。
2. **看历史提交只有 `restore()` 一条路。** [`restoreWorkingTree()`](../../../packages/rx-plugin-working-tree/src/working-tree/restore-command.ts)
   在 dirty 工作树上直接拒绝（`reason: 'dirty_working_tree'`）；恢复出来的内容成为未提交变更，看完只能 `discard()` 整棵工作树。
3. **差异替代不了完整数据。** `compareBranches()` 只给有差异的实体；排序、分页、聚合、树形展开都要整张表。

## 范围边界

### In Scope

- **检出位登记**：本地、不进同步（设计指点 9）。每个检出位有自己的 HEAD（一条分支，或一个提交）、建立时刻的源点、归属
  （标签页会话 / 持久）与最后访问时间（设计指点 1、8）
- **只读快照库**：把业务表复制进一个独立库，叠上从源点走到目标点的增量，用第二个 AiaoRX 实例只读打开
  （epic-006 [共同前提](../../epics/epic-006-working-tree-commits.md#共同前提不切换也能读到另一条线)的「只读快照库」）
  - 分支视图：增量取 `compute_branch_transition_actions`（当前 active 分支 tip → 目标分支 tip）。目标分支的未提交变更就是它的变更行，一并可见
  - 提交视图：当前分支的快照，沿 restore 的可达路径从 HEAD 往回逐个反向应用提交的变更单元（见技术笔记「提交视图」）
- **只读**：三层防线——核心 `readOnly` 让公开写入口抛 `AiaoRxReadOnlyError`；只读捕获钩子拦适配器层的批量写与 raw 写；
  引擎封印（SQLite `PRAGMA query_only`、PGlite 只读事务）兜住直接打到适配器的写。快照库与主库都不变
- **不污染主实例**：只读实例不进主实例的实体缓存、不派发 NEW，草稿缓存不收它的实体（设计指点 10）
- **加密与权限照旧**：加密字段按 envelope 原样复制、不解密，建快照不调用密钥环；快照实例与主实例共用同一个密钥环
  （信封的 AAD 绑定库名，快照库自己的库名解不开）；系统实体权限不放宽（设计指点 11）
- **生命周期与回收**：显式关闭即删快照库与登记；标签页会话归属的检出位在会话消失后可回收；启动时清理孤儿（设计指点 8，对应 `git worktree prune`）。
  首批六个后端提供 `dropStorage`，用于关闭与回收快照库
- **三端绑定**：Angular / React / Vue 同名同 API（设计指点 13）

### Out of Scope

- 三端 demo 的入口：demo 的工作树页对齐 GitHub Desktop，它没有「只读打开」这类操作（3.6 起的 worktree 是可写的）；
  demo 的 worktree 界面随可写检出位一起做（[US-314](US-314-writable-worktrees.md)）
- 可写检出位（epic-006 分期阶段 5）与往非 active 线写的原语（阶段 4）
- 实时：快照是建立时刻的数据，`refresh()` 即重建
- 跨设备、进同步
- DevTools 连接只读实例：DevTools 只连一个实例（epic-006 现状 9）
- 不可达提交：restore 拒绝的那一类，这里同样拒绝
- 全文搜索：搜索插件要往快照库写 FTS 索引，只读实例不装它
- QueryCache 实体：它们的表要 querycache、sync、远端插件一起才连得上，不进快照

## 交付阶段

| 阶段 | 交付                                                                                                                                                                                                                  | 状态 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| A    | 核心前置（克隆实体类不再泄漏多对多中间表、`cloneEntityClasses` 公开、`readOnly` 与 `AiaoRxReadOnlyError`、生成类清单、快照原语声明）；PGlite 与 SQLite 系的快照原语；登记表；分支视图与只读实例；一致性套件接六个后端 | ✅   |
| B    | 提交视图                                                                                                                                                                                                              | ✅   |
| C    | 生命周期与回收：六个后端的 `dropStorage`、Web Locks、`prune()`、启动清理、`attach()`                                                                                                                                  | ✅   |
| D    | 三端绑定、文档                                                                                                                                                                                                        | ✅   |

## 验收标准

| #   | 阶段 | 前置条件                                       | 操作                                               | 预期结果                                                                                                                                                   | 状态 |
| --- | ---- | ---------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | A    | 两条分支各有提交与未提交变更                   | 打开另一条分支的只读检出位                         | 每张业务表与「切过去读到的数据」逐行一致；当前 active 分支、工作树、业务表都不变                                                                           | ✅   |
| 2   | A    | 只读检出位已打开                               | 在它上面 save / remove / reorder / 批量写 / raw 写 | 公开写入口抛 `AiaoRxReadOnlyError`；适配器层的写被只读钩子与引擎封印拒绝；快照库与主库都不变                                                               | ✅   |
| 3   | A    | 主实例装了 workspace 插件                      | 在只读实例上查询并实例化实体                       | 主实例实体缓存里没有这些实体；草稿缓存不新增条目                                                                                                           | ✅   |
| 4   | A    | 有加密字段的实体                               | 打开只读检出位                                     | 快照库里每个密文都是主库已有信封的逐字节拷贝；建快照不调用密钥环                                                                                           | ✅   |
| 5   | A    | 只读检出位已打开，主库随后又写入               | 读只读检出位；再 `refresh()`                       | 先读到的仍是建立时刻的数据；`refresh()` 后与新状态一致                                                                                                     | ✅   |
| 6   | B    | 当前分支上一个可达的历史提交                   | 打开提交视图                                       | 已跟踪实体的数据与「那次 `commit()` 刚完成时读到的数据」逐行一致                                                                                           | ✅   |
| 7   | B    | 不可达的提交                                   | 打开提交视图                                       | 拒绝，原因与 restore 的 `unreachable_target` 同口径                                                                                                        | ✅   |
| 8   | C    | 只读检出位已打开                               | `close()`                                          | 快照库与登记都删除                                                                                                                                         | ✅   |
| 9   | C    | 标签页会话归属的检出位，所在标签页已关闭或崩溃 | 任一标签页启动，或调 `prune()`                     | 该检出位被回收；其它标签页仍在用的不受影响                                                                                                                 | ✅   |
| 10  | C    | 持久归属的检出位                               | 刷新页面                                           | 仍在登记里，可直接打开                                                                                                                                     | ✅   |
| 11  | D    | 三端绑定                                       | 对照三端 API                                       | 同名同 API（`tri-framework-check`）                                                                                                                        | ✅   |
| 12  | —    | 门禁                                           | 收尾                                               | 首批后端的真库比对、三端单测与 e2e、`audit:api-surface`（基线随提交）、`audit:requirements` 全绿（PR #122 合入时的 `ci / setup`、各 test lane 与三端 e2e） | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

阶段 D：三端绑定（AC11：三端入口同名导出 `useWorktrees` 与 `WorktreesResource`）与文档已交付。
AC1～AC10 由 `worktreeConformanceSuite` 在六个后端上验（PGlite / sqlite-wasm / wa-sqlite / sqlite / sqliteai / Electron）。
AC8 的「快照库删除」另由六个后端各自的 `drop-storage.spec.ts` 对真实存储验；AC9 的「任一标签页启动」由插件的
`worktree-startup-prune.spec.ts` 验：既有库的连接期判定有孤儿（会话归属或没建完、且锁没人持有）时，连上之后在后台回收一次；没有孤儿、未启用的库、没配快照库的实例与新库都不回收。
AC3 的两半都由一致性套件验：主实例实体缓存的隔离；草稿缓存——workspace 插件装在主实例上，新草稿只在主实例的
`ENTITY_LOCAL_NEW` 上记（`ENTITY_LOCAL_CREATE` / `ENTITY_LOCAL_REMOVE` 是删草稿），套件断言在只读实例上查询、新建实例时，
主实例上不派发业务实体的 NEW（新建实例那条 NEW 落在只读实例自己身上；打开时主库写登记行派发的是系统实体的事件，
草稿缓存不收系统实体）。
官方 sqlite 与 sqliteai 的快照库在一致性套件里平时用内存档，只有 AC10 那条用例经套件上下文的
`createDatabaseWithPersistentSnapshots` 落到 OPFS：这两个后端的 OPFS 只能在专用 Worker 里开，一个快照库一个 Worker，
整套用例都这么建时，覆盖率验收里 sqlite 组的 Chromium 内存从平均约 0.95 GB 涨到约 2.3 GB（峰值约 3.9 GB），只在 AC10
用 OPFS 时约 0.95 GB。快照的读写与封印跟存储档位无关，真实存储的删除仍由 `drop-storage.spec.ts` 对 OPFS 验。

## 设计决定

owner 2026-10-16 确认，与 US-312 同在 PR #122 交付：

1. **快照库**：与主库同类后端、独立库名。大库不吃内存，关闭即删，持久归属刷新后还在。
2. **API 落点**：工作树插件，`rx.workingTree.checkouts`。检出位登记是它的第 11 张系统表，三端绑定沿用
   `rx-plugin-working-tree-{angular,react,vue}`。
3. **第二实例的实体类**：同一个实体类不能注册到两个实例（[`entity-manager.ts`](../../../packages/rx/src/entity/entity-manager.ts)：
   `is registered with multiple AiaoRX instances`）。用 `cloneEntityClasses()`，已从 `@aiao/rx/testing` 提为主入口公开 API，
   不放宽注册限制。
4. **首批后端**：PGlite 与 SQLite 系（pglite / sqlite / sqlite-wasm / wa-sqlite / sqliteai / electron），与捕获、提交两套 conformance 同口径。
5. **范围修正**：只读视图不含全文搜索与 QueryCache 实体；AC4 判据为「密文是主库已有信封的逐字节拷贝、建快照不调用密钥环」；
   AC6 判据为「那次提交刚完成时读到的已跟踪实体数据」——v1 的 restore 从不重写业务表，拿它当判据证明不了什么。
6. **只读三层防线**：核心 `readOnly`、只读捕获钩子、引擎封印。
7. **删库能力**：首批六个后端都新增 `dropStorage`；按当前配置删不掉的，由 `canDropStorage()` 在建快照之前拒绝。
8. **demo 不提供只读入口**（owner 2026-10-17 确认）：三端 demo 的工作树页对齐 GitHub Desktop，它没有「只读打开」，
   只看数据也不是用户会走的流程；只读检出位作为库能力交付，demo 的 worktree 界面随可写检出位做（[US-314](US-314-writable-worktrees.md)）。

## 技术笔记

以下由读源码确认，标「推断」的除外。

- **命名**：运行时导出用 epic-006 术语表的 `Worktree*` 前缀。工作树插件的 commit 套件已有一道守卫：包入口的运行时导出与
  `WorkingTreeManager` 原型上的方法都不许匹配 `/checkout|detach/i`；`rx.workingTree.checkouts` 是实例字段，不受它限制。
- **快照实例的适配器显式配置**：主实例的适配器工厂没有取用口（`AiaoRx.#adapters` 私有），而且照搬不安全——demo 的 SharedWorker
  按外层库名或常量命名，Worker 里的 `SqliteClient.init()` 已初始化就直接返回，第二个实例会悄悄连到主库上。
  插件选项 `worktrees: { adapter: db => …, plugins?: [...] }` 提供工厂，工厂按 `db.config.dbName` 定存储位置（先例：
  `rx-plugin-replay` 的 `createRecordingDb`）；`open()` 校验快照适配器与主适配器同名。快照库的逻辑库名为
  `wt-` 加 24 位十六进制（主库库名与检出位 id 的 SHA-256 前缀）：wa-sqlite 的 VFS 把库名限在 49 字节以内（含版本后缀），
  Electron 宿主只认 `[A-Za-z0-9._@-]`，主库库名原样拼进去两边都会被拒。登记行记着库名，回收按登记行找库。
- **快照实例**：克隆实体类（`log: false`，快照库不建变更日志触发器），`syncOverrides` 全部本地、`SyncType.None`，
  `multiInstance: false`，`readOnly: true`，外加一条只在快照库上登记的标记迁移，误打开主库时立即失败。只装读侧插件
  （tree、graph），不装 history / sync / workspace / working-tree / storage / search。实体缓存、NEW 事件天然按实例隔离。
- **复制哪些实体**：主实例 `config.entities` 去掉系统表、QueryCache 实体、主适配器是远端的实体，以及 `SchemaManager`
  生成的类（多对多中间表、图的边）——快照实例的 `SchemaManager` 会自己再生成，数据按命名空间与名字对上复制。
  `log: false` 的实体照常复制（如 `StorageFileMeta`），增量不碰它们，与真实切换一致。
- **建快照**：主库一个读事务里同时读出业务表的存储形态（加密列保持信封）与 `branch_tip_point` /
  `compute_branch_transition_actions`（当前 active tip → 目标点）；快照库一个写事务原样插入行、再应用增量。
  不能用 `mergeChanges`：它先解密再加密、要密钥已解锁、按变更日志编码再编码一次，还会读回每一行进实体缓存并派发事件。
  新增适配器原语（PGlite 与 SQLite 系各实现一份）：
  - `readWorktreeSnapshotPage(executor, Entity, after, limit)`：SQLite 按 rowid 分页读 `SQLiteCompatibleType` 原值；
    PGlite 经 `to_jsonb(t)::text` 读、`jsonb_populate_recordset` 写，避免时间戳丢微秒
  - `importWorktreeSnapshot(batches)`：一个事务；增量复用 `convertSwitchResultToSql` / `applySwitchActions`，加「信封直通」开关
    （不解密、信封原样写，加密列遇到明文直接抛）；不派发事件、不进缓存；装了捕获钩子就拒绝（不进受信写矩阵）
  - `adoptWorktreeEncryption(source)`：快照适配器沿用主适配器的密钥环——信封的 AAD 含 `databaseNamespace`（即库名），
    快照库自己的库名解不开；同一基类的实例之间可直接交接
  - `sealWorktreeReadOnly()`：SQLite `PRAGMA query_only = 1`；PGlite `SET default_transaction_read_only = on`，且此后每个事务
    开头 `SET TRANSACTION READ ONLY`——会话默认值能被一条 `SELECT set_config(…)` 改掉，事务级只读在事务执行过查询之后就改不回来
  - `dropStorage()`（阶段 C）：断开之后才删，库不存在时什么都不做。PGlite 删 `memory` 与 `idb://`（IndexedDB 库
    `/pglite/<库名>` 连同恢复簿记），别的上下文还开着就拒绝；sqlite-wasm 的 `idb` 系删独立的 IndexedDB 库，`opfs` 删库文件与旁文件；
    wa-sqlite 的 IDB 系 VFS 在以 VFS 命名的共用库里按路径删记录（那个库别的库也在用，不能整库删），OPFS 系删库文件与旁文件；
    sqlite / sqliteai 开 OPFS 时删库文件与旁文件；Electron 经宿主的 `drop` 请求删库文件与 `-wal` / `-shm` / `-journal`
    （先删旁文件、最后删库文件），宿主上还有会话开着同名库（按小写比，macOS 与 Windows 的文件系统不分大小写）就报 `database_busy`
  - `canDropStorage()`（阶段 C）：只看配置、不碰存储。删不掉的配置——sqlite-wasm 的 `fs-handle`、wa-sqlite 的
    `AccessHandlePoolVFS`、PGlite 的其余数据目录、Electron PGlite（数据目录在宿主上，宿主还没有删目录的请求）——答 `false`，
    快照工厂在连接之前以 `unsupported_adapter` 拒绝：建得出却删不掉的快照库关闭时抛错、之后每次回收都报错，
    而先删一次来试会删掉还没验明身份的库（工厂配错、指到主库存储时那就是主库）
- **桌面线协议的 `drop`**：不依附会话，先握手再发；加入它没有抬高 `DESKTOP_HOST_PROTOCOL_VERSION`——老宿主不认识它，
  在任何副作用之前以 `protocol_violation` 拒绝。demo 主进程的请求种类闭集与 preload 的内联副本一并加上 `drop`。
  Tauri 的 Rust 宿主自 [US-042](../core/US-042-remove-account-data-from-device.md) 起也认 `drop`（同样先删旁文件、按小写比会话），
  `AiaoRxAdapterTauri` 实现了 `dropStorage()`；它没有快照原语，仍不是快照库的候选。
- **比对口径**：快照与「切过去读到的数据」逐行比对时去掉 `ENTITY_BOOKKEEPING_FIELDS`：切换写回的行 `updatedAt` 取写入时刻。
- **只读三层**：(1) 核心：`AiaoRxOptions.readOnly`、`AiaoRx.readOnly`，`Repository.create/update/remove/reorder`、
  `EntityManager` 的 save / saveMany / removeMany 与 `notifyExternalUpdate` 在权限判定之前抛 `AiaoRxReadOnlyError`；
  (2) 建完后给快照适配器装只读捕获钩子：`mergeChanges` / `switchBranch` / `upsertMany` / `deleteByIds` / 外部通知一律拒，
  raw 写沿用 `raw-write-judgment.ts` 的写语句判定、SELECT 放行，另拒 `PRAGMA` / `SET`（引擎封印本身就是一条会话状态，
  一句 `PRAGMA query_only = 0` 就能解开；主库口径里它们在白名单上）；(3) 引擎封印兜住直接打到适配器的写（如图的边）。
  经执行器下发的语句（`adapter.transaction(executor => executor.query(…))`）是适配器自己的通道，封印防不住从这里解开——
  只读检出位防的是误写，不是蓄意改连接配置的代码。
  SQLite 系封印之后开事务改用延迟的 `BEGIN`：Electron 宿主默认的 `BEGIN IMMEDIATE` 要拿写锁，`query_only` 下连读事务都开不了。
- **多对多中间表**：生成的中间表元数据不带 `log`，默认记日志；两端都是 `log: false` 时中间表也不记
  （快照实例的实体全是 `log: false` 的克隆，否则封印后 SQLite 带日志的事务要重建它的触发器，会被拒）。
  一致性套件接多对多时还暴露了一个既有缺陷，已一并修掉：解绑后保存，中间行留在根实体的待删集合里，切走再切回来
  那一行被切换插回，下一次哪怕只改一个标量的 `save()` 都会把它再删一遍。
- **登记表**：[`Worktree`](../../../packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts) 定义当前字段、模式与表集标识，
  命名空间为 `rx`，使用系统权限与 `log: false`。缺失的贡献表由 `AiaoRx.#ensureSystemTables` 补建。
  顺序不变量：先写登记行再建库，先删库再删登记行；不在本文复制容易随可写检出位演进而过期的字段清单。
- **提交视图**：`selectRestoreReplayPath()` 取可达路径（取不到即 `unreachable_target`，与 restore 同口径），
  `findFirstReplayIncompatibility(path)` 预检，`assertCommitGraphIntact`。算法：先把 active 分支的 `WorkingTreeEntry` 反向，
  回到 HEAD 的投影；再从 HEAD 沿路径往回，逐个提交反向应用它的变更单元；用 `get_switch_version_actions` 折叠后叠到当前分支的
  快照上。有进行中或冲突的 restore 会话时拒绝（`restoring_working_tree`）：恢复出来的条目的 `inversePatch` 是目标提交自己的旧值，
  不是 HEAD 的值，撤销它们回不到 HEAD。阶段 B 核实：工作树条目与提交单元都经 `decodeAiaoRxChangePatch` 解码，与变更日志同形，
  切分支的 SQL 生成两者都吃；单元里的 `entityId` 是字符串（整数主键是编码信封），先 `decodeAiaoRxChangeEntityId` 还原再拼增量键。
  同一身份在一条分支上至多一条工作树条目（唯一索引），撤销与顺序无关；跨提交按时间编号后逆向折叠，同一行取最早的旧值。
  可达路径在建快照的那个主库事务里重新算一次：登记之后 HEAD 可能又前进了。实现：`checkout/worktree-commit-view.ts`。
- **生命周期**：每个检出位一把**排他** Web Lock `rx-worktree:${主库 config.dbName}:${id}`，写登记行之前拿下、关闭或放开时还；
  标签页关掉或崩掉，浏览器替它还锁，「锁没人持有」即「没人在用」。阶段 C 把原先的共享锁改成排他锁：快照库的存储本身是单上下文的
  （OPFS 同步访问句柄、PGlite 数据目录），一个检出位同一时刻只能在一处打开，`attach()` 拿不到锁即 `in_use`，不分后端。
  `close()` 断开、删库、删登记行再还锁；`release()` 只断开与还锁，持久归属的留给 `attach()`、会话归属的留给 `prune()`。
  `prune()` 以 `ifAvailable` 试锁，拿到且归属为 `session` 或仍是 `building` 的才回收；`persistent` 且 `ready` 的保留。
  回收前先用空实体集连一次快照库：标记迁移在不是快照库的已有库上当场失败，工厂配错指到主库存储时报错而不是把主库删掉；
  建快照失败时没连上的库一个字节都不删，理由相同，但登记行留作 `building` 交给下一次 `prune()`——适配器在连接期建库，
  连接失败时库可能已经落盘，删了登记行就是一个谁也找不到的库。建快照的最后一步（封印之前）在快照库自己的 `rx_migration`
  里写一行哨兵：连一个不存在的库就是建一个空库，标记迁移在新库上不跑 `up()`，`attach()` 连上之后查不到哨兵即 `not_found`
  并连带回收登记行，而不是交回一张张空表。`refresh()` 收不干净旧视图时（删库撞上占用）把新视图一并关掉再报错。启动清理的判定放在连接期本来就开的引导事务里（`bootstrapExisting()`）：读一次登记表，再用 `navigator.locks.query()` 看候选的锁有没有人持有，确有孤儿才在适配器连上之后（`adapterConnected$`）跑一次 `prune()`。不在连上之后无条件回收：另一个连接的 `connect()` 开头先拿系统迁移的排他锁、拿不到就失败，连上之后多开的那一笔事务正赶上它时它就连不上（Angular demo 失败现场归档的第二连接因此挂过，e2e 稳定复现）。
  Node 26 起自带 `navigator.locks`（进程即会话），原先「Node 没有 Web Locks 就拒绝 `session`」不再需要；运行时真没有时报
  `locks_unavailable`。`attach()` 校验 `schemaFingerprint`，应用的实体结构变了报 `schema_mismatch`。
  后台回收失败只打到控制台：没有调用方接得住，留下的快照库下一个连接纪元再试。
- **三端绑定**：插件核心出 `createWorktreeCommands` 与异步状态（后发请求胜出，与 `working-tree-commands.ts` 同形），
  三端各一个 `useWorktrees()`；打开的视图把 `view.rx` 交给各端现成的 Provider（React `AiaoRxProvider`、Vue `provideAiaoRx`、
  Angular 组件级 `{ provide: AiaoRx }`），现有查询 hook 与 rx-model 的实体列表照用；`deriveEntityCapabilities` 认 `rx.readOnly`，
  只读时不出写控件。demo 的快照适配器走主线程 IDB VFS（先例：`replay-recording.ts`）。
- **阶段 D 的发现**（做 demo 时揪出、一并修掉）：
  - 核心系统实体每个实例都登记，只读检出位一开，主实例上 `AiaoRxBranch.find()` 这类静态调用就报多实例，三端查询 hook 走的都是它。
    静态解析改为：同一个类挂在只读与可写实例上、可写的恰好一个时落到可写的那个；两个可写实例共用一个类照旧报错
  - 复制筛选原先只认同步配置里有本地一侧的实体，存储插件的 `StorageFileMeta` 只声明了 `type: None`（插件经库级本地适配器读写它），
    被漏掉；现在只排除只有远端一侧的实体与查询缓存实体
  - VTable 接键盘焦点的隐藏输入框不带标签，axe 判 `label`（critical）：此前没有用例在实体列表上跑 axe。三端共用的 `createListTable`
    建完表给它补可读名
  - 三端把 `view.rx` 交出去的方式：React 嵌套 `AiaoRxProvider`；Vue 右栏组件里 `provideAiaoRx`，视图放 `shallowRef`（AiaoRX 的私有字段
    过不了深层响应式代理）；Angular 经 `NgComponentOutlet` 的注入器 `{ provide: AiaoRx }`。React 的对话框外壳只认面板 DOM 里发出的
    Escape：React 事件沿组件树冒泡，实体列表经 portal 开的对话框按 Escape 不该连查看器一起关

## 实现文件

- `packages/rx/src/entity/clone-entity-classes.ts` — 公开的实体类克隆（关系表单独一份）
- `packages/rx/src/AiaoRx.ts`、`rx.interface.ts`、`AiaoRxError.ts`、`repository/Repository.ts`、`entity/entity-manager.ts` — `readOnly` 与 `AiaoRxReadOnlyError`
- `packages/rx/src/schema/SchemaManager.ts` — 生成类清单
- `packages/rx/src/entity/many-to-many-entity.ts` — 两端都不记日志时中间表也不记
- `packages/rx/src/entity/relation-cache.ts`、`entity-status.ts`、`entity-manager.ts` — 保存删掉的中间行不再待删
- `packages/rx/src/rx-adapter.ts`、`worktree-snapshot.interface.ts` — 快照原语声明（`Worktree*` 类型）、`dropStorage` / `canDropStorage`
- `packages/rx-adapter-sqlite-core/src/worktree/`、`packages/rx-adapter-pglite/src/worktree/` 与两个适配器类 — 快照原语、
  引擎封印；两边的 `convertSwitchResultToSql` 与写入值转换加信封直通开关；`dropStorage` / `canDropStorage`（阶段 C）
- `packages/rx-adapter-sqlite-core/src/worktree/drop-storage.ts` — SQLite 系共用的删 IndexedDB 库与删 OPFS 文件（占用时退避重试）
- `packages/rx-adapter-sqlite-core/src/desktop/desktop-host-protocol.ts`、`desktop-sqlite-client.ts`、
  `packages/rx-adapter-electron/src/electron-sqlite-host.ts` — 桌面线协议的 `drop` 请求与宿主的删库
- `apps/dev-rx-electron/src-electron/desktop-host-request-guard.ts`、`preload.ts` — 请求种类闭集加 `drop`
- `packages/rx-plugin-history/src/switch-branch-actions.ts` — 任意两点之间的增量计算（复用）
- `packages/rx-plugin-working-tree/src/checkout/` — 登记表、建快照、只读钩子、提交视图、生命周期、`WorktreeManager`
- `packages/rx-plugin-working-tree/src/working-tree/testing/` — 检出位一致性套件 `worktreeConformanceSuite`，接六个后端
  （各后端 `src/__tests__/worktree-conformance.spec.ts`；快照库的适配器由各自测试工厂的 `create*WorktreeAdapter` 造）
- `scripts/audit/working-tree-suite-callsites.mjs` — 调用点门禁从 6 × 2 扩到 6 × 3
- `packages/rx-plugin-working-tree-{angular,react,vue}` — `useWorktrees()`
- `packages/rx/src/entity/entity-manager.ts` — 只读实例不跟可写实例抢共用类的静态解析
- `packages/rx-model/src/entity-capabilities.ts`、`entity-table/` — 只读能力推导；建表后给 VTable 的焦点输入框补可读名
- 三端 demo 不提供只读入口（见设计决定 8），worktree 界面随 [US-314](US-314-writable-worktrees.md)
- `website/docs/plugins/rx-plugin-working-tree/README.md`、`website/docs/collaboration/branch.md` — 只读检出位文档

## 消费边界与扩展准入

`Done` 只表示本故事的实现与 AC 已合并，快照库路径的消费价值尚不足以支持继续扩展：

- 库内没有消费方：`apps/`、`packages/`、`modules/` 里除测试与工作树插件自身之外，没有任何地方调用 `checkouts.open()` / `checkouts.attach()`
  （`git grep -nE "checkouts\.(open|attach)\("` 复验）；三端 demo 也不提供只读入口（设计决定 8）。
- 库本来就按分支保存未提交改动（[epic-006](../../epics/epic-006-working-tree-commits.md) 现状 3），切分支不必先清空工作树；
  [US-314](US-314-writable-worktrees.md) 的可写检出位又覆盖了「同时停在另一条线上」的大部分用途。只读检出位独有的只剩三项：
  同一页面开第二个实例并排看、不占用分支、不建分支就看某个可达提交。
- 快照库这条路径（只读三层防线、四个快照原语、登记 / 锁 / 回收）已经发布：`checkouts` 从 `@aiao/rxdb-plugin-working-tree@0.0.29`
  （改名前的包名）起随包发布，`@aiao/rx-plugin-working-tree` 从首发的 0.0.30 起都有，也没有标成实验性。撤掉它是破坏性变更：
  按[版本策略的废弃周期](../../versioning-policy.md#3-废弃周期)先标 `@deprecated`、再附迁移说明移除，还要安排清理设备上已建出的快照库。
- `dropStorage()` / `canDropStorage()` 不随这条路径撤：[US-042](../core/US-042-remove-account-data-from-device.md) 已把它们登记为受支持的移除入口。

**当前处置**：按 owner 决定保留现状、不再扩展；1.0 首发前评估是否撤掉快照库路径，评估要计入上面的破坏性变更代价。
**扩展准入**：出现具名消费方，或 1.0 前评估认定三项独有能力值得做公开 API 承诺后，另行立项；不将当前 `Done` 视为新范围已获授权。

## References

- [PR #122](https://github.com/aiao-io/aiao/pull/122)（squash `b109ba33`）— 交付
- [epic-006 场景二：不切换就预览或对比](../../epics/epic-006-working-tree-commits.md#场景二不切换就预览或对比)
- [epic-006 共同前提：不切换也能读到另一条线](../../epics/epic-006-working-tree-commits.md#共同前提不切换也能读到另一条线)
- [epic-006 设计指点](../../epics/epic-006-working-tree-commits.md#设计指点)
- [epic-006 分期与解锁条件](../../epics/epic-006-working-tree-commits.md#分期与解锁条件)
- [US-312 不切换分支就对比两条分支、预览一次合并](US-312-branch-compare-merge-preview.md)
