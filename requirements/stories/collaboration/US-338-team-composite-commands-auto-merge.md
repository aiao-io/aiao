---
id: US-338
title: 数据 PR 的组合命令：一步送审、一键合并、批准并合并与自动合并都在一个事务里，全有或全无
status: Done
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
| 1   | 来源分支已推送，与主干有一处同字段冲突                                                    | 作者一步送审，带当前来源头；再带一个旧的来源头送审另一条分支              | 前者一个事务里建 PR 并生成带冲突的候选，回执一条；后者报 `stale`，PR、候选与回执都没写                                    | ✅   |
| 2   | 档位 `direct`；作者同时持有 edit 与 merge                                                 | 一键合并一条无冲突的分支                                                  | 一个事务里建 PR、生成候选、合并：PR 已合并、主干前进、审计与回执各一条                                                    | ✅   |
| 3   | 同 AC#2，但分支与主干有冲突；另做一遍：检查有发现；再做一遍：档位是 `review`              | 一键合并                                                                  | 前两遍整笔回滚，不留打开的 PR 与候选，错误分别写明冲突与检查发现；第三遍以 `forbidden` 拒绝（需要审核的档位没有一键合并） | ✅   |
| 4   | 档位 `review`，PR 只差我的批准，我持有 review 与 merge                                    | 批准并合并；另做一遍：PR 还有一个未撤销的要求修改                         | 前者批准与合并一个事务；后者以 `blocked`（`changes_requested`）拒绝，我的批准也没有记下                                   | ✅   |
| 5   | 合并者开启自动合并；还差最后一个批准                                                      | 最后一名审核者批准                                                        | 同一个审核事务里合并，主干提交的作者与合并人都是开启者；回执是审核者的，带合并的结果                                      | ✅   |
| 6   | 同 AC#5，开启之后开启者的权限被改过一次（又改回 merge）；另做一遍：来源分支在开启之后推进 | 最后一名审核者批准                                                        | 批准照常记下，不合并，开启状态清掉，结果写明失效原因（权限 / 来源已更新）                                                 | ✅   |
| 7   | 同 AC#5，但还有一个检查发现                                                               | 最后一名审核者批准；之后作者修好检查并重新生成候选                        | 批准记下、不合并、开启状态保留；重新生成候选不触发合并（自动合并只在批准时触发）                                          | ✅   |
| 8   | 四个命令各成功一次                                                                        | 以同一个操作 ID 重发；以同一个操作 ID 换请求重发                          | 前者返回原回执、各表行数不变；后者报 `idempotency`                                                                        | ✅   |
| 9   | 回避名单里的成员（PR 作者、来源提交的作者）                                               | 批准并合并；开启自动合并后由他做最后一个批准                              | 都以 `forbidden`（`self_review`）拒绝；C04 的回归例（批准 C1 不能授权 C2）对批准并合并与自动合并同样成立                  | ✅   |
| 10  | Angular / React / Vue，服务端用 `./testing` 的内存命令入口                                | 经三端 `useTeamPull` 走一步送审、一键合并、批准并合并、开启与关闭自动合并 | 入口（`can`）、拒绝语义与服务端结果三端同名同断言                                                                         | ✅   |
| 11  | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                                        | 两个入口各跑一遍 AC#1～#9                                                 | 结论一致                                                                                                                  | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack -- composite`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`；内存里的用例在 `src/__tests__/composite-commands.spec.ts`（领域引擎，逐条对 AC#1～#9）与 `composite-client.spec.ts`（命令入口、`TeamPullClient`、`TeamPullSession`、读 PR 的新入口与请求体解析），真栈用例在 `src/__tests__/stack/composite.stack.spec.ts`，两个入口经 `describe.each` 跑同一组。Admin 一侧由 ADMIN-US-290 AC#8 验收）：

- **AC#1**：`composite-commands.spec.ts`「AC#1 一步送审」：主干与来源在 `amount` 上冲突时，一步送审只多一个写事务（锁了团队行的事务），交回的 PR 修订号为 2、带着候选，候选的冲突是 `amount` 一处（共同起点 100、来源 120、主干 110），作者的回执多一条、团队频道通知一次，锁顺序是团队行 → 调用者的成员行 → PR 行；带旧的来源头送审另一条分支回 `stale`（`source_moved`，`details.source` 是现在的来源头），内存库的整份状态与之前逐项相同。只读成员送审回 `needs_edit`、同一来源已有打开着的 PR 回 `pull_exists`，都不留 PR。`composite-client.spec.ts` 经命令入口回 200 / 409 / 403；真栈 AC#1 两个入口结论相同，PR、候选、审核、审计与回执的行数在 `stale` 前后不变。
- **AC#2**：`composite-commands.spec.ts`：`direct` 档、合并者（edit 与 merge）一键合并无冲突的分支，一个写事务里建 PR、生成候选、合并：PR 已合并（合并人是他）、主干推进到合并提交（第一父原主干头、第二父来源头、作者是他）、主干内容写入，审计只多一条（`merge`，`details.trigger` 为 `merge_branch`），他的回执只多一条，通知一次（`pulls`、`refs`）；真栈 AC#2 两个入口：库里的主干头是交回的合并提交，各表行数为 PR +1、候选 +1、审核不变、审计 +1、回执 +1，审计行是 `merge <合并者> merge_branch`。
- **AC#3**：`composite-commands.spec.ts`：冲突时回 `blocked`（`reasons: ['conflicts']`，`details.conflicts` 列出那一处，`findings` 为空），检查有发现时回 `blocked`（`reasons: ['checks_failed']`，`details.findings` 为 `required` 与 `unique`），两遍之后内存库状态都与之前逐项相同（没有打开的 PR 与候选）；`review` 档回 `forbidden`（`review_required`），状态不变；缺 merge 回 `needs_merge`、缺 edit 回 `needs_edit`。来源分支的作者可由扩展收紧：装了掌舵人钩子（分支所有者）时，不是所有者的管理员一键合并回 `forbidden`（`not_source_author`）、状态不变，所有者本人成功。真栈 AC#3 两个入口：冲突与检查发现都回 409、`review` 档回 403，三遍前后行数都不变。
- **AC#4**：`composite-commands.spec.ts`：PR 只差合并者的批准时批准并合并只多一个写事务，交回批准与合并的回执，PR 已合并、审核记录只有他这一条批准，合并审计的 `trigger` 为 `approve_merge`、阶段批准者是他；另一条 PR 上审核者要求修改之后，批准并合并回 `blocked`（`reasons: ['changes_requested']`，`changesRequestedBy` 是那名审核者），内存库状态与之前逐项相同（批准没有记下）；只有 review 的成员批准并合并回 `needs_merge`、批准同样没记下。真栈 AC#4 两个入口：200 之后 PR 已合并、审计 `trigger` 为 `approve_merge`；409 之后各表行数不变。
- **AC#5**：`composite-commands.spec.ts`：两个阶段的规则下合并者开启自动合并（PR 修订号 3，`autoMerge` 记下开启者、权限代次 1、来源头与开启时间），第一阶段的批准不触发；财务做最后一个批准时只多一个写事务、通知一次，审核结果带 `autoMerged`，PR 已合并、合并人是合并者、开启状态清掉，合并提交的作者是合并者，合并审计是 `trigger: 'auto_merge'`、`triggeredBy` 为财务，记下的回执属于财务、带合并的回执；这个事务里在团队行、财务的成员行、PR 行之后读了开启者的成员行，引用排在最后。真栈 AC#5 两个入口：`rx_team.commits.author_id` 是合并者，`rx_team.pull_operations` 里财务那一条回执的 `autoMerged.mergeCommitId` 就是这次合并，PR 行的 `auto_merge_by` 已清空。
- **AC#6**：`composite-commands.spec.ts`：开启之后开启者的权限被改成只读审核、又改回（权限代次加二），审核者批准：结果带 `autoMergeLapsed`（`permission`），没有 `autoMerged`，PR 仍打开、开启状态清掉，审核记录照常多出这条批准、阻塞为空；另一遍开启之后作者往来源推了新提交并重新生成候选，审核者批准：`autoMergeLapsed`（`source_updated`），PR 仍打开、开启状态清掉。真栈 AC#6 两个入口：权限经成员命令 `rx_team_set_permissions` 改两次（另一名带 merge 的成员开启，不影响别的用例），两种失效原因与内存里相同。
- **AC#7**：平台的检查发现让候选不可批准（批准本身回 `not_approvable`），所以「还有一个检查发现」用扩展的合并阻塞验证：`composite-commands.spec.ts` 装一个按应用状态给出 `ext:checks_failed` 的 `mergeBlockers`，开启自动合并之后最后一个批准既没有 `autoMerged` 也没有 `autoMergeLapsed`，读 PR 的阻塞是 `['extension']`、开启状态保留；修好检查之后阻塞为空（条件已凑齐）而 PR 仍打开，作者重新生成候选之后仍打开、开启状态仍在、主干头不变。平台自己的阻塞同理：还有要求修改时最后的批准不合并，撤销之后条件凑齐也不触发。真栈 AC#7 两个入口走 `/ext` 之下装了测试应用的命令入口（`ext-` 分区，未解决的必需线程阻塞合并）：结论与内存里相同，库里的主干头不变。
- **AC#8**：`composite-commands.spec.ts`：一步送审、开关自动合并、批准并合并与一键合并各以同一个操作 ID 重发，交回的回执与第一次相同，内存库状态逐项不变；同一个操作 ID 换了请求（标题、开关、理由）都回 `idempotency`。真栈 AC#8 两个入口：重发的响应与第一次逐字段相同，各表行数不变，换请求回 409 `idempotency`。
- **AC#9**：`composite-commands.spec.ts`：PR 作者兼来源提交的作者（管理员）批准并合并回 `self_review`，来源提交的作者（合并者）批准别人建的 PR 并合并回 `self_review`；合并者在管理员的 PR 上开启自动合并之后，管理员做最后一个批准回 `self_review`，PR 仍打开、开启状态仍在。C04 回归例：审核者批准选来源值的 C1，合并者手动改成 999 得 C2；按 C1 批准并合并回 `stale`，合并者（C2 上手动取值的人）批准并合并回 `self_review`；管理员开启自动合并之后审核者再批准 C1 回 `stale`、阻塞仍是 `approvals_missing`，财务批准 C2 才触发合并，合并的是 C2、主干上的金额是 999。真栈 AC#9 两个入口结论相同（库里 `rx_team.records` 的金额是 999）。
- **AC#10**：三端 `use-team-pull.spec.ts` 同名同断言的「US-338 AC#10」三条：还没有 PR 的会话（`pullId: null`）在 `review` 档一键合并回 `forbidden` 且错误进状态（`review_required`）、`view` 仍为空；一步送审之后会话跟着新 PR（修订号 2、候选的来源头 `t-1`），`can` 与作者的入口矩阵一致；`direct` 档一键合并之后 `view` 是已合并的 PR、`lastMerge` 就是主干头。合并者的 `can` 有 `approveAndMerge` 与 `enableAutoMerge`，开启之后变成 `disableAutoMerge`、`view.pull.autoMerge` 记下开启者与来源头，关闭再开启之后审核者批准，`view` 是由合并者合并的 PR、`lastMerge` 是这次合并；还有要求修改时 `can.approveAndMerge` 为假，批准并合并回 `blocked`（`changes_requested`）、审核记录只有那条要求修改，撤销之后变为真并合并成功。绑定包只改了 TSDoc（会话的新命令），`useTeamPull` 原样订阅会话状态。
- **AC#11**：`composite.stack.spec.ts` 的 AC#1～#9（另加只读成员送审被拒）在 Node（`node:26-slim`）与 Edge Function（`supabase/edge-runtime` v1.74）两个入口上结论一致。

本故事有意改动的既有断言：`pull-engine.spec.ts`「只有 merge 能合并」对只读成员 `viewer.can` 的精确断言加上三个新入口（全为假）；三端 `use-team-pull.spec.ts` 的 `entries` 常量加上三个新入口（合并者的 `approveAndMerge`、`enableAutoMerge` 为真，其余为假）。`memory-team-database.spec.ts` 的 PR 夹具补上 `autoMerge: null`（`TeamPull` 多了这个必填字段，不是断言）。其余 US-321 / US-322 / US-334 / US-335 / US-337 / US-341 的单测、绑定用例与 `extension-placement.contract.spec.ts`（不装扩展时每条命令的存储调用序列）不改断言通过：建 PR、生成候选、审核、合并、关闭与重开抽成同一组步骤函数之后，存储调用序列逐条不变。

保留：

- 一键合并的「来源分支的作者」平台默认是新 PR 的掌舵人，也就是建 PR 的调用者，默认总是成立；收紧靠扩展的 `pullSteward`（Admin 给分支的所有者）。
- 与 Admin 现行规则对齐、AC 里没写的三处：`direct` 档不能开启自动合并（`state`：`no_stages`，没有批准可等）；关闭 PR 清掉开启状态、重开不恢复；复核不过清掉开启状态时 PR 修订号不变（开关命令才加一）。
- 一键合并交回的 `blocked` 细节带 `conflicts` 与 `findings`（事务回滚之后再读不到那份候选），没有合并命令的 `changesRequestedBy` 与 `stages`（新建的 PR 上没有审核）。
- **后续（ADMIN-US-290 阶段 C 构建计划 P1，纯增量）**：一步送审可以带客户端选定的 PR 标识 `pullId`（同 US-322 建 PR 的后续：1～128 位字母、数字、下划线与连字符，用过即 `state`、`pull_id_taken`，PR、候选与回执都不写）；一键合并的 PR 标识仍由服务端生成，请求带了 `pullId` 即 `invalid`（`field: pullId`），在开事务之前拒绝。`parseTeamSubmitCommand` 收这个可选字段，`TeamPullClient.submit` 的请求可带它；`TeamPullSession` 与三端 `useTeamPull` 不变。不带时请求指纹与之前相同。用例：`pull-id.spec.ts`「P1 一步送审与一键合并」（送审用这个标识、候选挂在它上面，用过的标识整份状态不变；一键合并带它回 `invalid`、事务数不变），`pull-handler.spec.ts` 经命令入口的一键合并带它回 400，真栈 `composite.stack.spec.ts`「ADMIN-US-290 P1」两个入口一步送审带用过的标识回 409、带新标识成功，一键合并带它回 400。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E5，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认) 第 1 项，待确认；纯增量）**：第五条组合命令，一步转到目标状态（`transition`，`POST pulls/:pullId/transition`）。带预期的 PR 修订号与 `to`（`review` 待审核、`draft` 草稿、`closed` 关闭），可顺带标题与描述；转到待审核时另可带冲突选择与预期的来源头 `expectedSourceHead`（随别的目标带即 `invalid`）。一个事务里依次执行用得上的单步：重开 → 改标题与描述 → 转草稿或待审核 → 生成候选，或改标题与描述 → 关闭；规则与分开的命令相同（复用同一组步骤函数），PR 修订号逐步加一，一条回执、一次通知，任何一步不成整笔回滚。交回 `{ pull, candidate }`。目标就是此刻的状态时平台什么都不改（PR、候选与团队行都不写、不发通知），交回没改过的 PR，仍留回执、仍调扩展的 `afterCommand`；此时还带着标题、描述、冲突选择或来源头即 `state`（`invalid_transition`），不悄悄丢掉。已合并的 PR 回 `state`（`not_open`）。服务端导出 `transitionTeamPull` 与 `parseTeamPullTransitionCommand`，客户端 `TeamPullClient.transition()`，会话 `TeamPullSession.transition()`；三端 `useTeamPull` 原样订阅会话状态，绑定包没有改动。用例：`composite-commands.spec.ts`「P-E5 一步转到目标状态」四组（每一对起止状态的单步、回执、通知与钩子次数，与分开发的结果相同；同状态；各种拒绝之后内存库状态逐项不变；每一次写入分别失败都整笔回滚、同一个操作 ID 重试即成；请求体），`pg-pull-store.spec.ts`「ADMIN-US-290 P-E5」（一个事务里的语句次序，八处写入分别失败都以 `ROLLBACK` 收尾，同状态只写回执），`pull-handler.spec.ts` 的路由与错误码（`test-runtimes` 在 Node 与 Supabase Edge Runtime 上各跑一遍），`composite-client.spec.ts`「P-E5」的客户端与会话，`fingerprint-stability.spec.ts` 钉住新命令的请求指纹，真栈 `composite.stack.spec.ts`「ADMIN-US-290 P-E5」两个入口（起止状态逐个走一遍，触发器让 PR 行、候选、扩展的审计、团队行与回执的写入依次失败，各表与修订号不变，重试成功）。

## 技术笔记

- **组合命令复用单条命令的步骤函数**：把 `createTeamPull`、`generateTeamCandidate`、`reviewTeamPull`、`mergeTeamPull` 事务里的那一段抽成在同一个存储上执行的步骤，组合命令在一个 `withReceipt` 里依次调用；锁顺序不变（团队行 → 成员行 → PR 行 → 引用）。
- **自动合并的状态存在 PR 行上**（开启者、权限代次、来源头），读 PR 时给出；审核事务的末尾复核，复核与合并用合并命令同一份条件推导（`teamPullStatus()`）。
- **要改的文件**：`src/pull-protocol.ts`（命令与回执的形状、PR 上的自动合并状态、`can` 的新入口）、`src/server/pull-engine.ts`、`src/server/pull-parse.ts`、`src/server/pull-view.ts`、`src/server/commit-handler.ts`（新路由）、`src/server/pg-pull-store.ts` 与 `sql/07-pulls.sql`（PR 行的自动合并列）、`src/pulls.ts`（客户端与会话）、`rx-plugin-team-{angular,react,vue}/src/use-team-pull.ts`、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)（「已知边界与遗留风险」：批准并合并、自动合并留到迁移时补）
- Admin [D-19](../../../rx-admin-template/requirements/decisions.md#d-19审核绑定与合并权不被便捷入口放宽)、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-262](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md)、[ADMIN-US-263](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)
