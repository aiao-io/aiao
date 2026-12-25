---
id: US-249
title: sqlite-wasm 主线程 + IndexedDB 的锁等待超时之后，迟到的锁当场放掉，没拿到访问锁按忙处理
status: Done
priority: High
epic: epic-006-working-tree-commits
created: 2026-12-17
updated: 2026-12-24
tags: [adapter, sqlite-wasm, indexeddb, web-locks, flaky-ci, admin]
---

<!--
INVEST 检查清单:
- [x] Independent: 换 `idb` 档 VFS 的锁逻辑（协议与锁名不变），sqlite-core 的 `COMMIT` 撞上写锁时退避重发；不动 Admin 代码
- [x] Negotiable: 接管方式（子类 + 父类锁空转）与提交重试的做法在技术笔记里定案
- [x] Valuable: Admin 工作台开库时偶发卡在「正在打开」，CI 全栈 e2e 同一提交 4 轮挂 3 轮
- [x] Estimable: 一个锁协议模块、一个 VFS 子类、存储加载器换 `vfsFn`，sqlite-core 提交一处
- [x] Small: 一个 PR 内完成
- [x] Testable: 在真实 Chromium 里推迟锁的批下复现两种报错与提交时的超时；协议单测覆盖三种策略的每一步
-->

# 用户故事：主线程 IndexedDB 的锁等待超时之后

## 作为/我想要/以便

**作为** 在浏览器主线程用 sqlite-wasm + IndexedDB 的应用开发者
**我想要** 锁等待超时之后，晚到的锁不被记账占着，没拿到的锁不被当成拿到
**以便** 主线程卡顿或标签页相争时，事务要么照常提交、要么以带类型的超时失败，不留下挡住后续提交的锁

## 病灶

[US-241](US-241-sqlite-wasm-cross-connection-write-wait.md) 让主线程上每次锁等待最多 250 毫秒，序幕遇到 `SQLITE_BUSY` 退避重试。
锁协议本身来自 `@subframe7536/sqlite-wasm` 1.3.1 打包的 wa-sqlite `WebLocksMixin`，它的超时处理有两处缺陷：

- **超时之后才批下的锁照样记账。** `#acquire` 超时只交回「没拿到」，不管之后批下的锁；回调照样把放锁函数记进状态，锁一直占着。
  门锁这样漏掉之后，自己提交要的门锁独占锁永远拿不到，`COMMIT` 持续报 `database is locked`。
- **开读时不看访问锁拿没拿到。** NONE → SHARED 的 `await this.#acquire(lockState, 'access', SHARED)` 不看结果，
  没拿到也进入共享态；升保留锁时调用空的放锁函数抛 `TypeError`，被兜成 `SQLITE_IOERR_LOCK`，即 `disk I/O error`。

主线程被长任务占住时，锁在浏览器里已经批下，回调却排在超时之后执行，不需要第二条连接也会触发。CI 上的表现：

- PR #307 的 [run 49941338644](https://github.com/aiao-io/rxdb/actions/runs/49941338644) 第 1、2 轮分别挂在 vue-en 2/3 与 angular-en 2/3，
  `review-comments.spec.ts:126` 等用例的 `enterWorkbench` 等不到 `branch-chip`，页面技术详情是 `COMMIT;` 报 `database is locked`。
- [run 49973642963](https://github.com/aiao-io/rxdb/actions/runs/49973642963) 第 1 轮 react-en 2/3（`review-stages.spec.ts:110`）报
  `PRAGMA write_hint; BEGIN IMMEDIATE;` 的 `disk I/O error`；第 2 轮 angular-en 2/3（`orders.spec.ts:662`）装变更触发器的 `COMMIT;` 报 `database is locked`。
- #306 的 [run 49756106040](https://github.com/aiao-io/rxdb/actions/runs/49756106040) 第 1 轮 angular-en 2/3 同一条 `review-comments.spec.ts:126`。

两处缺陷修掉之后还剩一处：**`COMMIT` 撞上的超时没有重试。** 主线程被长任务占住时，提交要的独占门锁同样会在等待上限之后才回调，
VFS 交回 `SQLITE_BUSY`，`COMMIT` 报 `database is locked`。sqlite-core 只给序幕退避重试，`COMMIT` 一报错就回滚、整笔事务失败，
Admin 开库停在「正在打开」。按 SQLite 的语义，`COMMIT` 报 `SQLITE_BUSY` 时事务仍开着，重发 `COMMIT` 即可。

## 范围边界

### In Scope

- `idb` 档的 VFS 换成 `IDBBatchAtomicVFS` 的子类，跨连接锁由适配器实现：锁名 `lock##<文件>##<锁>` 与升降级协议同 wa-sqlite，
  `exclusive`、`shared`、`shared+hint` 三种策略都保留
- 等待超时之后批下的锁当场放开；每一步取锁都看结果，没拿到交回 `SQLITE_BUSY` 并退回原级别，交给 sqlite-core 已有的序幕退避
- 父类刷新或同步 IndexedDB 出错时，语句以 `disk I/O error` 失败而不挂住，跨连接的锁照样放开
- 主线程与 Worker 传输走同一个存储加载器，一起换
- sqlite-core 的 `COMMIT` 撞上写锁（`SQLITE_BUSY`）时按序幕同一组退避只重发 `COMMIT`，不回滚、不重跑事务体；
  收尾装回触发器那一批与 `COMMIT` 分开发，那一批自己报忙时不接着发 `COMMIT`，照原错误回滚；
  退避用尽交回 `transactionBusyError`（主线程 `idb` 为 `lock_timeout`）并回滚。SQLite 家族各适配器共用这段基类代码

### Out of Scope

- Admin 开库流程把 `lock_timeout` 当成可以重试的错误：属于 Admin 侧的加固
- 其他 VFS（`opfs`、`idb-memory`、`fs-handle`、内存）与其他后端
- 向上游提交修复：做法与范围先在本仓库验证

## 验收标准

| #   | 前置条件                                                | 操作                                                                               | 预期结果                                                                                                                                                                                 | 状态 |
| --- | ------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 主线程 `idb`，开读时的共享访问锁迟于等待上限才批下      | 写一笔事务                                                                         | 照常提交，不报 `disk I/O error`；空闲之后这个库文件不留任何 VFS 锁                                                                                                                       | ✅   |
| 2   | 门锁在连接空闲时迟于等待上限批下                        | 之后再写两笔                                                                       | 都提交，不报 `database is locked`；空闲之后不留锁                                                                                                                                        | ✅   |
| 3   | 写提示锁在连接空闲时迟于等待上限批下                    | 之后再写一笔                                                                       | 照常提交，不卡住；空闲之后不留锁                                                                                                                                                         | ✅   |
| 4   | 同一个库的另一条连接一直占着写事务                      | 写入                                                                               | 等过上限以 `lock_timeout` 失败；放开之后照常写入，空闲之后不留锁（US-241 AC#3 的语义不变）                                                                                               | ✅   |
| 5   | 锁协议单元用例，真实 `navigator.locks` 与迟到批下的替身 | 三种策略各级升降、提交时等读者、热日志回滚、查保留锁、文件关闭、`LockManager` 报错 | 每一步占着的锁与 wa-sqlite 相同；等过上限交回 `SQLITE_BUSY` 且不留锁；迟到的锁当场放开；升级途中没拿到或 `LockManager` 报错时退回原级别，回滚热日志没拿到独占访问锁时仍持共享访问锁      | ✅   |
| 6   | 本仓库交付 PR 的 CI                                     | Admin 全栈 e2e 各片                                                                | 不再出现开库撞锁（`database is locked` / `disk I/O error`）导致的 `branch-chip` 超时                                                                                                     | ✅   |
| 7   | 主线程 `idb`，开读时刷新 IndexedDB 元数据出错           | 写一笔事务                                                                         | 以 `disk I/O error` 失败而不挂住；跨连接的锁全部放开，同库的另一条连接照常写入                                                                                                           | ✅   |
| 8   | 主线程 `idb`，提交时的独占门锁迟于等待上限才批下        | 写一笔事务                                                                         | 退避后重发 `COMMIT`，照常提交，不报 `database is locked`；迟到的锁当场放开，空闲之后不留锁                                                                                               | ✅   |
| 9   | sqlite-core 事务单元用例，替身客户端                    | `COMMIT` 第一次报忙、一直报忙、收尾装回触发器时报忙、报的不是忙                    | 第一次报忙只重发 `COMMIT`，不回滚、事务体只跑一次；一直报忙时退避用尽交回 `transactionBusyError` 并回滚，连接照常可用；收尾那一批报忙不接着发 `COMMIT`；不是忙的错误不重发，照原错误回滚 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～#4、#7：[`idb-lock-late-grant.spec.ts`](../../../packages/rx-adapter-sqlite-wasm/src/__tests__/idb-lock-late-grant.spec.ts)。
  把存储加载器换回上游的 `vfsFn` 跑同一份用例，AC#1～#3 三条都红，AC#4 照常通过。
  AC#1～#3 还断言推迟确实发生、迟到的锁批下时回调当场放开它，推迟落空时不会空过。
- AC#5：[`idb-vfs-locks.spec.ts`](../../../packages/rx-adapter-sqlite-wasm/src/__tests__/idb-vfs-locks.spec.ts)。
- AC#8：同在 [`idb-lock-late-grant.spec.ts`](../../../packages/rx-adapter-sqlite-wasm/src/__tests__/idb-lock-late-grant.spec.ts)，推迟的是提交时的独占 `gate`。
  sqlite-core 换回一次发出 `${log_commit}\nCOMMIT;`、不重试的写法跑这条用例，事务以 `COMMIT;` 报 `database is locked` 失败。
  推迟在事务体写完之后才装：开库之后后台的变更查询还要提交，装早了推迟会落在那笔事务上，被测的写入照常提交，用例空过。
- AC#9：[`AiaoRxAdapterSqliteBase.spec.ts`](../../../packages/rx-adapter-sqlite-core/src/__tests__/AiaoRxAdapterSqliteBase.spec.ts) 的「COMMIT 撞上写锁（US-249）」一组；
  换回旧写法时，前三条（第一次报忙、一直报忙、收尾那一批报忙）都红。SQLite 家族各适配器跑共享套件的 `test` 目标照常通过。
- 验收入口：`pnpm nx test rx-adapter-sqlite-wasm`、`pnpm nx test rx-adapter-sqlite-core`。
- AC#6 修复之前（未通过）：本仓库两轮带本故事改动的 CI 的 Admin 全栈 e2e 各片。
  PR #9 末轮 [run 50095625956](https://github.com/aiao-io/aiao/actions/runs/50095625956) 没有开库撞锁；
  根提交的 main [run 50112672179](https://github.com/aiao-io/aiao/actions/runs/50112672179) 里 angular-en 1/3 的
  `conflict-merge.spec.ts:28` 仍在开库时等不到 `branch-chip`，页面技术详情是装变更触发器那一批的 `COMMIT;` 报 `database is locked`。
  该用例的浏览器上下文里只有一个页面，不是「别的标签页读得久」那种情形。频率从「同一提交 4 轮挂 3 轮」降到 2 轮 1 例，没有清零。
  两轮里其余失败（`acceptance-base.spec.ts:57` 退出清理、`branch-succession.spec.ts:500`、`local-decommission.spec.ts:261`、`protection.spec.ts:569`）
  的页面与 trace 里都没有 `database is locked` / `disk I/O error`，与本故事无关。
- AC#6 ✅：带上 `COMMIT` 退避重发（`fea35aa4`）之后，交付 PR #12 在提交 `15c6cafe` 上第一轮完整的 CI（[run 50478568411](https://github.com/aiao-io/aiao/actions/runs/50478568411)）Admin 全栈 e2e 的三端、`-en`、店面与整套流程各片全部通过，日志里没有 `database is locked` / `disk I/O error`，也没有靠重试转绿的用例（Admin 全栈配置不重试）。
  紧接着的提交 `2b97293a` 上又一轮完整的 CI（[run 50493731147](https://github.com/aiao-io/aiao/actions/runs/50493731147)）同样各片全部通过、日志里没有开库撞锁、没有重试，门禁通过。
  提交 `9a6ac98b` 上第三轮完整的 CI（[run 50506267725](https://github.com/aiao-io/aiao/actions/runs/50506267725)）同样各片全部通过、日志里没有开库撞锁、没有重试，门禁通过。
  提交 `2adc3fa2` 上第四轮完整的 CI（[run 50519915933](https://github.com/aiao-io/aiao/actions/runs/50519915933)）各片日志里同样没有开库撞锁；这一轮有三条用例失败（成员页折叠区被重绘收起、重新载入用例的预检等待太短、测试辅助路由读到已释放的响应），都与撞锁无关，已另行修正。
  按本条此前「没有清零」的口径，一轮干净不够：修复之前的完整运行里本就有一部分是干净的，要连续五轮完整运行（不算只重跑失败任务的那种）都没有开库撞锁才算通过：修复之前约四成的完整运行本就干净，连续五轮都干净靠运气的机会约为 0.4⁵，约百分之一；中间任何一轮出现开库撞锁就从零重数。
  提交 `b6434424` 上第五轮完整的 CI（[run 50530814774](https://github.com/aiao-io/aiao/actions/runs/50530814774)）各片全部通过、日志里没有开库撞锁、没有重试，门禁通过：修复之后连续五轮完整运行都没有开库撞锁，达到上面定下的口径。
  Admin 全栈 e2e 登录时在页面上记下每次 Web Locks 请求（锁名、模式与请求、批下、放开的时刻），`enterWorkbench` 等不到同步组或分支芯片时
  连同 `navigator.locks.query()` 的快照附进 Playwright 报告的 `web-locks.json`（[web-locks.ts](../../../rx-admin-template/packages/collaboration/e2e/support/web-locks.ts)），
  CI 的 `playwright-<矩阵键>` 产物里带着报告。父类锁名里 `##rx-private-` 后缀有几种，同一库文件就开了几条连接（正常开库只有一种）；
  跨连接的锁（`lock##<库文件>##<种类>`）批下之后没放开的就是漏放的那一把。
- 第一例的锁记录（PR #11 [run 50280793342](https://github.com/aiao-io/aiao/actions/runs/50280793342) 的 vue-en 1/3，同一条 `conflict-merge.spec.ts:28`，
  `playwright-admin-fullstack-vue-en-1` 产物里编辑者页面的 `web-locks.json`）排除了两种假设：
  - 不是第二条连接：319 条请求里父类锁名只有一种 `##rx-private-` 后缀，本页对这个库文件只开了一条连接。
  - 不是本连接漏放：出错的是装触发器那一批 `COMMIT` 的升级——本连接此刻持有 `hint` 与 `reserved`（独占），在页面时钟 `4721.5` 请求独占 `gate`，
    一直没批下，按等待上限被中止（之后 `4980.3` 按「升级没成，退回原级别」拿回共享访问锁）。本页记录里最后一次 `gate` 在 `4635.5` 放开，
    此后到中止没有任何一条 `gate` 被本页持有；之前每笔提交的独占 `gate` 都在 1～15 毫秒内批下。
  - 所以挡住它的是本页记录之外的客户端：同源里别的文档或 worker 持有、或排在它前面的 `gate` 请求。记录脚本在 `goto('/login')` 之后才装，
    登录之后又整页导航到 `/dashboard`，登录页那个文档的请求不在记录里；失败时的 `query()` 快照是一分钟之后取的，那时已经没有锁。
  - 补的诊断：[web-locks.ts](../../../rx-admin-template/packages/collaboration/e2e/support/web-locks.ts) 在请求被中止的那一刻另抓一份 `navigator.locks.query()`，
    把同名锁的持有者与排队者（含 clientId）和本页自己的 clientId 记在那条请求的 `blockers` 上；下一例出现时直接看出是哪个客户端。
- 第二例（PR #12 [run 50345410942](https://github.com/aiao-io/aiao/actions/runs/50345410942) 的 angular-en 第三片，`terms-walkthrough.spec.ts:93` 开库等不到 `branch-chip`）带上了 `blockers`：
  - 被中止的同样是装触发器那一批 `COMMIT` 的独占 `gate`；本页仍只有一种 `##rx-private-` 后缀。
  - `blockers.held` 里拿着这把独占 `gate` 的 clientId 等于本页自己（`self`），没有排队者；而本页记录里的跨连接 `gate` 申请全都放开了，最后一次在 `3627.7`，中止在 `3681.3` 之后。
  - 所以挡住它的不是别的标签页、文档或 worker，而是本页里一次没经 `navigator.locks.request` 实例方法的申请（例如直接调 `LockManager.prototype.request`），或浏览器在「批下」与「中止」之间的竞态。
  - 再补的诊断：记录器同时包住 `LockManager.prototype.request`（这类申请记 `viaPrototype`），跨连接的独占 `gate` 申请记下调用栈（`stack`）；下一例直接看出是哪段代码拿着它。
- 第三例（PR #12 [run 50424448221](https://github.com/aiao-io/aiao/actions/runs/50424448221) 的 angular-en 第二片，`review-comments.spec.ts:127` 开库等不到 `branch-chip`）：
  - 本页仍只有一条连接；没有 `viaPrototype` 申请，记录里所有批下的跨连接锁都放开了。
  - 这次卡住的是升级到 EXCLUSIVE 的第二步：独占 `gate` 等了约 100 毫秒才批下，紧接着申请的独占 `access` 等满上限被中止；
    中止那一刻的 `blockers.held` 里拿着独占 `access` 的又是本页自己。
  - 本页记录里此前的共享 `access` 已在升级到 RESERVED 时放开，独占 `access` 只有这一次申请：中止之后抓的快照看到的，很可能就是这次请求自己在中止时迟到批下的锁，
    真正挡住它的持有者在快照之前已经放开。中止之后的快照因此认不出挡路的客户端。
  - 再补的诊断：跨连接的锁等了 50 毫秒还没批下，记录器在等待期间每 25 毫秒抓一次同名锁的持有者与排队者，最近一次记在那条请求的 `waiting` 上；下一例看等待期间是谁拿着。
- 第四例（[run 50456319346](https://github.com/aiao-io/aiao/actions/runs/50456319346) 的 angular-en 第一片，`leave-workbench.spec.ts:211` 的 `enterWorkbench` 等不到 `branch-chip`）：
  - 页面技术详情同样是装触发器那一批的 `COMMIT;` 报 `database is locked`；本页仍只有一条连接，记录里此前的跨连接 `gate` 都已放开，之前每笔提交的独占 `gate` 都在几毫秒内批下。
  - 提交要的独占 `gate` 一直没回调，按上限中止；随后「退回原级别」重新申请共享 `access`，没有任何持有者，也等了一百多毫秒才批下。
  - 等待期间的 `waiting` 快照一次都没写出：它和锁回调跑在同一个主线程上，主线程被占住时两者一起排队。`blockers.held` 里的 `self` 是这次请求自己在中止时迟到批下的锁。
  - 结论：挡住提交的不是别的持有者，而是主线程被长任务占住，锁在浏览器里已批下、回调排在超时之后。这几例的共同点都是同一页面上 `COMMIT` 升级超时，
    于是把 `COMMIT` 撞上写锁的退避重发纳入范围（AC#8、#9，见技术笔记「提交撞上写锁」）。

## 后续：没人占的锁也会等到超时

AC#6 通过之后，Admin 订单页开库时又报过一次 `database is locked`，这次是连接途中的一条只读语句
（`SELECT * FROM sqlite_master WHERE type='table' AND name=? LIMIT 1;`）。前面的修复让超时之后不留锁、写事务与 `COMMIT` 会退避重试，
但超时本身仍可能是误判，而事务之外的读语句没有重试，误判一次就打不开库。

- **原因**：等待上限用定时器计。主线程请求锁之后被同步工作占住、超过上限时，锁在浏览器里已经批下，回调却可能排在到点的定时器后面，
  请求方先放弃了，把自己的卡顿当成锁被别人占着。只有一条连接、没有人持锁时也会发生。
- **改法**：定时器到点先不放弃，用不等待的共享请求（锁名 `rx-idb-lock##fence`，不挡任何人）再问一次同一个锁管理器；它按先后答复，
  这次答复到了、要的锁还没批下，才交回 `SQLITE_BUSY`。锁真被占着时只比上限多一次往返；上限没有调大，锁名与协议不变，放弃之后迟到的锁照旧当场放开。
  只让出一次事件循环不够：浏览器进程自己忙、请求还没处理时，锁照样来不及批下。
- **证据**：[`idb-lock-late-grant.spec.ts`](../../../packages/rx-adapter-sqlite-wasm/src/__tests__/idb-lock-late-grant.spec.ts) 的「主线程卡过等待上限，锁其实没人占」
  在真实 Chromium 里开库、发出锁请求之后占住主线程，改之前报出与 CI 逐字相同的错误；
  [`idb-vfs-locks.spec.ts`](../../../packages/rx-adapter-sqlite-wasm/src/__tests__/idb-vfs-locks.spec.ts) 的「自己这边卡过等待上限，锁其实没人占」逐把锁覆盖开读与提交，
  并核对锁真被占着时仍交回 `SQLITE_BUSY`。CI 那次失败没有留下锁记录，原因是按同样的报错与时序复现推断的。
- **排除**：同一页面断开再重开同一个库，上一条连接的锁在锁管理器的一次往返之内放开，不会挡住下一条连接。
- **开库途中锁真被占着（owner 2026-12-23 定，已解决）**：另一个标签页提交到一半卡住、占着闸门超过上限时，开库途中的语句按写事务同一组退避
  （`PRELUDE_BUSY_BACKOFF_MS`）逐条重来，锁放开就照常打开；一直不放时退避用尽，仍以原来的错误失败。做法见技术笔记「开库撞上别人占着的锁」。
  - 证据：[`idb-open-lock-backoff.spec.ts`](../../../packages/rx-adapter-sqlite-wasm/src/__tests__/idb-open-lock-backoff.spec.ts) 在真实 Chromium 里开两条连接，
    一条提交到一半占着锁超过上限再放开，另一条此时开库；另有新库、既有库开库途中每条语句第一次开读都撞锁，以及锁一直不放恰好试 8 次后失败。改之前四条都红，开库的第一批 PRAGMA 就报 `database is locked`。
    wa-sqlite 的 [`sqlite-client-multi-connection.spec.ts`](../../../packages/rx-adapter-wa-sqlite/src/__tests__/sqlite-client-multi-connection.spec.ts) 占住闸门超过它的 5 秒上限再放开，照常打开；
    sqlite-core 的单元用例逐处钉住每一步的退避。去掉重试，这两处的用例都会红。
  - 代价：锁一直不放时，主线程 `idb` 从约 0.25 秒报错变成约 4.8 秒才报错（8 次各等 250 毫秒，加退避 2775 毫秒）。退避按语句计，不是整次开库共用一份。
  - 没有改：开库之后事务之外的普通读撞上锁仍不重试，不在这次决定之内。
- **没有解决：wa-sqlite 适配器。** 上游 `WebLocksMixin` 的定时器写法相同，上限是 5 秒，报忙的语句会再试。但主线程卡过 5 秒、定时器先到时，上游不看
  访问锁拿没拿到，写入报的是 `disk I/O error`，不会再试（真适配器上卡 5.3 秒复现过）。要修得接管三个 VFS 类的私有锁代码，owner 已定（2026-12-23）先不做，见[根路线图](../../roadmap.md#明确不排期)。

## 技术笔记

- **接管方式**：`IDBBatchAtomicVFS` 的锁写在 `WebLocksMixin` 的私有方法里，子类换不掉；它的 `jLock` 取到共享锁后还要刷新 IndexedDB 元数据，
  也不能整段跳过。子类 [`AiaoRxIdbVfs`](../../../packages/rx-adapter-sqlite-wasm/src/idb-vfs.ts) 先按 [`IdbVfsLocks`](../../../packages/rx-adapter-sqlite-wasm/src/idb-vfs-locks.ts) 取跨连接的锁，
  再调父类；父类的锁名带上本实例独占的随机后缀、策略 `exclusive`、等待不设上限，这些锁不跨连接相争，等于空转。
  后缀必须全局唯一：Web Lock 跨标签页共享，按实例计数会让两个标签页的空转锁同名相争。
- **兼容**：锁名与协议同 wa-sqlite，新旧版本的标签页照样互斥。
- **放锁顺序**：解锁时父类先把改动同步进 IndexedDB，再放跨连接的锁，别的连接看得到刚提交的数据。
- **没升上去就退回原级别**：每拿到一把锁都记进状态，升级交回 `SQLITE_BUSY` 或 `LockManager` 报错时，这一轮新拿的锁放开。
  回滚热日志由 SHARED 直接升 EXCLUSIVE，Web Lock 不能原地升级，要先放开自己的共享访问锁；没等到独占的，就趁闸门还关着把共享的拿回来，
  写者在这个空当提交不了。
- **异步 VFS 方法不能拒绝**：wa-sqlite 的 `handleAsync` 只接 `then`，`jLock` / `jUnlock` 的 Promise 一拒绝，这次 SQLite 调用永远不返回，
  连接挂住，已拿的跨连接锁也一直占着。父类刷新或同步 IndexedDB 出错时，`AiaoRxIdbVfs` 记下 `lastError`、交回 `SQLITE_IOERR_LOCK` /
  `SQLITE_IOERR_UNLOCK`，加锁失败时跨连接的锁退回原级别。IndexedDB 出错之后这条连接的父类状态坏掉，之后的语句都以 `disk I/O error` 失败，要重连。
- **提交撞上写锁**：SQLite 的 `COMMIT` 报 `SQLITE_BUSY` 时事务仍开着，[`AiaoRxAdapterSqliteBase`](../../../packages/rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts)
  按序幕同一组退避（`PRELUDE_BUSY_BACKOFF_MS`）只重发 `COMMIT`，事务体不重跑；用尽抛 `transactionBusyError`，由事务的收尾回滚——事务仍开着，`ROLLBACK` 有事务可回滚。
  收尾装回触发器（`log_commit`）与 `COMMIT` 分两次发：合在一起发时，报忙的若是装触发器那一批，重发裸 `COMMIT` 会把烙着本事务 id、或装到一半的触发器提交出去，
  之后的写入记错变更日志。代价是每笔记日志的事务多一次 `execute` 往返。不是忙的错误（推迟到提交的外键检查报 `FOREIGN KEY constraint failed`）照原错误回滚，不重发。
  VFS 侧可以重试：升级没成时这一轮新拿的独占 `gate` 放开，级别仍是 RESERVED，写提示锁与保留锁仍持有，重发的 `COMMIT` 从同一处再升一次。
- **开库撞上别人占着的锁**：开库途中写事务之外会碰文件锁的只有五处，各自在最里层的那次执行上退避（[`retryWhileSqliteBusy`](../../../packages/rx-adapter-sqlite-core/src/sqlite-busy.ts)）：
  连接上的 PRAGMA（设 `cache_size` 要先读表结构）、读恢复标记、查旧系统表名、查表在不在、系统迁移的 `BEGIN EXCLUSIVE`。其余建表写入都走写事务，序幕本来就退避。
  PRAGMA 在各客户端里就地重来，不重建客户端：初始化失败时 `workerOwnership: 'client'` 的 Worker 已被终止，重建会一直等不到答复。
  读恢复标记的错误会被包成 `AiaoRxBackupError`，包过之后消息里认不出是忙，所以不能在外层重试。
  系统迁移拿不到独占锁此前当场放弃，现在用尽退避才抛 `AiaoRxSystemMigrationLockError`。
- **撞锁重试的总时限**：序幕、`COMMIT` 与开库共用的重试从头到尾最多 8 秒（`BUSY_RETRY_DEADLINE_MS`），每次尝试自己等锁的时间算在内；到时限照退避用尽处理，错误不变。
  主线程 `idb` 用满 8 次约 4.8 秒，wa-sqlite 单次等 5 秒之后仍会再试一次，都不受影响。桌面宿主自己先等 5 秒（[US-207](US-207-desktop-local-database.md)、
  [US-210](US-210-tauri-sqlite-local-database.md)），再等一遍装不进时限，约 5 秒就报 `database_busy`；此前 8 次叠加约 43 秒。
  用例见 [`sqlite-busy.spec.ts`](../../../packages/rx-adapter-sqlite-core/src/__tests__/sqlite-busy.spec.ts)。
- **复现手法**：用例把第一条匹配的锁请求推迟到等待上限之后再发、且不带请求方的中止信号，等同「请求方放弃之后锁又批下来」；
  门锁与写提示锁推迟到连接空闲之后，下一笔事务开头再取同一把锁，上游的状态覆盖就会把迟到的锁永远漏掉。
  提交时的独占门锁在事务体写完之后才开始推迟，事务串行，下一次独占门锁一定是这笔事务的 `COMMIT`。

## 实现文件

- `packages/rx-adapter-sqlite-wasm/src/idb-vfs-locks.ts` — 锁协议：取锁超时之后迟到的锁当场放开，每一步看结果，没升上去退回原级别
- `packages/rx-adapter-sqlite-wasm/src/idb-vfs.ts` — `IDBBatchAtomicVFS` 子类，接上锁协议；出错交回错误码，不让 Promise 拒绝
- `packages/rx-adapter-sqlite-wasm/src/vfs-storage-loaders.ts` — `idb` 档的 `vfsFn` 换成 `AiaoRxIdbVfs.create`
- `packages/rx-adapter-sqlite-wasm/README.md` — 多连接写入一节写明锁由适配器实现、`COMMIT` 撞上写锁时退避重发
- `packages/rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts` — `COMMIT` 撞上写锁时退避只重发 `COMMIT`；收尾装回触发器与 `COMMIT` 分开发；开库途中的读与系统迁移开事务撞锁时退避重来
- `packages/rx-adapter-sqlite-core/src/sqlite-busy.ts` — 写事务、`COMMIT` 与开库共用的退避
- `packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts`、`packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts`、`packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts` — 连接上的 PRAGMA 撞锁时在同一条连接上退避重来

## References

- [US-241](US-241-sqlite-wasm-cross-connection-write-wait.md)：主线程 IndexedDB 的等待上限、序幕退避与 `lock_timeout`
- [aiao-io/rxdb#308](https://github.com/aiao-io/rxdb/pull/308)：最初的实现与 Sourcery 评审，仓库迁到 aiao-io/aiao 后连同评审修正迁入本仓库
- wa-sqlite [`WebLocksMixin.js`](https://github.com/rhashimoto/wa-sqlite/blob/master/src/WebLocksMixin.js)：上游锁协议
