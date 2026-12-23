---
id: US-342
title: 团队协作的只读查询：按操作 ID 查回执、分页筛选的 PR 列表与审核收件箱、候选的结果与旧候选、给 manage 成员的审计
status: Done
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
| 1   | 甲以操作 ID X 合并成功；以操作 ID Y 发出的上传在落库之前断网                      | 甲按 X 查回执；按 Y 查回执                                         | X 返回与合并时逐字段相同的回执；Y 返回「没有」；两次查询之后各表行数不变（没有执行任何东西） | ✅   |
| 2   | 同 AC#1                                                                           | 乙按甲的操作 ID X 查；甲被撤掉 read 之后再查；回执过了保留期之后查 | 乙得到「没有」；失去 read 的甲被拒；过期之后返回「没有」                                     | ✅   |
| 3   | 分区里有 250 个 PR，状态与作者各不相同                                            | 按「打开、作者甲」筛选，每页 50 条翻到底；翻页过程中新建一个 PR    | 结果只含符合条件的 PR，顺序稳定，不重不漏；新建的 PR 不打乱已翻过的页                        | ✅   |
| 4   | 成员丙持有 review，分区里有他能批准、已批准、被回避、阶段在等前置的打开 PR 各一个 | 丙读审核收件箱                                                     | 只有「能批准、尚未批准」的那个；与逐个读 PR 时 `can.approve` 的结论一致；整个收件箱一次请求  | ✅   |
| 5   | 一个候选改了 3 条记录，其中一条有冲突并已选择                                     | 读 PR；之后主干前进、重新生成候选；按旧候选的标识读                | 当前候选给出 3 条记录的位置与字段新旧值；旧候选按标识仍可读，内容与生成时相同                | ✅   |
| 6   | 分区里有合并、规则、schema、撤销各类审计                                          | manage 成员按类别与时间范围分页读；只读成员读                      | manage 成员得到符合条件的审计；只读成员被拒                                                  | ✅   |
| 7   | Angular / React / Vue，服务端用 `./testing` 的内存命令入口                        | 若三端绑定暴露回执查询或收件箱，经三端各跑一遍 AC#1、AC#4          | 三端同名同断言                                                                               | ✅   |
| 8   | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                                | 两个入口各跑一遍 AC#1～#6                                          | 结论一致                                                                                     | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack -- reads`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`；内存里的用例在 `src/__tests__/read-queries.spec.ts`（领域引擎）、`read-handler.spec.ts`（命令入口，`test-runtimes` 在 Node 与 Supabase Edge Runtime 上各跑一遍）、`read-client.spec.ts`（客户端与 `TeamReviewInbox`）与 `pg-read-store.spec.ts`（PostgreSQL 存储的参数与行映射），真栈用例在 `src/__tests__/stack/reads.stack.spec.ts`，两个入口经 `describe.each` 跑同一组。Admin 一侧由 ADMIN-US-290 AC#14、AC#15 验收）：

- **AC#1**：`read-queries.spec.ts`：合并者以 `op-x` 合并、作者以 `op-z` 上传之后，`readTeamPullReceipt(op-x)` 与合并交回的回执逐字段相同（`toEqual`），`readTeamCommitReceipt(op-z)` 与上传交回的回执相同，`op-y`（服务端从没见过）两类都是 `null`；查询前后内存库的整份状态序列化之后逐字节相同。操作 ID 不合规是 `invalid`（`field: operationId`），连事务都不开。`read-handler.spec.ts` 经 `GET receipts/pulls/:op` 与 `GET receipts/commits/:op` 得出同样的结论，别的路径段与多余的段是 404。真栈 AC#1：两个入口上 `op-x` 交回合并时的响应体、`op-y` 是 `null`、`op-z` 交回上传时的响应体，查询前后分区在 `rx_team` 十一张表里的行数与团队修订号不变。
- **AC#2**：`read-queries.spec.ts`：审核者按合并者的 `op-x` 查、合并者按作者的 `op-z` 查都是 `null`；查询时刻正好在保留期末尾时仍交回原回执，再晚一毫秒是 `null`（上传回执同样）；合并者去掉 read（保留 edit、review、merge）之后 `forbidden`，作者被移出之后查上传回执 `forbidden`。真栈 AC#2：把 `pull_operations` 那一行的 `created_at` 改到 29 天 23 小时之前仍交回原回执，改到 30 天 1 分钟之前（连同 `commit_operations`）两类都是 `null`；合并者的权限去掉 read 之后两类查询都是 403。
- **AC#3**：`read-queries.spec.ts`：两个合并了的 PR 加 250 个（一半是作者建的，其余三人轮流；每四个关掉一个，再给一些打开着的生成候选让更新时间交错），按「打开、作者甲」每页 50 条翻到底，合起来与内存库按（更新时间倒序、同一时刻标识倒序）排出的列表逐项相同、没有重复；第一页之后新建一个作者甲的 PR，后面的页不受影响，重新读第一页时它排在最前面。每条的入口与 `readTeamPull` 的 `viewer.can` 逐项相同；按来源引用、按状态筛与不筛（全部翻完）各自与内存库一致；不合规的 `limit`、状态、游标、来源引用与作者都是 `invalid` 并指明字段，失去 read 是 `forbidden`。真栈 AC#3：迁移所有者插入 250 个 PR（一小时之前、两两同一时刻、作者与状态各异，毫秒精度与服务端写下的相同），两个入口每页 50 条翻到底，与库里按 `updated_at DESC, pull_id COLLATE "C" DESC` 排出的列表逐项相同；翻页中途经命令入口新建的 PR 不出现在后面的页，重新读第一页时排在最前、入口与读 PR 相同。
- **AC#4**：`read-queries.spec.ts`：业务（审核者）与法务（丙，等业务）两个阶段，丙能批准的、已批准的、被回避的（他自己建的）、在等前置的打开 PR 各一个，另有关闭的与没候选的；丙的收件箱只有能批准的那一个，与读 PR 的 `{ pull, can }` 相同；逐个读 PR 的 `can.approve` 依次是真、真、假、假、假、假——已批准的那个仍为真（US-322 允许重复批准），但丙的批准已计入法务阶段，所以不在收件箱里；整个收件箱是一个事务（内存库的事务数只加一）。批准过旧候选、候选重新生成之后 PR 回到丙的收件箱；丙失去 review 之后收件箱为空、被移出之后 `forbidden`；装了扩展时扩展回避丙的那个 PR 不在他的收件箱里。`read-handler.spec.ts`：`GET inbox` 一次交回，带查询参数是 400。真栈 AC#4：两个入口上丙的 `GET inbox` 只有能批准的那个、入口与读 PR 相同，四个 PR 的 `can.approve` 是真、真、假、假，审核者的收件箱只有在等前置的那个。
- **AC#5**：`read-queries.spec.ts`：主干上有 p1、p2，任务分支把 p1 改成 10、p2 改成 20、新增 p3，主干另把 p1 改成 5，候选在 p1.amount 上冲突、作者选来源；按标识读当前候选，交回候选本身与三条改动（p1 `update` 5→10、p2 `update` 2→20、p3 `insert`，字段新旧值都在、按记录位置排序）；主干前进、重新生成之后按旧候选的标识读，结果与生成时逐项相同；PR 合并之后新旧两个候选照样读得到、内容不变。按页取（`limit: 2`）游标接着上一页、总数不变，读候选不写存储；别的 PR 的候选、不存在的候选与 PR 是 `not_found`，不合规的标识、游标与 `limit` 是 `invalid`。真栈 AC#5：两个入口上同一个场景，当前候选的三条改动逐字段相同，主干前进、重新生成、批准、合并之后旧候选读出的响应体与生成时相同，`limit=2` 时 `nextCursor` 是 `2`。
- **AC#6**：`read-queries.spec.ts`：schema 登记、改规则、合并与撤销要求修改四类审计各相隔一分钟；管理员读到全部（新的在前，合并那条带 PR、候选、合并提交与合并人），按类别（合并与撤销）、按时间范围（含起点、不含终点）与按 PR 筛各自只交回符合的；`limit: 3` 翻页时中途新记下的审计不打乱下一页；只读成员与只有 review 的成员是 `forbidden`（`needs_manage`）；空的、重复的、未知的类别，不合规的时刻、终点不晚于起点、不合规的 PR、游标与 `limit` 都是 `invalid` 并指明字段。`read-handler.spec.ts`：`GET audit` 的 `kind` 可以重复，未知参数是 400。真栈 AC#6：两个入口上四类审计按序号新的在前，按类别、按时间范围（用读到的两条审计的时刻作起点与终点）筛与翻页都只交回符合的，只读成员与只有 review 的成员是 403。
- **AC#7**：收件箱进了三端绑定：平台包加 `TeamReviewInbox`（`team.inbox(partition)`，`refresh()` 一次请求读回全部，状态流 `status`、`items`、`error`），三端各加 `useTeamReviewInbox`（Angular `Signal`、React 渲染快照、Vue `ComputedRef`，字段同名同义）。三端 `use-team-review-inbox.spec.ts` 同名同断言地经内存里的命令入口跑 AC#4：丙的 `items` 只有能批准的那个、与读 PR 的 `{ pull, can }` 相同，四个 PR 的 `can.approve` 是真、真、假、假，`refresh()` 只发了一个 `GET .../inbox`；另有挂载当场的快照、没有会话时的拒绝进状态与卸载即退订。三端绑定的导出还没加时，三端这个文件里的用例全部以 `useTeamReviewInbox is not a function` 失败，加上之后三端都通过。回执查询、分页列表、候选与审计是一次性的读取，不进绑定（三端直接调 `TeamCommitClient.receipt` 与 `TeamPullClient` 的方法），所以 AC#1 不经绑定跑；`read-client.spec.ts` 覆盖了这两个客户端的回执查询（自己的、别人的、没落库的、失去 read 的，请求路径、令牌、连不上与没有会话）。
- **AC#8**：`reads.stack.spec.ts` 的 AC#1～#6 在 Node（`node:26-slim`）与 Edge Function（`supabase/edge-runtime` v1.74）两个入口上结论一致（`pnpm nx run rx-plugin-team:test-stack -- reads`，两个入口的用例全部通过）；那一次 full 组把加了索引的 `07` 与其余参考 SQL 各装两遍。

本故事没有改任何既有用例的断言：US-239、US-321、US-322、US-334、US-335、US-336、US-337、US-338、US-340、US-341、US-343 的单测（`pnpm nx test rx-plugin-team`）、三端绑定用例与 `test-runtimes` 不改断言通过。

保留：

- **收件箱的口径比 Admin 的窄**：平台只列「能批准（与读 PR 的 `can.approve` 同一推导）且没有一份还算数的批准」的打开 PR。Admin 的 `admin_review_inbox()` 另外列出在等前置阶段的、候选过期或有冲突的（能不能批准留给批准时裁决），直接合并档下列出持有 merge 的非作者成员要合并的，并且在审核者的要求修改仍针对来源当前头时不列出；平台这边要求修改过的审核者照样看得到这个 PR（他可以批准来解除）。ADMIN-US-290 阶段 E2 要么接受平台口径，要么在 Admin 的扩展读取里补。
- **数据 PR 的回执不带命令名**：`receipt()` 交回命令当时的结果对象或 `null`，回执表不记是哪一种命令，客户端按自己发出的请求解释。提交交换的回执按分区 × 操作 ID 存，别人以同一个 ID 上传过时查到的是 `null`（与上传时的 `idempotency` 判定一致）。
- **候选的结果增量读时重算、不存储**：成本与两侧的改动以及目标头之后主干改到的记录有关；重算的摘要指纹与生成时不同即 `ancestry`（`candidate_inconsistent`），不交回别的内容。重算按候选生成时的 schema 版本取系统字段（读 `rx_team.schema_versions`）。
- **PR 列表按更新时间排序**：翻页过程中被改动的 PR 移到最前面，要从第一页重读才看得到它的新位置；游标是毫秒精度，服务端写下的更新时间都是毫秒精度，不经引擎、带微秒写进 `rx_team.pulls` 的行在同一毫秒内的顺序不保证。
- **审计的时刻**：PostgreSQL 上是事务开始的时刻（`created_at DEFAULT now()`），内存库是记下时的时钟。
- **存储接口**：`TeamPullStore` 多了要实现的 `pagePulls`、`pageAudit`、`readChainTo` 与 `readSchemaVersion`；`TeamAuditEntry.kind` 改为同一个联合的命名类型 `TeamAuditKind`。自己实现存储的调用方要跟着加。
- **参考 SQL 的结构变了**：`07` 多了四个索引（`pulls_updated`、`pulls_state_updated`、`audit_kind_seq`、`audit_time`），没有新函数、没有授权变化；Admin 预演栈的结构基线（`migration-check` 的产品结构导出含 `rx_team`）下次重建时会看到这四个索引。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E3，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认) 第 1 项，待确认；只读查询不变）**：读候选与它的结果增量抽成 `teamCandidateWithDelta`，只读查询 `readTeamCandidate` 与扩展钩子的 `readCandidateDelta` 共用同一个重算，后者不分页。只读查询的接口、分页与错误不变。用例：`preview-reads.spec.ts` 原有各例不改断言通过，另有「ADMIN-US-290 P-E3」把两者逐项对账。记在 [US-334](US-334-team-server-extension-seam.md) 的后续里。

## 技术笔记

- **回执查询走哪条路**（已定）：两类回执都在命令入口上查（`GET receipts/commits/:operationId`、`GET receipts/pulls/:operationId`），与读 PR 同一个只读事务、同一口径的成员判定；不为它开 RLS 或客户端可执行的函数。
- **候选的结果增量**（已定）：只在读时算，候选表不变。来源从 S 沿第一父走到 B（`readChainTo`，不看途经的提交此刻是否已经随合并进了主干，PR 合并之后照样走得通），T 的内容由主干内容撤掉 T 之后的合并得出，再撤掉 B 到 T 之间的合并得到 B；改动一页至多 1000 条，大小上限随 [US-339](US-339-team-pull-preview-lifecycle.md) 的记录数上限（候选至多 10,000 条改动）。
- **要改的文件**：`src/server/pull-engine.ts`（回执查询、列表与收件箱、旧候选、审计读取）、`src/server/commit-engine.ts`（提交交换回执）、`src/server/commit-handler.ts`（新路由）、`src/server/pull-view.ts`、`src/server/pg-pull-store.ts`、`src/server/pg-commit-store.ts`、`sql/07-pulls.sql`（列表与审计的索引）、`src/pull-protocol.ts`、`src/pulls.ts`、`src/commits.ts`、三端绑定（若暴露）、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-321 提交图远端交换](US-321-supabase-commit-exchange.md)、[US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)
- Admin [D-15](../../../rx-admin-template/requirements/decisions.md#d-15显式同步的词汇计量与边界)、[D-29](../../../rx-admin-template/requirements/decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口)、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C13](../../../rx-admin-template/requirements/collaboration-contract.md#c13多标签页写入待确认请求与本机库下线)
