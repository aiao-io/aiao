---
id: US-334
title: 团队协作服务端的事务内扩展点：应用的检查、合并阻塞与副作用在平台的同一个事务里生效
status: Backlog
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, server, extension, admin]
---

# 用户故事：团队协作服务端的事务内扩展点

## 作为/我想要/以便

**作为** 在 `@aiao/rx-plugin-team` 之上做产品的应用开发者（Admin 协作包）
**我想要** 平台的命令入口在上传、建 PR、审核与合并的同一个事务里调用应用给的扩展：写入之前的检查（分支归属与状态、起点、配额）、额外的合并阻塞与回避名单、命令之后的副作用（通知、审计、用量、目录发布）；扩展用同一个连接执行自己的 SQL，应用登记的约束错误映射成带类型的错误
**以便** 产品规则与平台规则在同一把锁、同一个事务里裁决，应用不必保留第二套引擎，也不必接受平台现状带来的行为倒退

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 2 项（owner 拍板）：必须在平台事务里成立的规则归平台，分支登记、转交、接替记录、讨论、通知、配额、完整审计、目录与订单留作 Admin 的扩展，挂在本故事的扩展点上。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 的前置，按 D-42 的执行顺序与 [US-335](US-335-team-grants-split-app-owned.md)、[US-341](US-341-team-member-rules-invitation-list.md) 一起先做。

## Admin 踩到的症状

Admin 照平台现状改用平台引擎时，下面这些规则没有地方放（取自 ADMIN-US-290 的评审）：

- 有编辑权的成员能往别人的分支推送、以别人的分支开 PR；Admin 只许分支的所有者推送与送审（契约 [C09](../../../rx-admin-template/requirements/collaboration-contract.md#c09分支生命周期与可见性)，ADMIN-US-290 AC#7）。
- 已合并、已归档、已被接替的分支照收推送，要到生成候选才报 `ancestry`；以同事的分支为起点建的分支被接受，它的 PR 把同事的改动一并带上、又把同事排除出审核。
- 配额在写入任何版本之前不查（契约 [C10](../../../rx-admin-template/requirements/collaboration-contract.md#c10主干保护与直接推送)）。
- 未解决的必需线程、同一分支上一个 PR 留下的「要求修改」挡不住合并；回避名单不含分支的现任与前任所有者（契约 [C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)，ADMIN-US-290 AC#9）。
- 合并事务里的通知、Admin 审计、用量与目录发布没有地方写；目录触发器抛的 `ZA282` 被当成意外错误回 500（ADMIN-US-290 AC#11）。

Admin 今天只有两条路：保留第二套引擎（两套锁模型写同一条主干），或者接受上面的倒退。D-42 两条都否了。

## 现状

1. **装配项没有扩展点。** [`TeamCommitHandlerOptions`](../../../packages/rx-plugin-team/src/server/commit-handler.ts) 只有 `database`、`verifier`、`origins`、`basePath`、`bodyLimit`、`onError`、`now` 与 `defaultPolicy`。
2. **应用进不了平台的事务。** `./server` 入口导出 [`pgCommitDatabase`](../../../packages/rx-plugin-team/src/server.ts)，没有导出它背后的存储类（`pg-pull-store.ts` 里未导出的 `PgTeamStore`）与事务助手 [`pgTransaction`](../../../packages/rx-plugin-team/src/server/pg-commit-store.ts)。应用要么另开事务（锁顺序对不上），要么改不了平台的写入。
3. **请求体没有给应用的字段。** 上传命令 [`TeamCommitUploadCommand`](../../../packages/rx-plugin-team/src/server/commit-engine.ts) 只有分区、操作 ID、引用、预期头与提交；建 PR 的 [`TeamPullCreateCommand`](../../../packages/rx-plugin-team/src/server/pull-parse.ts) 只有操作 ID、来源引用与标题。分支的名字、起点这类登记信息带不进来。
4. **错误映射只认可重试的错误。** [`translated()`](../../../packages/rx-plugin-team/src/server/pg-commit-store.ts) 只把可重试的 SQLSTATE 换成 `unavailable`，其余原样抛出，命令入口回 500。
5. **锁顺序已经定好。** 数据 PR 的写命令先锁团队行（`FOR NO KEY UPDATE`）、再锁成员行（`FOR SHARE`）、再锁 PR 行、最后锁引用的咨询锁（[US-322](US-322-pr-only-write-mode.md) 技术笔记「锁顺序整合」）。扩展在这把锁之下运行，就与撤权、审核、合并按同一顺序裁决。

## 范围边界

### In Scope

- **扩展接口**：`TeamCommitHandlerOptions` 加一个可选的扩展对象，钩子至少有：上传之前（`beforeUpload`）、建 PR 之前（`beforeCreatePull`）、额外的合并阻塞（`mergeBlockers`）、额外的回避名单（`excludedReviewers`）、写命令成功之后（`afterCommand`）。钩子拿到调用者、分区、命令、平台存储与同一连接上的执行器；名称与签名随实现定。
- **同一个事务**：钩子在平台加锁之后、提交之前运行；钩子抛出即整笔回滚，平台与扩展的写入都不留。
- **不透明的应用字段**：上传与建 PR 的请求体可带一个 `meta`（有大小上限），平台不解释，原样交给钩子。
- **约束错误映射**：应用登记 SQLSTATE（或错误类型）到带类型的错误码与 HTTP 状态；登记过的错误不回 500、不进 `onError`。
- **导出按连接的存储工厂与事务助手**：应用自己的命令（16 种 Admin 专属命令）能在同一套锁顺序下用平台存储，不必复制 SQL。
- 不给扩展时行为与今天逐字节一致。

### Out of Scope

- 扩展里的产品规则本身（分支登记、转交、接替、讨论、通知、配额、审计、目录）：Admin 的 ADMIN-US-290。
- 平台要直接承接的规则：压缩合并 [US-336](US-336-team-squash-merge-trunk-paging.md)、审批阶段 [US-337](US-337-team-policy-stage-prerequisites.md)、组合命令 [US-338](US-338-team-composite-commands-auto-merge.md)、预览生命周期 [US-339](US-339-team-pull-preview-lifecycle.md)、schema 登记与检查 [US-340](US-340-team-schema-deploy-registration-checks.md)。
- 客户端：扩展只在服务端，三端绑定不变。

## 验收标准

| #   | 前置条件                                                                                    | 操作                                                     | 预期结果                                                                                                                                                | 状态 |
| --- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 命令入口装了一个测试扩展，它的上传前检查拒绝「推送者不是分支登记的所有者」                  | 非所有者向该分支上传；所有者上传                         | 前者整笔拒绝，提交、引用、回执都不写，客户端收到扩展给的错误码与细节（4xx，不是 500）；后者成功                                                         | ⬜   |
| 2   | 同 AC#1，扩展在检查里读写自己的表                                                           | 上传成功一次；再让平台在写引用时失败一次                 | 扩展读到的是平台加锁之后的状态、用的是同一个连接；平台失败那次扩展写的行一并回滚                                                                        | ⬜   |
| 3   | 扩展的建 PR 前检查要求 `meta` 里有分支登记号                                                | 带与不带 `meta` 各建一次 PR；`meta` 超过大小上限再建一次 | 不带时被扩展拒绝；带时成功，扩展拿到原样的 `meta`；超限时平台以 `invalid` 拒绝，扩展不被调用                                                            | ⬜   |
| 4   | 扩展的合并阻塞在「分支上有未解决的必需线程」时给出阻塞                                      | 读 PR；请求合并；并发地另一个会话解决线程                | 阻塞出现在 PR 视图的阻塞原因里，合并以 `blocked` 拒绝；阻塞在平台的合并锁之下求值、与解决线程的命令排队：合并要么排在解决之前而被拒，要么排在之后而成功 | ⬜   |
| 5   | 扩展的回避名单含分支的前任所有者                                                            | 前任所有者批准                                           | 以 `forbidden` 拒绝，与平台自带的回避名单（作者、来源提交作者、手动取值的人）合并计算                                                                   | ⬜   |
| 6   | 扩展的命令后钩子在上传、建 PR、审核、合并之后写通知与审计                                   | 各跑一遍；再让钩子在合并之后抛错一次                     | 前者通知与审计与平台写入同一事务提交；钩子抛错那次合并整笔回滚（主干内容、提交、主干修订号、PR 状态、候选、审核、审计与回执的行数不变）                 | ⬜   |
| 7   | 应用登记 `ZA282` 映射为 `conflict`；`rx_team.records` 上装一个按条件抛 `ZA282` 的触发器     | 合并一个会触发它的 PR                                    | 客户端收到 `conflict` 与登记的细节，HTTP 409；`onError` 不被调用；没登记的 SQLSTATE 照旧回 500                                                          | ⬜   |
| 8   | 应用用导出的存储工厂与事务助手实现一条自己的命令，按平台锁顺序加锁                          | 与平台的合并、改权限、上传并发执行                       | 没有死锁（不报 `40P01`），各自按锁顺序排队完成                                                                                                          | ⬜   |
| 9   | 不给扩展                                                                                    | 跑 US-321、US-322、US-239 的单测与真栈用例               | 不改断言全部通过；Node 与 Edge Function 两个入口的用例名单一致                                                                                          | ⬜   |
| 10  | 一次性 Supabase 栈，命令入口以 Node 与 Edge Function 两种形态部署，各带 AC#1～#7 的测试扩展 | 两个入口各跑一遍 AC#1～#7                                | 两个入口结论一致                                                                                                                                        | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx test rx-plugin-team`（扩展钩子的单测经 `./testing` 的内存库）、`pnpm nx run rx-plugin-team:test-runtimes`（两个入口）、`pnpm nx run rx-plugin-team:test-stack`（真栈）。Admin 一侧的消费由 ADMIN-US-290 AC#7、AC#9、AC#11 验收。

## 技术笔记

- **实现前先定两件事。**
  1. 钩子的形状：一个扩展对象挂多个钩子，还是按命令种类登记；钩子拿到的是平台存储（`TeamPullStore`）加原始执行器，还是只给执行器。前一种让扩展能复用平台的读法，后一种接口面小。
  2. 合并阻塞与回避名单要进 PR 视图的推导（`teamPullStatus()`），读 PR 时也要调扩展；读 PR 不开写事务，扩展要能在只读事务里求值。
- **要改的文件**：`src/server/commit-handler.ts`（装配项与错误映射登记）、`src/server/commit-engine.ts`（上传前与上传后钩子）、`src/server/pull-engine.ts`（`withReceipt` 里调命令后钩子；建 PR 前钩子；合并阻塞与回避名单并入审核聚合）、`src/server/pull-view.ts`、`src/pull-rules.ts`（阻塞原因与回避名单加上扩展给的部分）、`src/server/pull-parse.ts`（`meta`）、`src/server/pg-commit-store.ts`（`translated()` 认登记的错误）、`src/server/pg-pull-store.ts` 与 `src/server.ts`（导出存储工厂与事务助手）、`src/testing/memory-team-database.ts`（内存库同样调钩子）、`src/__tests__/stack/`（测试扩展与两个入口的用例）、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）。
- 扩展只在服务端，不进前端产物（epic-017 决策 2：前端不引入 `./server`）。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)（「已知边界与遗留风险」）
- Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约](../../../rx-admin-template/requirements/collaboration-contract.md) C09、C10、C12
