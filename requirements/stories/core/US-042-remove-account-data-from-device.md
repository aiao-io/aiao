---
id: US-042
title: 从此设备移除此账户数据：dropStorage 登记为受支持的移除入口，按身份移除本机的全部库
status: Done
priority: High
epic: epic-015-identity-scoped-sync
created: 2026-12-01
updated: 2026-12-18
tags: [core, identity, device-data, storage, admin]
---

# 用户故事：从此设备移除此账户数据

## 作为/我想要/以便

**作为** 每个身份一个本地库（[US-035](US-035-identity-bound-local-database.md)）、还按空间或用途另开多个库的应用开发者
**我想要** 平台提供受支持的移除入口：删掉一个库的存储（`dropStorage()`），以及一次移除某个身份在此设备上的全部库
**以便** 「从此设备移除此账户数据」不靠一个挂在只读检出位名下、可能被撤的入口，也不必在应用里自己按库名删存储

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 13「适配器 dropStorage 登记为受支持的移除入口」（不验证；ADMIN-US-236 的「释放后可删」随 V3 观测，本轮未测）。本故事认领 [epic-015](../../epics/epic-015-identity-scoped-sync.md) 目标「本机数据按账号隔离」里「从此设备移除此账户数据」这一半（含工作台库的移除），并随之冻结 epic-015 待冻结的决策 2。

2026-12-18 owner 排进 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 副线（连同 US-242、US-243），同日按 Admin 的做法冻结决策 2 的前三项（见范围边界）。

## Admin 踩到的症状

- [ADMIN-US-234](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-234-device-only-content-protection.md) 的「此设备上的数据」与移除（AC#5～AC#7）、[ADMIN-US-236](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-236-local-copy-self-check-repair.md) 的重修复（删掉本机副本重新拉取）、[ADMIN-US-267](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md) 的清除旧工作台库，都调用 `dropStorage()`。
- 这个入口挂在 [US-313](../collaboration/US-313-read-only-checkout.md)（只读检出位）名下，是为关闭与回收快照库加的；US-313 写明 1.0 首发前评估是否撤掉快照库路径。撤掉时这三处一起失去依据。

## 平台交付前 Admin 的做法

在根需求登记前仍调用该入口；若被撤，ADMIN-US-234 的「此设备上的数据」与移除（AC#5～AC#7）、ADMIN-US-236 的重修复、ADMIN-US-267 的清除保持未交付，不自写按库名删除。保留策略作为 epic-015 待冻结决策 2 的输入：不自动清理，保留到用户在「此设备上的数据」手动移除（ADMIN-US-234）。

## 现状

1. **入口存在，但归属是快照库。** [`AiaoRxAdapter`](../../../packages/rx/src/rx-adapter.ts) 的 `dropStorage?()` 与 `canDropStorage?()` 是可选方法，首批六个后端为只读检出位的快照库实现（US-313 设计决定 7）。
2. **快照库路径可能被撤。** US-313「消费边界与扩展准入」：快照库这条路径（含六个后端的 `dropStorage()`）还没有发布，1.0 首发前评估是否撤掉。
3. **没有按身份移除的编排。** US-035 认领了库名与打开时的身份核对，[US-237](../adapter/US-237-supabase-session-layer.md) 认领了多标签页的身份变化广播，两者都把「从此设备移除此账户数据」写在范围外。

## 范围边界

### In Scope

- `dropStorage()` / `canDropStorage()` 登记为受支持的公开 API，文档与 api-baseline 不再挂在只读检出位名下；US-313 撤掉快照库路径时它们保留。
- 按身份移除：给定一个身份，移除它在此设备上的全部库（主库、各空间或用途的库、工作台库）。先让各标签页释放连接（广播），全部释放后再删；有标签页不释放时整次拒绝并说明是哪个库，不删一半。
- 有待推送内容时返回明确结果，由调用方确认后再删；其他身份的库不动。
- 按 epic-015 决策 2 已冻结的三项实现（照 Admin ADMIN-US-234 的做法）：平台不自动清理，锁定后的本机数据一直保留到用户手动移除；没有待推送内容也不自动清理；共享设备退出即清理不作平台默认，由应用决定是否调用按身份移除。

### Out of Scope

- 备份导出规则（决策 2 的另一项）：随 [US-217](../adapter/US-217-local-database-backup-restore.md) / [US-040](US-040-restore-identity-binding.md) 一线另定。
- 按库读取占用、不建库判断存在：[US-242](../adapter/US-242-per-database-storage-usage.md)、[US-243](../adapter/US-243-local-database-exists-without-creating.md)。

## 验收标准

| #   | 前置条件                                                 | 操作                      | 预期结果                                                                       | 状态 |
| --- | -------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------ | ---- |
| 1   | 公开 API 基线与文档                                      | 查 `dropStorage()` 的归属 | 作为受支持的移除入口登记，不依赖只读检出位；撤掉快照库路径不影响它             | ✅   |
| 2   | 身份 A 在此设备上有主库与两个按用途的库，身份 B 有一个库 | 移除 A 的数据             | A 的全部库的存储都删掉；B 的库不动                                             | ✅   |
| 3   | 另一个标签页正连着 A 的一个库                            | 移除 A 的数据             | 那个标签页收到广播并释放连接后删除；不释放时整次拒绝并说明是哪个库，一个也不删 | ✅   |
| 4   | A 的某个库有待推送内容                                   | 移除 A 的数据，不带确认   | 返回明确结果列出有待推送内容的库，不删；带确认再调用才删                       | ✅   |
| 5   | 六个 SQLite 系后端与 PGlite                              | 跑 AC#2～AC#4 同一组用例  | 结论一致                                                                       | ✅   |
| 6   | epic-015 待冻结的决策 2                                  | 本故事开工前              | 保留时长、自动清理条件、共享设备退出即清理三项冻结并写进 epic-015              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#6：[epic-015「待冻结的决策」第 2 条](../../epics/epic-015-identity-scoped-sync.md#待冻结的决策)写明三项的结论。
- AC#1：[rx-adapter.ts](../../../packages/rx/src/rx-adapter.ts) 的 `dropStorage()` / `canDropStorage()` TSDoc 登记为受支持的移除入口（US-042），只读检出位回收快照库只是使用方之一，撤掉快照库路径不影响它；`removeAiaoRxIdentityData()` 经它删库。两者是 `AiaoRxAdapterLocalBase` 上已有的成员，`requirements/api-baseline/rx.json` 不按成员记录，新增的 `removeAiaoRxIdentityData` 与它的选项、结果类型登记进基线，`pnpm audit:api-surface` 通过（命名例外写在 `scripts/audit/api-surface.mjs`）。文档见 [同步与身份绑定](../../../website/docs/collaboration/sync.md)「从此设备移除此账户数据」。
- AC#2：核心编排 [remove-identity-data.spec.ts](../../../packages/rx/src/__tests__/device-data/remove-identity-data.spec.ts)「AC#2：删掉 A 的全部库；B 的库不动」「混进一个别的身份的库时整次拒绝，一个都不删」；真实存储上共享套件 [shared-identity-data-removal.suite.ts](../../../packages/rx-adapter-sqlite-core/src/__tests__/shared-identity-data-removal.suite.ts) 同名两条，删没删直接看站点存储（IndexedDB 记录、OPFS 文件、宿主工作区里的库文件）。
- AC#3：另一个标签页先放开、拿到「库开着」的独占锁才删；不肯放开（`onStorageReleaseRequest` 返回 `false`）立刻返回 `blocked` 并写明库名，被挂起收不到广播的到时返回 `blocked`（`reason: 'timeout'`），一个都不删。同页另一个实例：核心 spec 与共享套件的两条 AC#3 用例；跨上下文：[identity-data-removal-cross-context.spec.ts](../../../packages/rx-adapter-wa-sqlite/src/__tests__/identity-data-removal-cross-context.spec.ts) 用专用 Worker（独立 realm 与事件循环、同源共用 BroadcastChannel 与 Web Locks）跑放开、拒绝、事件循环被卡住三种情形，真 Chromium。锁要等适配器真正关掉才放（`#init_storage_presence` 等登记中的拆卸走完），Electron 宿主在会话关掉之前拒删的竞态由共享套件在桌面后端上钉住。
- AC#4：没带确认时返回 `pending` 并列出库与条数、一个都不删，带 `discardPending: true` 再调用才删：核心 spec「AC#4」与共享套件「AC#4」（`SyncType.Full` 带远端的库写一行，待推送 1 条）。平台数的是变更日志里还没推上去的记录（各分支、同一事务算一条，口径同待推数），协议特有的状态由 `countPending` 补充；本机没有的库不打开（`inspectStorage()` 报 `missing` 时跳过）。
- AC#5：同一组用例在 wa-sqlite、sqlite-wasm、sqlite、sqliteai、Electron 的 `setup` 里登记 `identityDataRemovalSuite`，Tauri 在 Rust 宿主的 `conformance/setup.spec.ts` 里登记，PGlite 跑同名 spec，结论一致（复验：各包 `pnpm nx test <项目> -- src/__tests__/setup.spec.ts -t "Identity data removal"`，Tauri `pnpm nx run rx-adapter-tauri:test-conformance`，PGlite `pnpm nx test rx-adapter-pglite -- src/__tests__/identity-data-removal.spec.ts`）。Tauri 这一端补的是 Rust 宿主的 `drop` 请求（与 Electron 宿主同一条线协议请求）：只删本库文件与它的 `-wal` / `-shm` / `-journal`，先删旁文件、最后删库文件，本宿主上还有会话开着同名库（按小写比）时报 `database_busy`、一个字节都不删，库文件本就不在时不建 `rx-data/`；开库与删库互斥，查表到删完文件之间插不进新连接。`AiaoRxAdapterTauri` 随之实现 `dropStorage()` / `canDropStorage()`。宿主单测见 `rust/src/session.rs` 与 `rust/src/protocol.rs` 的删库用例，适配器经真实 stdio 宿主进程的用例见 [drop-storage.spec.ts](../../../packages/rx-adapter-tauri/conformance/drop-storage.spec.ts)（与 Electron 的同名 spec 一一对应）；本机 macOS arm64 上 `cargo-clippy`（零警告）、`cargo-test`、`test-conformance` 全部通过。
- Admin 替代做法换成平台入口（roadmap 批次 23 的关闭条件）：移除工作台副本、全部移除并退出、ADMIN-US-236 的重新载入经 `dropWorkbenchCopy()` 改走 `removeAiaoRxIdentityData()`，storefront 退出删用户库同；协作包单测 `device-copy.spec.ts` / `device-data.spec.ts` 本机通过，Admin 全栈 e2e 由 PR #12 的 CI 验证，本机不跑。

## 技术笔记

- 「有没有待推送内容」对不同的同步方式口径不同：日志同步看待推队列，提交交换看未上传的提交与未提交的工作树。平台只报告它知道的（变更日志里未推送的行、未提交的工作树条目），使用方协议特有的状态由调用方补充判断。
- 广播释放没有复用 US-237 的身份变化广播通道：那条通道在 Supabase 会话层里、按项目键、只发账号级的退出，核心与别的后端都够不着它，而释放是按库的。核心按库名开一条释放通道（`rx-storage-release:<库名>`），连着的实例在连接期间持有同名的「库开着」共享 Web Lock（`rx-storage-presence:<库名>`，`multiInstance: false` 的实例不登记）；移除方拿到独占锁才删，锁等适配器真正关掉才放。只靠广播的应答判断不了被挂起的标签页，锁判断得了。

## 实现文件

- `packages/rx/src/rx-adapter.ts` — `dropStorage()` / `canDropStorage()` 登记为受支持的移除入口（TSDoc 不再挂在只读检出位名下）
- `packages/rx/src/device-data/remove-identity-data.ts` — `removeAiaoRxIdentityData()`：核对、待推送内容、释放、删除
- `packages/rx/src/device-data/storage-presence.ts`、`packages/rx/src/AiaoRx.ts`、`packages/rx/src/rx.interface.ts` — 连接期间的「库开着」共享锁与释放请求的应答（`AiaoRxOptions.onStorageReleaseRequest`）
- `scripts/audit/api-surface.mjs`、`requirements/api-baseline/rx.json` — 新导出的命名例外与基线
- `packages/rx-adapter-sqlite-core/src/__tests__/shared-identity-data-removal.suite.ts` — 共享套件（`identityDataRemovalSuite`，工厂的 `deviceStorage` 持久档）；六个 SQLite 系后端登记它
- `packages/rx-adapter-tauri/rust/src/protocol.rs`、`rust/src/session.rs`、`rust/src/paths.rs` — Rust 宿主的 `drop` 请求（解析、与开库互斥的删库、只算不建的库文件路径）
- `packages/rx-adapter-tauri/src/AiaoRxAdapterTauri.ts` — `dropStorage()` / `canDropStorage()`；`conformance/rust-adapter-factory.ts` 的 `deviceStorage` 持久档、`conformance/setup.spec.ts` 的登记与 `conformance/drop-storage.spec.ts`
- `packages/rx-adapter-pglite/src/__tests__/identity-data-removal.spec.ts`、`packages/rx-adapter-wa-sqlite/src/__tests__/identity-data-removal-cross-context.spec.ts` — PGlite 同名用例与跨上下文用例
- Admin：`rx-admin-template/packages/collaboration/src/client/device-copy.ts`（移除工作台副本、ADMIN-US-236 的重新载入）、`rx-admin-template/apps/storefront/src/app/data/databases.ts`（退出时删用户库）改走平台入口

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 13
- [US-313 只读检出位：消费边界与扩展准入](../collaboration/US-313-read-only-checkout.md#消费边界与扩展准入)
- [US-035 每个身份一个本地库](US-035-identity-bound-local-database.md)、[US-237 Supabase 会话层](../adapter/US-237-supabase-session-layer.md)
