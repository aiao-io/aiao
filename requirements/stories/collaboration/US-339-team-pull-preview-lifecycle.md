---
id: US-339
title: 数据 PR 的预览生命周期：审核者刷新过期预览、审核中推送当场重算、关闭后仍可撤销阻塞、描述与草稿、改指来源与记录数上限
status: Backlog
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, review, candidate, three-framework, admin]
---

# 用户故事：数据 PR 的预览生命周期

## 作为/我想要/以便

**作为** 团队数据应用的审核者、作者与管理员（Admin：变更请求的合并预览、接替分支与草稿）
**我想要** 主干前进后只有 review 的审核者也能刷新过期的预览；审核中来源分支推送时预览在同一个事务里重算并通知审核者；关闭而未合并的 PR 上仍能撤销要求修改；PR 有描述与草稿状态；接替分支时 PR 改指新的来源引用、历史保留；改动超过上限的合并以 `limit` 拒绝、没有改动的以 `empty` 拒绝
**以便** 审核不被「只有作者能重算」卡住，推送之后审核者看到的总是最新内容，Admin 契约 C04 的修订与 C12 的阻塞规则搬上平台不倒退

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 2 项（owner 拍板）：预览的生成与过期要在平台事务里成立，归平台。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 的前置（AC#8、AC#9）。

## Admin 踩到的症状

- 主干前进后预览过期，平台只许作者（带 edit）或持有 merge 的成员生成候选；只有 review 的审核者干等（契约 C04 修订第 ① 项：审核者可以刷新无冲突的过期预览，预览仍是当前的时拒绝刷新）。
- 审核中推送新版本，平台只让候选过期；Admin 在同一个事务里重算预览、通知批准或退回过的审核者、关掉自动合并。
- 关闭而未合并的 PR 上的「要求修改」撤销不了（平台的审核命令要求 PR 打开），可它按分支延续，挡着同一分支上的下一个 PR（契约 [C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)）。
- PR 只有标题，没有描述与草稿；PR 的来源引用定死，接替分支（[ADMIN-US-256](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-256-update-branch-local-or-unreviewed.md)、[ADMIN-US-257](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-257-succeed-reviewed-branch-with-trace.md)）只能关掉重开，讨论与审核的连续性丢了。
- 合并预览没有记录数上限，大改动跑到入口超时，而不是给出 `limit`（契约 C10）；没有改动的合并照样写一个空版本。

## 现状

1. [`generateTeamCandidate`](../../../packages/rx-plugin-team/src/server/pull-engine.ts) 要求调用者是 PR 作者且有 edit、或持有 merge，否则 `forbidden`（`needs_steer`）；不区分预览是否过期。
2. 上传（[`uploadTeamCommits`](../../../packages/rx-plugin-team/src/server/commit-engine.ts)）不碰 PR，来源头变了，候选在读 PR 时被判为过期。
3. [`reviewTeamPull`](../../../packages/rx-plugin-team/src/server/pull-engine.ts) 要求 PR 打开（`not_open`），撤销也一样。
4. [`TeamPull`](../../../packages/rx-plugin-team/src/pull-protocol.ts) 只有标题，状态只有打开、关闭、已合并（`TeamPullState`），来源引用建 PR 时定下、没有改的入口。
5. 候选计算的上限 `chainLimit`（`src/server/pull-candidate.ts`）按提交个数计，不按改动的记录数；合并不检查结果是不是空的。

## 范围边界

### In Scope

- **审核者刷新**：持有 review 的成员可以对待审核的 PR 刷新候选，不带冲突选择；候选仍是当前的时以 `state` 拒绝，两人同时刷新时后到的得到 `conflict`（PR 修订号）。作者与持有 merge 的成员照旧随时可以生成、可以带选择。
- **审核中推送**：上传推进某个待审核 PR 的来源引用时，同一个事务里不带选择重算候选（有冲突也生成，冲突留给作者）、旧批准按 C04 过期、关掉自动合并（[US-338](US-338-team-composite-commands-auto-merge.md)），并把「有新版本」交给扩展点（[US-334](US-334-team-server-extension-seam.md)）写通知。草稿与已关闭的 PR 只让候选过期。上传仍不锁团队行（与 US-321 的锁设计一致），重算按 PR 行与引用的锁裁决。
- **关闭后撤销**：已关闭、未合并的 PR 上，持有 manage 与 review 的成员可以写理由撤销要求修改，写审计。
- **描述与草稿**：建 PR 可带描述，作者可以改描述（PR 修订号加一）；PR 可以建为草稿，草稿不能审核、不能合并、不触发审核中推送的重算，转为待审核之后照常。
- **改指来源**：作者（带 edit）或持有 manage 的成员可以把打开的 PR 改指另一个来源引用（带预期 PR 修订号）；新引用不能已是另一个打开 PR 的来源；PR 标识与审核历史保留，当前候选与批准过期，写审计。
- **上限与空合并**：候选改动超过 10,000 条记录时生成候选与合并都以 `limit` 拒绝，写明条数与上限；候选结果没有改动时合并以 `empty` 拒绝，PR 可以关闭。
- **客户端**：`TeamPullClient`、`TeamPullSession` 与三端 `useTeamPull` 给出描述、草稿、改指与刷新入口，三端同名同义。

### Out of Scope

- 讨论线程、订阅与通知本身：应用经扩展做（US-322 Out of Scope：通知中心应用自己做）。
- 接替分支的登记与「覆盖了主干更新」的标记：Admin 的扩展；平台只提供改指来源。
- 一步送审等组合命令：US-338。

## 验收标准

| #   | 前置条件                                                           | 操作                                                                             | 预期结果                                                                                                                                 | 状态 |
| --- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | PR 待审核、候选无冲突；之后主干前进，候选过期                      | 只有 review 的审核者刷新；他再刷新一次；他带冲突选择刷新                         | 第一次成功，新候选绑定新的主干头；第二次以 `state` 拒绝（候选仍是当前的）；带选择的以 `forbidden` 拒绝                                   | ⬜   |
| 2   | 两名审核者同时看到过期的候选                                       | 两人同时刷新                                                                     | 一人成功；另一人得到 `conflict`（PR 修订号已变），候选只生成一次                                                                         | ⬜   |
| 3   | PR 待审核，已有一名审核者批准                                      | 作者向来源引用推送新版本                                                         | 上传的同一个事务里生成新候选，旧批准不再计数，自动合并（若开启）关闭；扩展点收到「有新版本」与已批准的审核者名单；上传失败时这些都不发生 | ⬜   |
| 4   | 同 AC#3，但新版本与主干冲突                                        | 推送                                                                             | 照样生成新候选，带冲突、没有选择；审核者看到的是带冲突的新候选                                                                           | ⬜   |
| 5   | PR 已关闭、未合并，上面有一名审核者的要求修改；同一分支上开了新 PR | 持有 manage 与 review 的成员写理由撤销；不带理由再撤销一次                       | 前者成功并写审计；后者以 `invalid` 拒绝；撤销之后新 PR 的阻塞里不再有这条要求修改（按分支延续由扩展计算时同样）                          | ⬜   |
| 6   | 作者建 PR，带描述，状态为草稿                                      | 审核者批准；合并者合并；作者改描述；作者转为待审核再批准                         | 草稿上批准与合并都以 `state` 拒绝；改描述 PR 修订号加一；转为待审核之后批准照常                                                          | ⬜   |
| 7   | PR 打开，有候选与一个批准；作者另推了一条接替分支                  | 作者把 PR 改指接替分支（带预期修订号）；另一名成员把另一个 PR 改指同一条接替分支 | 前者成功：PR 标识与审核历史保留，候选与批准过期，审计记下新旧来源；后者以 `state` 拒绝（该引用已是打开 PR 的来源）                       | ⬜   |
| 8   | 候选改动 10,001 条记录；另一个 PR 的候选结果没有改动               | 生成候选并合并前者；合并后者                                                     | 前者以 `limit` 拒绝，写明条数与上限，不等到入口超时；后者以 `empty` 拒绝，PR 仍可关闭                                                    | ⬜   |
| 9   | Angular / React / Vue，服务端用 `./testing` 的内存命令入口         | 经三端 `useTeamPull` 刷新过期候选、改描述、转草稿、改指来源                      | 入口与结果三端同名同断言                                                                                                                 | ⬜   |
| 10  | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                 | 两个入口各跑一遍 AC#1～#8；AC#3 另做上传与合并同时进行的并发用例                 | 结论一致，没有死锁                                                                                                                       | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`。Admin 一侧由 ADMIN-US-290 AC#8、AC#9 验收。

## 技术笔记

- **审核中推送的锁**：上传今天只持来源引用的咨询锁、不锁团队行。重算要读工作台与 PR：在上传事务里按「PR 行 → 引用」的子序加锁会与合并（团队行 → 成员行 → PR 行 → 引用）冲突；实现前先定是让上传在推进待审核 PR 的来源时也按完整顺序加锁（只在有待审核 PR 时），还是把重算放到上传之后的另一个事务（就不再是「同一个事务」）。Admin 现行是同一个事务。
- **记录数上限放在候选计算里**：改动的记录数在三方合并时就知道，超限当场拒绝，不写候选。
- **要改的文件**：`src/pull-protocol.ts`（`TeamPull` 的描述、草稿状态，`can` 的刷新与改指入口）、`src/server/pull-engine.ts`（刷新的授权、关闭后撤销、改指、空合并）、`src/server/commit-engine.ts`（审核中推送的重算）、`src/server/pull-candidate.ts`（记录数上限）、`src/server/pull-parse.ts`、`src/server/commit-handler.ts`（新路由）、`src/server/pg-pull-store.ts` 与 `sql/07-pulls.sql`（PR 的描述与草稿列、审计类别）、`src/pulls.ts`、`rx-plugin-team-{angular,react,vue}/src/use-team-pull.ts`、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-321 提交图远端交换](US-321-supabase-commit-exchange.md)（上传的锁）、[US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)
- Admin [D-20](../../../rx-admin-template/requirements/decisions.md#d-20更新分支用接替两端共用同一份字段级合并)、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-256](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-256-update-branch-local-or-unreviewed.md)、[ADMIN-US-257](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-257-succeed-reviewed-branch-with-trace.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)
