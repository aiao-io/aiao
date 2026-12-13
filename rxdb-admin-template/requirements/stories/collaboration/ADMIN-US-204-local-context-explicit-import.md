---
id: ADMIN-US-204
title: 本地数据上下文隔离与显式导入
status: Done
priority: High
epic: ADMIN-EPIC-002
created: 2026-11-16
updated: 2026-12-06
tags: [admin, local-first, import, isolation, collaboration]
dependsOn: [ADMIN-US-201, ADMIN-US-202, ADMIN-US-203]
capabilities: [rxdb:US-203]
---

# 用户故事：本地数据上下文隔离与显式导入

## 作为/我想要/以便

**作为** 已登录的 Admin 使用者
**我想要** 明确选择团队并决定是否导入已有本机数据
**以便** 保留 local-first 使用习惯，同时避免登录后把本机数据、样例数据或其他团队数据意外上传。

## 范围边界

### In Scope

- 以用户、团队、应用和当前数据上下文隔离本地库、缓存、查询、草稿与同步队列。
- 首次接入团队时明确提供“使用空的团队数据”与“预览后导入已有本机数据”等选择。
- 导入前显示记录数量、实体范围和潜在冲突；确认后导入为待审核的本地变更或任务草稿。
- 按共享契约 C01 恢复或锁定对应上下文；保留内容不代表过期冷启动、退出后或其他账号可读取。

### Out of Scope

- 自动合并本机数据与团队共享数据、跨团队导入和字段级迁移向导。
- 直接把导入内容写入共享数据；导入后的合并由数据 PR 故事验收。

## 验收标准

| #   | 前置条件                                   | 操作                                      | 预期结果                                                                                                                                                                                                                      | 状态 |
| --- | ------------------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 本机已有工作台数据，用户首次登录并选择团队 | 进入工作台                                | 不自动上传、删除或合并旧数据；先要求选择数据上下文；本机工作台登录后照常可用（全站登录，D-10） （由 ADMIN-US-239 AC#8 接替）                                                                                                  | ✅   |
| 2   | 用户选择导入已有本机数据                   | 预览并确认导入                            | 显示数量、实体及冲突；内容进入当前团队任务工作树，不立即提交、上传或改变共享数据 （随 D-28 作废：「从本机数据导入…」随实体页改版移除，预览确认后导入的行为不再提供；本机数据不进入工作台由 ADMIN-US-239 AC#8 的移除回归承载） | ✅   |
| 3   | 用户在两个团队之间切换                     | 查看列表、搜索、草稿和同步状态            | 只读取当前团队；原团队已保存内容保留，切回后在有权时恢复，不串缓存或队列                                                                                                                                                      | ✅   |
| 4   | 原用户退出或会话自然失效                   | 按 C01 分别热续作、离线冷启动和在线重认证 | 已保存草稿始终保留；仅矩阵允许的上下文可解锁，过期冷启动和主动退出不展示原内容                                                                                                                                                | ✅   |
| 5   | 上下文刷新或另开标签页                     | 查询、保存和同步                          | 使用同一身份/团队/应用/任务键，重新执行冷启动判定，不借其他标签页遗留内存越过锁定                                                                                                                                             | ✅   |
| 6   | 三端使用相同账户和团队                     | 执行首次接入、切换和导入                  | 确认语义、隔离边界和共享数据结果一致（「导入」随 D-28 作废；无自动导入或上传的确认语义与隔离边界的三端一致仍成立，由 ADMIN-US-239 AC#8 的移除回归与 ADMIN-US-237 AC#3 的往返用例承载，二者不为预览确认后导入作证）            | ✅   |
| 7   | 账号 A 有待发送队列或在途回执，切换到 B    | 处理通知、恢复队列或加载本机任务          | B 不能访问或发送 A 的内容；A 的迟到结果只关联 A 上下文，待 A 重新验证后查询恢复                                                                                                                                               | ✅   |

接替与作废注记（D-23，去向与证据入口以[旧 AC 连续性对照表](../../ac-continuity.md#admin-us-204-本地数据上下文隔离与显式导入)为准）：AC#1 由 ADMIN-US-239 AC#8 接替（不自动导入或上传、本机数据照常）；AC#2 随 [D-28](../../decisions.md#d-28线上同步与实体页减负) 作废——「从本机数据导入…」随实体页改版移除，本机数据不再经预览确认进入工作台的分支；AC#6 的「导入」半句同样随 D-28 作废，隔离边界与无自动导入或上传的三端一致仍成立（对照表该行写保留，说明列写明半句作废）。

验收证据：协作包单元 `src/client/team-database.spec.ts` 验证按用户 × 团队 × 应用分库、以别的身份打开已绑定的团队库被拒（#3、#5、#7）；`task-ledger.spec.ts` 验证按用户 × 团队 × 应用 × 任务存取、跨实例持久与锁定（#4、#5）；`controller.spec.ts` 验证账号切换及迟到请求（#7）；原先验证导入只进任务工作树（#2）的 `import-anonymous.spec.ts` 与 `team-tasks.spec.ts`「按引用顺序把记录写进任务分支…（ADMIN-US-204 AC#2）」已随 D-28 删除，不再作证；三端浏览器 `e2e/collaboration.spec.ts`「工作台与本机数据之间往返…（ADMIN-US-237 AC#3）」验证本机数据与工作台互不相通、跨团队读取经 RLS 返回空（#3、#6），`e2e/shell/local-import-removed.spec.ts` 的移除回归验证没有导入入口、全程没有自动导入或上传、本机数据照常（#1、#6，ADMIN-US-239 AC#5、AC#7、AC#8）；原先「双团队切换后各自草稿恢复」随 D-25 取消、「预览确认导入且原本机数据和共享头保持」随 D-28 删除，这两处用例断言不再作证。复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration` 与 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`。

## 技术笔记

上下文键必须进入数据库名、偏好键、同步过滤和缓存索引，不能只存在于框架内存中。C01 定义解锁条件，C02 定义导入后的保存/提交状态。账号切换停止旧订阅和未发送队列，已提交远端的请求通过原幂等键查询，不把取消请求误当回滚。

## 实现文件

本故事的产品实现位于私有包 `rxdb-admin-template/packages/collaboration/`，三端通过 `/collaboration` 路由接入同一共享 UI。具体入口：团队库按「用户 × 团队 × 应用」分库，见 `rxdb-admin-template/packages/collaboration/src/client/team-database.ts`、`task-ledger.ts`；本机数据导入原见 `src/client/import-anonymous.ts`（已随 D-28 删除，导入入口不再提供）；回归用例在 `e2e/collaboration.spec.ts` 与 `e2e/shell/local-import-removed.spec.ts`。

首版实现与验收的历史记录见 [协作实现与验收记录](../../plans/collaboration-implementation.md)；现行实现边界见[协作包 README](../../../packages/collaboration/README.md)。

## References

- [协作首版共享契约](../../collaboration-contract.md)

- [ADMIN-US-201](ADMIN-US-201-supabase-email-otp-session.md)
- [ADMIN-US-202](ADMIN-US-202-team-membership-workspace.md)
- [ADMIN-US-203](ADMIN-US-203-permission-server-isolation.md)
- [Supabase 远程适配器](../../../../requirements/stories/adapter/US-203-supabase-adapter.md)
- [ADMIN-EPIC-002](../../epics/ADMIN-EPIC-002.md)
