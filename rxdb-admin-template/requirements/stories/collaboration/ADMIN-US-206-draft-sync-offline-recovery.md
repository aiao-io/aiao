---
id: ADMIN-US-206
title: 草稿云同步、跨设备续作与离线恢复
status: Done
priority: High
epic: ADMIN-EPIC-002
created: 2026-11-16
updated: 2026-12-06
tags: [admin, sync, offline, realtime, collaboration]
dependsOn: [ADMIN-US-205]
capabilities: [rxdb:US-203, rxdb:US-218]
---

# 用户故事：草稿云同步、跨设备续作与离线恢复

## 作为/我想要/以便

**作为** 任务作者
**我想要** 把任务草稿同步到 Supabase，并在另一台设备继续工作
**以便** 获得跨设备协作能力，同时保证草稿同步不会直接改变团队共享数据。

## 范围边界

### In Scope

- 明确区分本地保存、草稿上传/拉取和合并到共享数据三个动作及状态。
- 已认证任务作者可以同步任务分支和提交；另一台设备可以拉取并继续同一任务。
- 在 C01 允许的已解锁上下文离线保存、生成整单同步快照；网络恢复后重新认证和授权再重试。
- 通过预期远端头和不可变提交图同步同一任务，显式检测双设备分叉并提供另存新任务恢复。
- 使用 Realtime 或增量拉取提示远端草稿变化；同步作用域受团队、用户和任务权限限制。
- 会话失效、权限变化或服务端拒绝时暂停并提供可恢复状态。

### Out of Scope

- 离线直接合并共享数据、无网络时通过前端伪造成功回执。
- 首版不自动合并或强制覆盖同一任务的设备分叉；采用 C03 的拒绝及另存路径。
- 任务对共享分支的三方冲突由 [ADMIN-US-211](ADMIN-US-211-three-way-conflict-preview.md) 验收，不能代替本故事的双设备并发协议。

## 验收标准

| #   | 前置条件                                       | 操作                     | 预期结果                                                                                                                   | 状态 |
| --- | ---------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 任务有已保存变更且无编辑器未保存输入           | 执行同步                 | 本地原子生成整单提交及待发记录，按 expectedRemoteHead 上传；服务端验证新提交作者与会话一致，回执只确认该版本，共享数据不变 | ✅   |
| 2   | 同一用户在第二台设备登录且有权                 | 拉取任务并重复拉取       | 保留原提交 ID、父链、原作者和内容，不重新记为拉取者提交，不重复建记录                                                      | ✅   |
| 3   | 当前任务已解锁且设备离线                       | 保存并点击同步           | 本地保存与提交排队可完成，显示离线/待上传；冷启动与退出遵守 C01，不能伪报云端成功                                          | ✅   |
| 4   | 上传超时或回执丢失，远端可能已接受并继续推进   | 重试相同操作与提交       | 返回原接收结果及当前远端头，不重复提交；同 ID 不同内容/父链拒绝，较新远端版本仍需处理                                      | ✅   |
| 5   | 同步中会话过期、撤权或服务端拒绝               | 尝试自动重试             | 暂停云端，保留原用户草稿和队列；自然过期与显式锁定分别按 C01 处理                                                          | ✅   |
| 6   | 远端头变化且本地仍有未保存、未提交或待上传内容 | 接收通知或拉取           | 保留内容，提示版本关系并阻止自动覆盖；只有本地完全干净时才直接快进                                                         | ✅   |
| 7   | 多个团队或任务并存                             | 接收 Realtime 及同步回执 | 只更新匹配用户/团队/任务的上下文，迟到结果不污染当前页面                                                                   | ✅   |
| 8   | 设备 A、B 从同一远端头分别生成不同提交         | 先后或并发上传同一任务   | 仅合法预期头可原子推进；另一请求返回分叉与当前头，远端提交及本地分叉/工作树均保留                                          | ✅   |
| 9   | 上传因同任务分叉被拒绝                         | 选择另存为新任务并重试   | 新任务保留本地提交 ID、祖先及作者，使用新操作 ID 幂等创建；原任务和 PR 仍跟随远端头，新任务需要新 PR                       | ✅   |
| 10  | 工作树为空或存在未保存表单输入                 | 点击同步                 | 空工作树只重试待发提交或显示无需同步；未保存输入要求保存全部或取消，不生成空提交或遗漏输入                                 | ✅   |
| 11  | S 正在上传，用户继续保存新修改                 | 收到 S 成功回执          | 显示 S 已同步且新增修改仍待提交/上传；下一次同步生成新提交，不修改 S 或误报全部同步                                        | ✅   |

验收证据：协作包单元 `src/client/controller.spec.ts`、`team-tasks.spec.ts`、`task-ledger.spec.ts` 与 `workspace-feed.spec.ts` 验证不可变提交、回执恢复、冷热离线、分叉保全、后续编辑和迟到回调隔离；PostgreSQL 集成验证并发上传仅一个合法头推进；三端浏览器 `e2e/collaboration.spec.ts` 覆盖离线重连、双设备分叉另存后拉取原任务、双团队隔离及真实 Realtime 刷新。复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration` 与 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`。

接替注记（去向与证据入口以[旧 AC 连续性对照表](../../ac-continuity.md#admin-us-206-草稿云同步跨设备续作与离线恢复)为准）：AC#3 由 [ADMIN-US-252](ADMIN-US-252-offline-start.md) AC#1、AC#7 接替（[共享契约](../../collaboration-contract.md#下一版规则) C01 修订第 ⑤ 项、C02 修订第 ② 项）：本地保存、显示离线、冷启动与退出遵守 C01、不伪报云端成功照旧成立；「提交排队可完成」作废，离线时推送入口停用，不存版本、不排队，联网后不自动推送（D-15）。AC#8、AC#9 分别由 [ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md) AC#1、AC#2 接替：分叉时服务端拒绝、云端与本机内容都保留，出路改为「我的修改」页需要处理里分叉条目上的「另存为新分支」与「放弃本机修改并跟上」。AC#5 只被接替一部分（对照表记为保留）：会话过期与服务端拒绝的一半由 ADMIN-US-232 AC#6 接替（推送停止、各标签页回到登录页，重新登录后在「我的修改」页重试），撤权的一半归 ADMIN-US-233 AC#4；「尝试自动重试」改为联网后只自动查询回执。

## 技术笔记

C02/C03 是任务级同步协议。服务端必须原子验证权限、expectedRemoteHead、提交链与内容身份，重复请求先确认是否已被接受，再区分陈旧头与真正分叉。平台实体 push/pull/Realtime 仅作传输基础，不承诺复制提交图或恢复原作者；产品服务端需实现提交图接收、头比较更新及幂等回执，不能通过覆盖业务表代替。

## 实现文件

本故事的产品实现位于私有包 `rxdb-admin-template/packages/collaboration/`，三端通过 `/collaboration` 路由接入同一共享 UI。具体入口：`rxdb-admin-template/packages/collaboration/src/client/controller.ts`、`src/client/offline-shell.ts`、`src/server/tasks.ts`、`e2e/collaboration.spec.ts`。

首版实现与验收的历史记录见 [协作实现与验收记录](../../plans/collaboration-implementation.md)；现行实现边界见[协作包 README](../../../packages/collaboration/README.md)。

## References

- [协作首版共享契约](../../collaboration-contract.md)

- [ADMIN-US-205](ADMIN-US-205-task-draft-continuous-editing.md)
- [Supabase 远程适配器](../../../../requirements/stories/adapter/US-203-supabase-adapter.md)
- [Supabase RLS 推送完整性](../../../../requirements/stories/adapter/US-218-supabase-rls-push-integrity.md)
- [ADMIN-EPIC-002](../../epics/ADMIN-EPIC-002.md)
