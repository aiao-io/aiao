---
id: US-338
title: 数据 PR 的组合命令：一步送审、一键合并、批准并合并与自动合并都在一个事务里，全有或全无
status: Backlog
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, review, merge, three-framework, admin]
---

# 用户故事：数据 PR 的组合命令

## 作为/我想要/以便

**作为** 团队数据应用的作者、审核者与合并者（Admin：送审、无需审核档的「合并到主干」、「批准并合并」与「自动合并」）
**我想要** 四个常用的连续动作各是一条服务端命令、在一个事务里完成：一步送审（建 PR 并生成候选，带预期来源头）；无需审核档的一键合并（建 PR、生成候选、检查并合并）；批准并合并；开启自动合并之后，最后一个批准在同一个审核事务里触发合并
**以便** 中途失败不留下半截状态（打开的 PR、孤立的候选、记了批准却没合并），也不必由客户端拼三条非原子的调用

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 2 项（owner 拍板）：组合命令要在平台的事务里成立，归平台。本故事的服务端是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 的前置（AC#8），客户端是阶段 E2 的前置。

## Admin 踩到的症状

- 无需审核档的一键「合并到主干」在平台上要建 PR、生成候选、合并三次调用；中间失败留下一个打开的 PR 与候选（契约 [C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)，[ADMIN-US-262](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md)）。
- 「批准并合并」与「自动合并」在平台上没有（[ADMIN-US-263](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md) AC#5、AC#6）；US-322 也明确把它们留到迁移时补。
- 送审在平台上是两次调用，没有预期来源头：送审时来源分支刚被另一台设备推进，审核者看到的不是作者以为的内容。

## 现状

1. [`createTeamPull`](../../../packages/rx-plugin-team/src/server/pull-engine.ts)、[`generateTeamCandidate`](../../../packages/rx-plugin-team/src/server/pull-engine.ts)、[`reviewTeamPull`](../../../packages/rx-plugin-team/src/server/pull-engine.ts)、[`mergeTeamPull`](../../../packages/rx-plugin-team/src/server/pull-engine.ts) 各自经 `withReceipt` 开一个事务、记一条回执。
2. [`TeamPullCreateCommand`](../../../packages/rx-plugin-team/src/server/pull-parse.ts) 没有预期来源头；审核命令按审核修订号比较，没有预期来源头。
3. 档位由阶段推出（[`teamProtectionOf`](../../../packages/rx-plugin-team/src/pull-protocol.ts)）：`direct` 档不需要批准，但合并仍要先有 PR 与候选。
4. 客户端 [`TeamPullClient`](../../../packages/rx-plugin-team/src/pulls.ts) 与 [`TeamPullSession`](../../../packages/rx-plugin-team/src/pulls.ts) 只有建 PR、生成候选、批准、要求修改、撤销、合并、关闭与重开；三端绑定 `useTeamPull` 包的是会话。

## 范围边界

### In Scope

- **一步送审**：建 PR 并生成候选，一个事务；带预期来源头，对不上报 `stale` 且什么都不建；有冲突也成功（候选带冲突，等作者裁决）。
- **一键合并**：只在 `direct` 档；调用者同时持有 edit 与 merge、且是来源分支的作者（作者判定可由应用经 [US-334](US-334-team-server-extension-seam.md) 的扩展收紧）；建 PR、生成候选、检查、合并一个事务，任一步不成整笔回滚。
- **批准并合并**：批准与合并一个事务；合并条件不全时批准也不落，返回阻塞原因。
- **自动合并**：持有 merge 的成员可以对打开的 PR 开启或关闭，开启时记下他的权限代次与来源头；之后某次批准写入时复核——开启者仍有效、持有 read 与 merge、权限代次未变、来源头未变——都满足且合并条件全部满足就在同一个审核事务里以开启者的身份合并；复核不过则只记批准、清掉开启状态，结果写明失效原因；条件不全时开启状态保留，之后别的命令让条件凑齐也不触发。
- **不放宽**：候选绑定、审核聚合、回避名单与唯一写入口（C04～C06）对组合命令同样成立；每条组合命令都带操作 ID，重试返回原回执。
- **客户端**：`TeamPullClient` 与 `TeamPullSession` 加这四个命令，三端 `useTeamPull` 同名同义。

### Out of Scope

- 审核中推送时关闭自动合并与重算预览：[US-339](US-339-team-pull-preview-lifecycle.md)（同一个上传事务里做）。
- 「自动合并已失效」的通知：应用经扩展写（US-334）。
- 合并形状：[US-336](US-336-team-squash-merge-trunk-paging.md)；四个命令按工作台配置的形状写主干。

## 验收标准

| #   | 前置条件                                                                                  | 操作                                                                      | 预期结果                                                                                                                  | 状态 |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 来源分支已推送，与主干有一处同字段冲突                                                    | 作者一步送审，带当前来源头；再带一个旧的来源头送审另一条分支              | 前者一个事务里建 PR 并生成带冲突的候选，回执一条；后者报 `stale`，PR、候选与回执都没写                                    | ⬜   |
| 2   | 档位 `direct`；作者同时持有 edit 与 merge                                                 | 一键合并一条无冲突的分支                                                  | 一个事务里建 PR、生成候选、合并：PR 已合并、主干前进、审计与回执各一条                                                    | ⬜   |
| 3   | 同 AC#2，但分支与主干有冲突；另做一遍：检查有发现；再做一遍：档位是 `review`              | 一键合并                                                                  | 前两遍整笔回滚，不留打开的 PR 与候选，错误分别写明冲突与检查发现；第三遍以 `forbidden` 拒绝（需要审核的档位没有一键合并） | ⬜   |
| 4   | 档位 `review`，PR 只差我的批准，我持有 review 与 merge                                    | 批准并合并；另做一遍：PR 还有一个未撤销的要求修改                         | 前者批准与合并一个事务；后者以 `blocked`（`changes_requested`）拒绝，我的批准也没有记下                                   | ⬜   |
| 5   | 合并者开启自动合并；还差最后一个批准                                                      | 最后一名审核者批准                                                        | 同一个审核事务里合并，主干提交的作者与合并人都是开启者；回执是审核者的，带合并的结果                                      | ⬜   |
| 6   | 同 AC#5，开启之后开启者的权限被改过一次（又改回 merge）；另做一遍：来源分支在开启之后推进 | 最后一名审核者批准                                                        | 批准照常记下，不合并，开启状态清掉，结果写明失效原因（权限 / 来源已更新）                                                 | ⬜   |
| 7   | 同 AC#5，但还有一个检查发现                                                               | 最后一名审核者批准；之后作者修好检查并重新生成候选                        | 批准记下、不合并、开启状态保留；重新生成候选不触发合并（自动合并只在批准时触发）                                          | ⬜   |
| 8   | 四个命令各成功一次                                                                        | 以同一个操作 ID 重发；以同一个操作 ID 换请求重发                          | 前者返回原回执、各表行数不变；后者报 `idempotency`                                                                        | ⬜   |
| 9   | 回避名单里的成员（PR 作者、来源提交的作者）                                               | 批准并合并；开启自动合并后由他做最后一个批准                              | 都以 `forbidden`（`self_review`）拒绝；C04 的回归例（批准 C1 不能授权 C2）对批准并合并与自动合并同样成立                  | ⬜   |
| 10  | Angular / React / Vue，服务端用 `./testing` 的内存命令入口                                | 经三端 `useTeamPull` 走一步送审、一键合并、批准并合并、开启与关闭自动合并 | 入口（`can`）、拒绝语义与服务端结果三端同名同断言                                                                         | ⬜   |
| 11  | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                                        | 两个入口各跑一遍 AC#1～#9                                                 | 结论一致                                                                                                                  | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`。Admin 一侧由 ADMIN-US-290 AC#8 验收。

## 技术笔记

- **组合命令复用单条命令的步骤函数**：把 `createTeamPull`、`generateTeamCandidate`、`reviewTeamPull`、`mergeTeamPull` 事务里的那一段抽成在同一个存储上执行的步骤，组合命令在一个 `withReceipt` 里依次调用；锁顺序不变（团队行 → 成员行 → PR 行 → 引用）。
- **自动合并的状态存在 PR 行上**（开启者、权限代次、来源头），读 PR 时给出；审核事务的末尾复核，复核与合并用合并命令同一份条件推导（`teamPullStatus()`）。
- **要改的文件**：`src/pull-protocol.ts`（命令与回执的形状、PR 上的自动合并状态、`can` 的新入口）、`src/server/pull-engine.ts`、`src/server/pull-parse.ts`、`src/server/pull-view.ts`、`src/server/commit-handler.ts`（新路由）、`src/server/pg-pull-store.ts` 与 `sql/07-pulls.sql`（PR 行的自动合并列）、`src/pulls.ts`（客户端与会话）、`rx-plugin-team-{angular,react,vue}/src/use-team-pull.ts`、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)（「已知边界与遗留风险」：批准并合并、自动合并留到迁移时补）
- Admin [D-19](../../../rx-admin-template/requirements/decisions.md#d-19审核绑定与合并权不被便捷入口放宽)、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-262](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md)、[ADMIN-US-263](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)
