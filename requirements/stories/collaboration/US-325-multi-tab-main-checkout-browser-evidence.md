---
id: US-325
title: 多标签页共用主检出位的浏览器级证据：sqlite-wasm 主线程 + IndexedDB 上一方切分支、另一方持续保存
status: Done
priority: High
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-18
tags: [collaboration, working-tree, multi-tab, sqlite-wasm, admin]
---

# 用户故事：多标签页共用主检出位的浏览器级证据

## 作为/我想要/以便

**作为** 让同一个库在多个标签页里同时打开、其中一个会切分支或导入的应用开发者（Admin 团队空间）
**我想要** 平台在产品固定的存储组合（sqlite-wasm 主线程 + IndexedDB）上有浏览器级用例，写明不加协调时会发生什么、按文档加上协调之后保存不写错分支
**以便** 应用照着平台的结论做协调，平台改动触到这条路径时由平台自己的用例先报红

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 4（对应 V3）。V3 在产品加上 Web Locks 互斥与广播后重读之后通过，所以本故事只补证据，不扩成激活分支变更通知。

## Admin 踩到的症状

- **不加协调时（V3）。** 同一浏览器上下文的两个页面开同一个空间库、停在同一条分支：甲拉取与切换 200 轮，乙持续保存。甲 161 轮报 `database is locked`；乙 41 条写错分支、39 条丢失、329 条被拒。
- **加上协调之后（V3）。** 327 条保存零例写错分支、零丢失、零拒绝；乙不刷新即读到甲切换后的分支；广播回执往返中位 25 毫秒、最长 104 毫秒。
- 平台没有这条路径的任何浏览器级用例，Admin 的结论只在自己的验证套件里；[ADMIN-US-227](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)、[ADMIN-US-237](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-250](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 都建在它上面。

## 平台交付前 Admin 的做法

产品用 Web Locks 互斥与广播后重读自行协调（ADMIN-US-250，回执等待上限 300 毫秒）；回归由 Admin 的 V3 用例（`rx-admin-template/apps/fullstack-e2e/e2e/validation/v3-two-tabs.spec.ts`）守住。

## 现状

1. **激活分支是库级状态，平台不广播它的变化。** [`AiaoRxTabsGateway`](../../../packages/rx/src/gateway/AiaoRxTabsGateway.ts) 跨标签页只转发实体变更事件与首次连接时间（`firstConnectedAt`），另一个标签页的实体缓存与活查询不会因为切分支自己重读。
2. **主线程传输下两条连接不串行。** sqlite-wasm 只在 SharedWorker 传输下给出跨标签页串行的锁名（[`AiaoRxAdapterSqlite.sharedClientLockName()`](../../../packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts)），主线程 + IndexedDB 时每个标签页各开一条连接；争写锁的失败归 [US-241](../adapter/US-241-sqlite-wasm-cross-connection-write-wait.md)。
3. **现有跨连接证据不在这个组合上。** [US-314](US-314-writable-worktrees.md) 的跨连接用例在 wa-sqlite 上（`packages/rx-adapter-wa-sqlite/src/__tests__/worktree-cross-connection.spec.ts`）。epic-006 非目标写明另一个标签页在 status 与 commit 之间保存会让这次 commit 返回 `CommitConflict`，这是已接受的代价。

## 范围边界

### In Scope

- sqlite-wasm 主线程 + IndexedDB 上的浏览器级用例：两个页面共用主检出位，一方连续切分支与导入，另一方持续保存；分不加协调与加上协调两组。
- 文档写明多标签页共用主检出位时平台保证什么、不保证什么，以及推荐的协调做法（Web Locks 互斥加广播后重读）。
- [US-323](US-323-switch-branch-writes-never-lost.md) 与 US-241 交付后，用同一组用例复验不加协调时不再有静默丢失与 `database is locked`。

### Out of Scope

- 激活分支变更的跨标签页通知（V3 已通过，不扩范围）。
- 产品界面的遮罩与让出：Admin ADMIN-US-250 自己的三端用例。

## 验收标准

| #   | 前置条件                                                                           | 操作                                                | 预期结果                                                                                 | 状态 |
| --- | ---------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---- |
| 1   | sqlite-wasm 主线程 + IndexedDB；同一浏览器上下文的两个页面开同一个库，停在同一分支 | 甲连续切分支 200 轮，乙持续保存；两边按文档加上协调 | 零例写错分支、零丢失、零拒绝，存储不报错；乙不刷新即读到甲切换后的分支                   | ✅   |
| 2   | 同 AC#1，不加协调                                                                  | 同上                                                | 用例记下现象并断言文档写明的边界：平台不广播激活分支变化，写错分支属于不加协调的已知代价 | ✅   |
| 3   | US-323 与 US-241 已交付                                                            | 不加协调重跑 AC#2                                   | 没有返回成功却不在任何分支上的保存，存储不报 `database is locked`                        | ✅   |
| 4   | 文档站                                                                             | 读工作树插件文档的多标签页一节                      | 写明 AC#1～AC#3 的结论与推荐的协调做法，复验命令可直接运行                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 用例：[`multi-tab-main-checkout.spec.ts`](../../../apps/dev-rx-angular-e2e/src/multi-tab-main-checkout.spec.ts)（仓内 Angular 的 Playwright e2e 工程）。同一浏览器上下文开两个标签页，各自打开承载页 `/multi-tab?db=…`（[`multi-tab-harness.ts`](../../../apps/dev-rx-angular/src/app/rx/multi-tab-harness.ts)：只装历史与工作树插件的 AiaoRx，sqlite-wasm **主线程 + IndexedDB**，不用应用自己的库），两边是两条真实连接、两个 JS 堆。甲在两条分支之间切 200 次，乙同时持续保存 Todo；每条保存按变更日志里新建它的那一行定位落在哪条分支上，与乙保存时读到的分支比对。没有放在适配器包的 vitest 浏览器模式里：那里所有用例跑在同一个页面，测不到两个标签页。
- AC#1（加上协调：Web Locks 互斥加广播后重读）：甲 200 次切换全部成功、零报错；乙保存 200 条，写错分支 0、丢失 0、拒绝 0；甲最后一次切换之后，乙不刷新、由广播后重读得到的分支等于甲最后切到的分支。
- AC#2（不加协调）：用例记下现象并附在报告里（`uncoordinated.json`）——本机一次运行：乙保存 807 条，写错分支 192 条、丢失 0、拒绝 0，甲 200 次切换 0 次报错；断言文档写明的边界：乙收不到任何激活分支变化的通知（平台不广播），写错分支只记数。
- AC#3（US-323、US-241 已交付后不加协调重跑 AC#2）：断言没有返回成功却不在任何分支上的保存（丢失 0），甲与乙都没有 `database is locked`。
- AC#4：[工作树插件文档](../../../website/docs/plugins/rx-plugin-working-tree/README.md)「多标签页共用主检出位」一节写明平台保证与不保证的、推荐的协调做法（附代码）、用例的结论与复验命令 `pnpm nx e2e dev-rx-angular-e2e -- src/multi-tab-main-checkout.spec.ts`。

## 技术笔记

- 用例要在真实浏览器里开两个页面，不能用同一页面里的两个实例代替：后者共用 JS 堆与适配器队列，测不到两条连接。
- Admin 的 V3 原型（`rx-admin-template/apps/fullstack-e2e/e2e/validation/page/v3.ts`）可作写法参考；平台用例不依赖 Admin 的协作包与团队库配置。

## 实现文件

- `apps/dev-rx-angular-e2e/src/multi-tab-main-checkout.spec.ts` — 两个标签页的浏览器级用例
- `apps/dev-rx-angular/src/app/rx/multi-tab-harness.ts`、`apps/dev-rx-angular/src/app/pages/multi-tab/multi-tab.page.ts` — 承载页与页内测试 API
- `website/docs/plugins/rx-plugin-working-tree/README.md` — 多标签页的保证与协调做法

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 4；[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md) V3
- [US-314 可写检出位](US-314-writable-worktrees.md)、[US-241 sqlite-wasm 跨连接写入等待](../adapter/US-241-sqlite-wasm-cross-connection-write-wait.md)
