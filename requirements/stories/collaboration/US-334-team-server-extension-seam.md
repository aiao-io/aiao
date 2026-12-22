---
id: US-334
title: 团队协作服务端的事务内扩展点：应用的检查、合并阻塞与副作用在平台的同一个事务里生效
status: Done
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-22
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
2. **应用进不了平台的事务。** `./server` 入口导出 [`pgCommitDatabase`](../../../packages/rx-plugin-team/src/server.ts)，没有导出它背后的存储类（`pg-pull-store.ts` 里未导出的 `PgTeamStore`）与事务助手（`pg-commit-store.ts` 里未导出的 `pgTransaction`；本故事把它导出为 `pgTeamTransaction`，另加 `pgTeamStore` 与 `pgTeamDatabase`）。应用要么另开事务（锁顺序对不上），要么改不了平台的写入。
3. **请求体没有给应用的字段。** 上传命令 [`TeamCommitUploadCommand`](../../../packages/rx-plugin-team/src/server/commit-engine.ts) 只有分区、操作 ID、引用、预期头与提交；建 PR 的 [`TeamPullCreateCommand`](../../../packages/rx-plugin-team/src/server/pull-parse.ts) 只有操作 ID、来源引用与标题。分支的名字、起点这类登记信息带不进来。
4. **错误映射只认可重试的错误。** [`translated()`](../../../packages/rx-plugin-team/src/server/pg-commit-store.ts) 只把可重试的 SQLSTATE 换成 `unavailable`，其余原样抛出，命令入口回 500。
5. **锁顺序已经定好。** 数据 PR 的写命令先锁团队行（`FOR NO KEY UPDATE`）、再锁成员行（`FOR SHARE`）、再锁 PR 行、最后锁引用的咨询锁（[US-322](US-322-pr-only-write-mode.md) 技术笔记「锁顺序整合」）。扩展在这把锁之下运行，就与撤权、审核、合并按同一顺序裁决。

## 范围边界

### In Scope

- **扩展接口**：`TeamCommitHandlerOptions` / `TeamCommitEnvOptions` 加一个可选的扩展对象 `TeamServerExtension<X>`，钩子是 `beforeUpload`、`beforeOpenPull`（即计划里的建 PR 之前，重开时也调）、`pullSteward`、`excludedReviewers`、`mergeBlockers`、`beforeReplay`、`afterCommand` 与 `mapError`。钩子拿到调用者、分区、命令、同一个事务里只读的平台读法（`TeamHookReads`）与绑定在这个事务上的应用存储。
- **同一个事务**：钩子在平台加锁之后、提交之前运行；钩子抛出即整笔回滚，平台与扩展的写入都不留。检查、推导与重放钩子拿只读的应用存储，`afterCommand` 是唯一写的钩子。
- **不透明的应用字段**：上传与建 PR 的请求体可带一个 `meta`（JSON 对象，至多 16 KiB），平台不解释，原样交给钩子，计入请求指纹。
- **约束错误映射**：应用登记 SQLSTATE（或错误类型）到带类型的错误码与 HTTP 状态；登记过的错误不回 500、不进 `onError`；应用表上的唯一约束不再被当成平台的可重试错误。
- **导出按连接的存储工厂与事务助手**：`pgTeamStore`、`pgTeamTransaction` 与 `pgTeamDatabase`，应用自己的命令（16 种 Admin 专属命令）能在同一套锁顺序下用平台存储，不必复制 SQL。
- 不给扩展时行为不变：指纹、回执、写命令的响应与错误体、语句顺序都与之前相同，唯一可见的变化是读 PR 多了 `extensionBlockers: []`。

### Out of Scope

- 扩展里的产品规则本身（分支登记、转交、接替、讨论、通知、配额、审计、目录）：Admin 的 ADMIN-US-290。
- 平台要直接承接的规则：压缩合并 [US-336](US-336-team-squash-merge-trunk-paging.md)、审批阶段 [US-337](US-337-team-policy-stage-prerequisites.md)、组合命令 [US-338](US-338-team-composite-commands-auto-merge.md)、预览生命周期 [US-339](US-339-team-pull-preview-lifecycle.md)、schema 登记与检查 [US-340](US-340-team-schema-deploy-registration-checks.md)。
- 客户端：扩展只在服务端，三端绑定不变。

## 验收标准

| #   | 前置条件                                                                          | 操作                                                                                                                                                                                         | 预期结果                                                                                                                                                                                                                               | 状态 |
| --- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 测试扩展的 `beforeUpload` 拒绝非分支所有者（`forbidden`，`ext:not_branch_owner`） | 非所有者带过期的预期头上传；所有者上传                                                                                                                                                       | 前者回 403 与扩展的细节，先于 `diverged`；提交、引用、回执与扩展表都不写，`afterCommand` 不被调用；后者成功                                                                                                                            | ✅   |
| 2   | 扩展在 `afterCommand` 里经同一连接写自己的表                                      | 上传、建 PR、生成候选、审核、合并、关闭、重开、改规则、登记 schema 各一次；再让 `afterCommand` 写完后抛错、让平台写回执失败各一次                                                            | 每条写命令恰好调一次，读得到本事务里平台刚写的行；两次失败都整笔回滚，平台行、扩展行、回执与团队频道事件都不留                                                                                                                         | ✅   |
| 3   | 同上                                                                              | 同一操作 ID 重发每条命令；上传换了 `meta` 重发；`meta` 键序不同重发                                                                                                                          | 重发不再调用任何钩子（`beforeReplay` 除外），响应与第一次相同（含 `extension`），扩展表行数不变；换 `meta` 回 `idempotency`；键序不同照常重放                                                                                          | ✅   |
| 4   | 扩展的 `beforeReplay` 要求上传的重放者仍是分支所有者                              | 分支移交之后原所有者重发已成功的上传                                                                                                                                                         | 回 403，回执不变                                                                                                                                                                                                                       | ✅   |
| 5   | 扩展的建 PR 前检查要求 `meta` 里有登记号                                          | 不带、带、超过 16 KiB 的 `meta` 各建一次 PR；不装扩展时带 `meta` 上传                                                                                                                        | 不带时被扩展拒绝；带时成功，钩子拿到原样的 `meta`；超限与不装扩展时平台回 400 `invalid`（`field: meta`），钩子不被调用；不带 `meta` 的请求指纹与今天逐字节相同                                                                         | ✅   |
| 6   | 扩展的 `mergeBlockers` 在分支有未解决的必需线程时给出 `ext:required_threads`      | 读 PR；合并；一条按平台锁顺序（团队行 → 成员行 → PR 行）执行的应用命令并发解决线程                                                                                                           | 视图 `blockers` 以 `extension` 结尾，`extensionBlockers` 列出细节，`can.merge` 为假；合并回 409 `blocked`（`reasons` 以 `extension` 结尾，带 `details.extension`）；并发时合并要么先被拒、要么后成功，不出现 `40P01`                   | ✅   |
| 7   | 扩展的 `excludedReviewers` 含前任所有者，`pullSteward` 返回现任所有者             | 前任所有者批准、要求修改、撤销；现任所有者（带 edit）生成候选、关闭、重开；PR 作者（无 merge）生成候选                                                                                       | 前任所有者回 403 `excluded_reviewer`，他此前的批准不再计入；现任所有者能操作但不能批准；作者回 403 `needs_steer`；`viewer.can` 与裁决一致                                                                                              | ✅   |
| 8   | 应用的 `mapError`：`ZA999` 映射为 `conflict`；应用表的唯一索引映射为 `transient`  | 合并触发 `ZA999`；触发未登记的 SQLSTATE；触发未登记的应用 23505；触发登记了的 23505；钩子抛 `unauthenticated`、`idempotency`、`internal`、`diverged`、`unavailable` 或不带 `ext:` 问题的错误 | 依次为：409 `conflict`，`onError` 不被调用；500，`onError` 收到原错误；500（不再是无限重试的 503）；503 带 `Retry-After`；500，`onError` 收到 `TeamExtensionFault`（`cause` 是原错误）；平台自己的可重试 SQLSTATE 仍回 503，扩展改不了 | ✅   |
| 9   | 派生钩子、前置检查与重放检查拿到只读的应用存储                                    | 让它们在内存库里改扩展状态、在 PostgreSQL 上执行写或加锁的语句                                                                                                                               | 都回 500 并上报；`readTeamPull` 之后内存库状态逐字节不变                                                                                                                                                                               | ✅   |
| 10  | PR 行锁为 `FOR NO KEY UPDATE`                                                     | 上传的 `afterCommand` 插入外键指向 PR 的行，与合并这个 PR 并发 20 轮；另用一条 SQL 会话按同一顺序复现                                                                                        | 不出现 `40P01` 与锁超时；上传成功，合并成功或报 `stale`                                                                                                                                                                                | ✅   |
| 11  | 应用命令用导出的 `pgTeamTransaction` 与 `pgTeamStore` 按平台锁顺序加锁            | 与合并、改权限、上传并发执行                                                                                                                                                                 | 没有死锁，各自排队完成                                                                                                                                                                                                                 | ✅   |
| 12  | `./testing` 内存库装上扩展                                                        | 经 `memoryTeamServer({ extension })` 跑 AC#1～#9 的内存版本；`serialize: true` 下并发发同一操作 ID 两次                                                                                      | 结论与 PostgreSQL 一致；扩展状态随事务提交与回滚；`lockLog` 给出钩子相对平台锁的位置；重复请求只执行一次                                                                                                                               | ✅   |
| 13  | 不装扩展                                                                          | 跑 US-321、US-322、US-239 的单测与真栈用例，以及三端绑定用例                                                                                                                                 | 不改断言全部通过；可见变化只有 PR 视图多了 `extensionBlockers: []`                                                                                                                                                                     | ✅   |
| 14  | 一次性栈上 Node 与 Edge Function 两个入口装同一个测试扩展                         | 两个入口各跑 AC#1～#11 的真栈用例；`test-runtimes` 跑 `extension-handler.spec.ts`                                                                                                            | 两个入口结论一致                                                                                                                                                                                                                       | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`；真栈用例在 `src/__tests__/stack/extension.stack.spec.ts`，两个入口经 `describe.each` 跑同一组，`/ext` 之下装着 `stack-extension.ts` 的测试应用与 `fixtures/extension.sql` 的表）：

- **AC#1**：`server-extension-upload.spec.ts`「beforeUpload：在 diverged 之前拒绝」（非所有者带过期的预期头得到 `ext:not_branch_owner` 而不是 `diverged`，内存库状态逐字节不变，钩子记录里只有 `beforeUpload`；主干种子检查仍在钩子之前）；`extension-handler.spec.ts` 经命令入口回 403 与完整的错误体；真栈 AC#1 两个入口都按库里的行数确认提交、引用、回执、扩展的审计与分支表都没有写。
- **AC#2**：`server-extension-pulls.spec.ts`「afterCommand：每条写命令恰好一次」逐条核对九种命令的事件（候选的 `previous` / `delta` / `sideCommitIds`、审核之后的 `aggregate`、合并写进主干内容的 `records`、规则与 schema 的 `before`），结果与回执带 `extension`、`announce` 并进唯一的一次通知；「抛错即整笔回滚」覆盖写完再抛错与 `failOn('writePullReceipt')`。真栈 AC#2：扩展审计表按顺序是这九种命令，合并的 `afterCommand` 在同一个事务里读到平台刚推进的主干头，建 PR 的通知外键指向刚插入的 PR；`throw_after_create` 与平台记回执时的触发器（`fail-receipt-` 操作 ID 抛 ZA997）两次失败后平台行、扩展行、两种回执与团队修订号都不变。
- **AC#3**：`server-extension-upload.spec.ts`「重放与 meta 的指纹」、`server-extension-pulls.spec.ts`「同一操作 ID 重发建 PR、审核与合并」（钩子记录为空、通知条数与日志不变、响应含 `extension` 相同）；真栈 AC#3 两个入口重发上传、建 PR、生成候选、审核与合并，响应相同、行数不变，换 `meta` 回 409 `idempotency`，键序不同照常重放。
- **AC#4**：`server-extension-pulls.spec.ts`「beforeReplay：重放的授权」（上传与 PR 命令的重放都能被拒，钩子看得到回执里的 `extension`）；真栈 AC#4 两个入口分支转手之后原所有者重发回 403，`commit_operations` 里的回执逐字不变。
- **AC#5**：`extension-meta.spec.ts`（缺省、对象、数组、NUL、超限）；`fingerprint-stability.spec.ts` 钉住不带 `meta` 的上传与建 PR 的请求指纹（金值由落地前的代码算出）；`extension-handler.spec.ts`「不装扩展」在 Node 与 Supabase Edge Runtime 上都回 400 `field: meta` 且一个事务都没开；真栈 AC#5 两个入口：缺登记号回 `ext:ticket_required`，超限回 `invalid` 且行数不变，带了的 `meta` 原样回到 `extension`。
- **AC#6**：`server-extension-pulls.spec.ts`「合并阻塞」（视图、`can.merge`、409 `details.extension`、审核时与已合并的 PR 不调 `mergeBlockers`）；真栈 AC#6 两个入口：合并先拿到团队行时它先被拒、线程随后解决；解决线程的应用命令先拿到团队行（会话挡住线程行）时合并排在后面并成功，两种先后都没有 `40P01`。
- **AC#7**：`server-extension-pulls.spec.ts`「推导」；真栈 AC#7 两个入口：前任所有者批准、要求修改、撤销都回 `excluded_reviewer`，他之前的批准不再计入（合并回 `changes_requested`、`approvals_missing`），现任所有者生成候选、关闭、重开都成功但批准被拒，作者回 `needs_steer`，两人的 `viewer.can` 与裁决一致。
- **AC#8**：`server-extension-errors.spec.ts`（保留错误码与不带 `ext:` 的问题变 `TeamExtensionFault`，平台可重试的 SQLSTATE 不经 `mapError`，`transient` 只对 23 类成立）；`extension-handler.spec.ts` 经命令入口核对 409 不进 `onError`、没映射的 SQLSTATE 回 500 且 `onError` 收到原错误、映射的唯一约束回 503 带 `Retry-After`、保留错误码回 500 且 `onError` 收到带 `cause` 的 `TeamExtensionFault`（Node 与 Edge Runtime 各一遍）；`pg-commit-store.spec.ts` 钉住 23505 按 `schema` 分平台与应用；真栈 AC#8 两个入口依次触发 ZA999（409、主干头与全部行数不变）、ZA998、没映射的应用 23505、保留错误码（都是 500）、映射的唯一索引与 40001（都是 503 带 `Retry-After`，40001 在扩展的 `mapError` 里映射成 `conflict` 也改不了）。
- **AC#9**：`memory-team-database.spec.ts`（读模式是冻结的副本）、`server-extension-pulls.spec.ts`（读 PR 之后内存库状态逐字节不变，推导钩子改应用状态即 500 的 TypeError）、`pg-pull-store.spec.ts`（只读执行器拒绝 INSERT、UPDATE、DELETE、LOCK、`FOR SHARE`、`FOR NO KEY UPDATE`、`pg_advisory_xact_lock`、`nextval`、`set_config`，放行 SELECT 与 WITH，被拒的语句不发给数据库）；真栈 AC#9 两个入口在 `beforeUpload` 写、在 `pullSteward` 加锁都回 500，行数不变；只读执行器同样拒绝 `pg_try_advisory*` 与 `pg_notify`，读钩子拿不到锁、发不出通知（`pg-pull-store.spec.ts`）。
- **AC#10**：`pg-pull-store.spec.ts` 钉住 `FOR NO KEY UPDATE`；`pulls.stack.spec.ts`「US-334 AC#10」用一条 SQL 会话持着来源引用、合并停在锁来源引用上时插入外键指向这个 PR 的行——改动之前两个入口都以 `40P01`（合并回 `unavailable`）失败，改动之后插入提交、合并照常；真栈 AC#10 两个入口各 20 轮（工作台表挡住上传与合并，放开后上传的 `afterCommand` 给这个 PR 发通知），每轮上传成功、合并成功或报 `stale`，每个 PR 恰好一条上传通知。
- **AC#11**：真栈 AC#11 两个入口：归档（团队行 → 成员行 → 引用 → 应用的行）排在持着引用的上传之后、排在持着团队行的合并之后，与 `rx_team_set_permissions` 同时进行，全部完成；AC#6 的解决线程命令同样经 `pgTeamTransaction` + `pgTeamStore`。
- **AC#12**：`memory-team-database.spec.ts`（扩展状态随提交、抛错与失败注入一起提交或丢弃，`lockLog` 的上传与合并序列，`serialize` 下同一操作 ID 的两个并发请求只执行一次、两个响应相同，不排队时会各建一个 PR）；`server-extension-upload.spec.ts` 用 `lockLog` 确认 `beforeUpload` 运行时只持着成员行与引用；`extension-handler.spec.ts` 经 `memoryTeamServer({ extension })` 走 HTTP；`extension-placement.contract.spec.ts` B 部分钉住每条命令里钩子相对平台读写的位置。
- **AC#13**：US-321、US-322、US-239 的单测与三端绑定用例不改断言全部通过（`pnpm nx run-many -t lint typecheck build test -p rx-plugin-team rx-plugin-team-angular rx-plugin-team-react rx-plugin-team-vue`）；真栈的 `team`、`commits`、`pulls` 用例跑的是入口前缀之下不装扩展的命令入口；`extension-placement.contract.spec.ts` A 部分在改动之前录下每条命令的存储调用序列，改动之后不变，B 部分另确认给一个空扩展时序列也不变。两个测试辅助类（`pull-engine.spec.ts` 的 `JsonbTeamDatabase`、契约用例的记录库）改成把应用存储原样转交；平台用例里唯一改动的断言是 `pg-pull-store.spec.ts` 的 PR 行锁从 `FOR UPDATE` 改为 `FOR NO KEY UPDATE`，即 AC#10 有意的改动。
- **AC#14**：`extension.stack.spec.ts` 的 AC#1～#11 在 Node（`node:26-slim`）与 Edge Function（`supabase/edge-runtime` v1.74）两个入口上结论一致；`test-runtimes` 把 `commit-handler.spec.ts`、`pull-handler.spec.ts` 与 `extension-handler.spec.ts` 打包之后在 Node 与 Supabase Edge Runtime 上跑出同一份通过名单。
- **后续（ADMIN-US-290 阶段 C 构建计划 P2，纯增量）**：应用自己持有事务时，平台的命令也能在这个事务里一步步执行。`./server` 加了 `pgTeamBoundDatabase(client, app)`：每次 `transaction(work)` 是一个保存点（`SAVEPOINT rx_team_step_<n>`，正常即 `RELEASE`，抛错即 `ROLLBACK TO SAVEPOINT` 再释放、把错误抛回，平台的可重试错误照样换成 `unavailable`），不发 `BEGIN`、`COMMIT` 与 `SET LOCAL`；应用存储与 `pgTeamDatabase` 相同（写模式是这条连接，读模式是只读的执行器）。`./testing` 的 `MemoryTeamDatabase` 加了 `boundTransaction((database, store, app) => …)`：整个是一个内存事务，每一步开始时拍快照、抛错即还原（应用状态按原对象还原）。本故事的钩子、锁顺序与错误归类不变。用例：`bound-database.spec.ts` 在桩连接上钉住语句序列（保存点、释放、回到保存点，没有 `SET LOCAL`），`40P01` 换成 `unavailable`、应用表的 `23505` 与 `22012` 原样，`beforeUpload` 在只读存储上写入即 `TeamExtensionFault` 且语句不发给数据库；内存库上依次建 PR、生成候选（被 `afterCommand` 拒绝）、再生成候选，被拒的一步不留候选、回执与应用日志，失败之前拿到的应用存储照样写进事务，冻结的应用存储上写入即 `TypeError`，失败注入之后外层照常关闭 PR 并提交，与普通事务同一条队列。真栈 `stack/bound.stack.spec.ts` 两个入口经测试应用的 `/ext/app/bound` 在一个事务里依次写应用审计、跑平台写完提交与引用之后被扩展拒绝的上传、执行除以零的 SQL、跑在只读应用存储上写入的上传、再写应用审计并提交：库里只有前后两行应用审计，这个分区没有提交、引用与回执。
- **后续（ADMIN-US-290 阶段 C 构建计划 P3，纯增量）**：扩展加了钩子 `mergeMessage(pull)`，`TeamHookName` 随之多了 `'mergeMessage'`。它是同步的纯函数，拿到合并之前的 PR（副本），交回合并提交的说明；合并、一键合并、批准并合并与自动合并都经同一个合并步骤，双父合并与压缩合并都用它。交回的不是 1～10000 个字符的非空白文本、含 NUL 或钩子抛错，即 `TeamExtensionFault`（`mergeMessage`，命令入口回 500），整笔回滚；不给这个钩子时说明照旧是 `合并数据 PR：<标题>`，其余钩子与锁顺序不变。用例：`merge-message.spec.ts`（不装钩子时的说明；钩子给的说明用于双父与压缩合并、一键合并、批准并合并与自动合并；钩子拿到的 PR 还是 `open`，10000 个字符照收；空串、空白、10001 个字符、含 NUL、数字与 `undefined` 都是 `TeamExtensionFault` 且内存库状态逐项不变；抛错的 `cause` 是原错误），`extension-handler.spec.ts` 经命令入口合并取钩子的说明、交回空白说明回 500 且状态不变（`test-runtimes` 在 Node 与 Supabase Edge Runtime 上各跑一遍）；真栈测试应用的扩展给出 `Merge <标题>`，`extension.stack.spec.ts`「ADMIN-US-290 P3」两个入口合并之后库里合并提交的说明就是它。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E1、P-E2，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认) 第 1 项，待确认；纯增量）**：`meta` 从上传与建 PR 扩到每条写命令。客户端上传可带 `meta`、回执带扩展输出（P-E1，记在 [US-321](US-321-supabase-commit-exchange.md) 的后续里）；候选、审核、合并、关闭、重开、批准并合并、开关自动合并、改标题与描述、转草稿、改指来源、改规则与登记 schema 的请求体都收 `meta`，计入请求指纹（换了即 `idempotency`，键序不影响），经事件的 `input` 交给 `afterCommand`（合并、关闭与重开、改规则与登记 schema 的事件为此多了 `input`），`TeamPullClient` 的每条命令经选项的 `meta` 带；不带时请求指纹与之前逐字节相同，不装扩展时带它即 `invalid`。新的只读钩子 `beforePullCommand(context, { name, input, pull })`：每条 PR 与工作台命令调一次，组合命令以外层的命令名，在平台的锁（团队行 → 成员行 → 目标 PR 行）与回执查找之后、平台的任何校验与写入之前，扩展的拒绝因此先于平台的权限、状态与修订号检查；重放不调，应用存储只读。用例：`extension-meta.spec.ts`「meta：每条 PR 与工作台命令」，`fingerprint-stability.spec.ts`「ADMIN-US-290 P-E2」（不带 `meta` 的指纹金值由改动之前的代码算出），`extension-placement.contract.spec.ts` D 部分（位置、每条命令一次、重放与 `idempotency` 都不调、平台会以各个错误码拒绝的命令都是扩展的拒绝在先），`extension-handler.spec.ts`「ADMIN-US-290 P-E2 beforePullCommand」（经命令入口的拒绝、`mapError` 与只读存储上写入回 500，`test-runtimes` 在 Node 与 Supabase Edge Runtime 上各跑一遍），`bound-database.spec.ts`「ADMIN-US-290 P-E2」（PostgreSQL 的只读执行器，写的语句不发给数据库），`pulls.spec.ts` 的客户端用例；真栈 `extension.stack.spec.ts`「ADMIN-US-290 P-E2」两个入口。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E3，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认) 第 1 项，待确认；纯增量）**：钩子的读法 `TeamHookReads` 多了 `readCandidateDelta(partition, pullId, candidateId)`：交回一个候选的结果增量，与只读查询读候选（[US-342](US-342-team-read-receipts-pull-pages-audit.md)）是同一个重算，不分页、不加锁、交回副本。一键合并的 `mergeBlockers` 与 `afterCommand` 由此读到同一个事务里刚生成的候选；PR 或候选不存在、候选属于别的 PR 都是 `not_found`，钩子不接住即 `TeamExtensionFault`。用例：`preview-reads.spec.ts`「ADMIN-US-290 P-E3」四例（与事件的 `delta`、与只读查询逐项相同，超过一页照样一次交回，什么都不写）；真栈 `extension.stack.spec.ts`「ADMIN-US-290 P-E3」两个入口。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E4，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认) 第 1 项，待确认；只改装了扩展时的次序）**：上传到已被压缩合并收走的来源引用时，`beforeUpload` 先于平台的 `source_merged` 运行，从引用的 `squashedBy` 看得到它的终态，扩展的拒绝先报；放行了平台照样以 `source_merged` 拒绝，仍先于 `diverged`。不装扩展、或扩展不给这个钩子时次序与之前相同。用例：`extension-placement.contract.spec.ts` C 部分三例；Admin `team-extension.spec.ts`「已合并的分支（平台后续 P-E4）」（先报所有者与分支头，再以平台的 `source_merged` 拒，不报配额与父链）。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E5，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认) 第 1 项，待确认；纯增量）**：组合命令多了一步转到目标状态，记在 [US-338](US-338-team-composite-commands-auto-merge.md) 的后续里。对扩展来说它是一条命令：`beforePullCommand` 与 `afterCommand` 各一次，命令名是 `transition`；事件带 `before`、`input`、`steps`、`result`，`steps` 依次是执行了的单步，PR 已经是目标状态时是空的、`afterCommand` 照样调。`TeamCommandEvent` 因此多一个成员，穷尽分支的扩展要补上才编译得过（Admin 的 `team-events.ts` 已补）。
- **后续（可重试错误的范围补全）**：事务空闲超时 `25P03`、事务总时限 `25P04`、数据库崩溃恢复与启动中 `57P02`、`57P03`、会话空闲超时 `57P05`，以及 Supavisor 自己的暂时性错误（`XX000`，消息以括号码开头，按它公开的源码列出，没有在运行中的 Supavisor 上复现过）也换成 `unavailable`；`pgTeamTransaction` 借出连接期间自己听 `error` 事件，途中断开同样是 `unavailable`，之前是 500，而且没有监听者时 Node 进程会结束。意外错误的记录钩子另拿到命令的操作 ID。用例：`pg-commit-store.spec.ts`「事务途中连接断开」与两组可重试错误、`commit-handler.spec.ts`、`server-extension-errors.spec.ts`。

## 技术笔记

- **设计取舍**：一个扩展对象挂具名钩子（不是按命令登记，也不是装饰存储）；钩子拿到同一个事务里只读的平台读法（`TeamHookReads`，没有加锁、写入与通知）加应用自己的存储（`TeamAppBinding<X>`：`read()` 给检查、推导与重放，`write()` 只给 `afterCommand`）。`TeamPullDatabase<X>` 的 `transaction` 写成函数类型的属性，数据库与扩展的应用存储类型不一致时编译不过；`teamCommitHandler` / `teamCommitHandlerFromEnv` 分两个重载（不带扩展的非泛型在前），既有的调用写法（如 `{ transaction: () => Promise.reject(...) }` 的替身）照常编译。
- **钩子的位置**：回执在第一个钩子之前读，钩子只在新请求上运行。上传：引用锁 → 回执 → 主干种子检查 → `beforeUpload` → `source_merged`（P-E4 起在钩子之后）→ `diverged` → 写提交与引用 → `afterCommand` → 回执。PR 命令：团队行 → 调用者 → 回执 → PR 行 → `beforePullCommand`（P-E2）→ 工作台 → 推导钩子 → 平台检查与写入 → `afterCommand` → 一次通知 → 回执。合并阻塞在团队行之下、锁引用之前求值；读 PR 不锁团队行、不写，三种推导都按只读的应用存储算。
- **锁**：PR 行由 `FOR UPDATE` 改成 `FOR NO KEY UPDATE`（与团队行同理）：PR 命令之间照样互斥，扩展插入外键指向 PR 的行时取的 `KEY SHARE` 不再与持着 PR 行、等来源引用的合并互相等待。上传的钩子不能发通知（`pull_event` 改团队行），应用的表不要设外键到 `rx_team.members`。
- **错误**：`translated()` 只把平台表上的 23505（没带 `schema` 或 `rx_team`）当成可重试；应用表上的交给 `mapError`。平台可重试的 SQLSTATE 在 `pgTeamTransaction` 里就换成 `unavailable`，扩展改不了。只读执行器按词法拒绝写入与加锁的语句（SELECT 里调用的 VOLATILE 函数挡不住，内存库的冻结副本与读 PR 之后状态不变的用例兜着）。
- **与设计稿的出入**：`TeamCommitUploadCommand.meta` 与 `TeamPullCreateCommand.meta` 是可选字段（不带时不出现），而不是必填的 `meta: … | null`——必填会改动 US-321 用例对解析结果的 `toEqual` 断言，也会让手写命令对象的调用方编译失败；钩子拿到的 `TeamPullOpening.meta` 仍是 `TeamJsonObject | null`。
- 扩展只在服务端，不进前端产物（epic-017 决策 2：前端不引入 `./server`）；三端绑定只多了类型上的 `extension` 阻塞原因与 `extensionBlockers`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)（「已知边界与遗留风险」）
- Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约](../../../rx-admin-template/requirements/collaboration-contract.md) C09、C10、C12
