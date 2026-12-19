---
id: US-342
title: 团队协作的只读查询：按操作 ID 查回执、分页筛选的 PR 列表与审核收件箱、候选的结果与旧候选、给 manage 成员的审计
status: Backlog
priority: Medium
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, read, receipt, three-framework, admin]
---

# 用户故事：团队协作的只读查询

## 作为/我想要/以便

**作为** 团队数据应用的客户端开发者（Admin：确认待确认请求、变更请求列表与收件箱、看得懂的差异、审计页）
**我想要** 平台给出几种只读查询：按操作 ID 查自己的回执（不执行任何东西）；可分页、可按状态与作者筛选的 PR 列表，以及当前成员的审核收件箱；候选的结果增量与按标识读旧候选；给 manage 成员分页读审计
**以便** 断网恢复后确认请求不必重发，团队规模上去之后列表照样能翻，审核看到的差异是服务端权威的，Admin 的客户端改用平台客户端之后这些页面都有数据来源

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 7 项（owner 拍板）：平台加只读的回执查询，确认待确认请求不重发；同一批的读取缺口一并补。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 E2 的前置（AC#14、AC#15）。

## Admin 踩到的症状

- 确认待确认请求：Admin 先读回执视图、没有回执才重发（契约 [C13](../../../rx-admin-template/requirements/collaboration-contract.md#c13多标签页写入待确认请求与本机库下线)，[ADMIN-US-232](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-232-needs-attention-divergence-uncertain-session.md)）。平台的回执客户端读不到，只能以同一个操作 ID 重发：请求其实没落库时，确认就变成了执行，违反 [D-15](../../../rx-admin-template/requirements/decisions.md#d-15显式同步的词汇计量与边界) 的「不自动重发」。
- 变更请求列表与收件箱：平台的 PR 列表至多 100 条、不能翻页与筛选、没有「轮到我审」的视图（[ADMIN-US-265](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)）；客户端只能逐个读 PR 拼收件箱。
- 差异：平台的候选只给增删改的计数与冲突，没有结果增量；讨论里引用的旧预览读不到（[ADMIN-US-255](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-255-readable-diff-conflict-resolution.md)）。客户端自己重算的差异不是服务端权威的。
- 审计：平台的审计表只授给命令入口的角色，管理员读不到（[ADMIN-US-259](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-259-space-audit-log.md)）。

## 现状

1. 回执存在 `rx_team.commit_operations` 与 `rx_team.pull_operations`（30 天，按调用者区分），客户端没有读它们的入口；重发同一个操作 ID 拿回原回执（US-321、US-322）。
2. [`listTeamPulls`](../../../packages/rx-plugin-team/src/server/pull-engine.ts) 按 `listLimit`（100）截断，没有游标、筛选与每个成员的审核状态；[`TeamPullClient`](../../../packages/rx-plugin-team/src/pulls.ts) 的 `list()` 照样。
3. 读 PR（`readTeamPull`）给出当前候选：计数（[`TeamCandidateSummary`](../../../packages/rx-plugin-team/src/pull-protocol.ts)）与冲突，没有每条记录的结果，也不能按标识读旧候选。
4. `rx_team.audit`（`sql/07-pulls.sql`）只授给 `rx_team_commands` 角色，类别只有 `merge`、`policy`、`schema`、`dismiss`。

## 范围边界

### In Scope

- **回执查询**：按操作 ID 查调用者自己的回执（提交交换与数据 PR 两类），返回原回执或「没有」；不执行任何东西；别的成员的操作 ID 查不到；过期之后返回「没有」；已失去 read 的调用者被拒。
- **PR 列表**：按状态、作者、来源引用筛选，按更新时间稳定排序，游标翻页；每条带调用者能做什么的摘要（与读 PR 的 `can` 同一推导）。
- **审核收件箱**：当前成员现在能批准、尚未批准的打开 PR，一次查询给出，不是逐个读 PR。
- **候选内容**：候选带结果增量（每条改到的记录：位置与字段的新旧值），按候选标识可以读旧候选；大小有上限，超过时分页。
- **审计读取**：manage 成员按类别、PR 与时间范围分页读本分区的审计；非 manage 拒绝。
- **客户端**：`TeamCommitClient` 与 `TeamPullClient` 加对应方法；三端绑定若暴露这些读取，三端同名同义，`tri-framework-check rx-plugin-team` 通过。

### Out of Scope

- 分支概览、分支变更分页、通知列表：Admin 的扩展表与读取。
- Admin 的完整审计（成员、邀请、分支、讨论等动作）：Admin 自己的审计表；本故事只开放平台审计表。

## 验收标准

| #   | 前置条件                                                                          | 操作                                                               | 预期结果                                                                                     | 状态 |
| --- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ---- |
| 1   | 甲以操作 ID X 合并成功；以操作 ID Y 发出的上传在落库之前断网                      | 甲按 X 查回执；按 Y 查回执                                         | X 返回与合并时逐字段相同的回执；Y 返回「没有」；两次查询之后各表行数不变（没有执行任何东西） | ⬜   |
| 2   | 同 AC#1                                                                           | 乙按甲的操作 ID X 查；甲被撤掉 read 之后再查；回执过了保留期之后查 | 乙得到「没有」；失去 read 的甲被拒；过期之后返回「没有」                                     | ⬜   |
| 3   | 分区里有 250 个 PR，状态与作者各不相同                                            | 按「打开、作者甲」筛选，每页 50 条翻到底；翻页过程中新建一个 PR    | 结果只含符合条件的 PR，顺序稳定，不重不漏；新建的 PR 不打乱已翻过的页                        | ⬜   |
| 4   | 成员丙持有 review，分区里有他能批准、已批准、被回避、阶段在等前置的打开 PR 各一个 | 丙读审核收件箱                                                     | 只有「能批准、尚未批准」的那个；与逐个读 PR 时 `can.approve` 的结论一致；整个收件箱一次请求  | ⬜   |
| 5   | 一个候选改了 3 条记录，其中一条有冲突并已选择                                     | 读 PR；之后主干前进、重新生成候选；按旧候选的标识读                | 当前候选给出 3 条记录的位置与字段新旧值；旧候选按标识仍可读，内容与生成时相同                | ⬜   |
| 6   | 分区里有合并、规则、schema、撤销各类审计                                          | manage 成员按类别与时间范围分页读；只读成员读                      | manage 成员得到符合条件的审计；只读成员被拒                                                  | ⬜   |
| 7   | Angular / React / Vue，服务端用 `./testing` 的内存命令入口                        | 若三端绑定暴露回执查询或收件箱，经三端各跑一遍 AC#1、AC#4          | 三端同名同断言                                                                               | ⬜   |
| 8   | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                                | 两个入口各跑一遍 AC#1～#6                                          | 结论一致                                                                                     | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`。Admin 一侧由 ADMIN-US-290 AC#14、AC#15 验收。

## 技术笔记

- **回执查询走哪条路**：数据 PR 的读取走命令入口（US-322「读 PR 走命令入口」），回执查询同样走命令入口最简单；提交交换的回执也可以在命令入口上查，免得为它单开 RLS。实现前定。
- **候选的结果增量**：候选今天不存结果，只存摘要与冲突；存结果增量会让候选表变大，可以按需由 B / S / T 与选择重算（候选不可变，重算结果唯一），只在读时算。大小上限与 [US-339](US-339-team-pull-preview-lifecycle.md) 的记录数上限对齐。
- **要改的文件**：`src/server/pull-engine.ts`（回执查询、列表与收件箱、旧候选、审计读取）、`src/server/commit-engine.ts`（提交交换回执）、`src/server/commit-handler.ts`（新路由）、`src/server/pull-view.ts`、`src/server/pg-pull-store.ts`、`src/server/pg-commit-store.ts`、`sql/07-pulls.sql`（列表与审计的索引）、`src/pull-protocol.ts`、`src/pulls.ts`、`src/commits.ts`、三端绑定（若暴露）、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-321 提交图远端交换](US-321-supabase-commit-exchange.md)、[US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)
- Admin [D-15](../../../rx-admin-template/requirements/decisions.md#d-15显式同步的词汇计量与边界)、[D-29](../../../rx-admin-template/requirements/decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口)、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C13](../../../rx-admin-template/requirements/collaboration-contract.md#c13多标签页写入待确认请求与本机库下线)
