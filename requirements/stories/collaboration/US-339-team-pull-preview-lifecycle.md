---
id: US-339
title: 数据 PR 的预览生命周期：审核者刷新过期预览、审核中推送当场重算、关闭后仍可撤销阻塞、描述与草稿、改指来源与记录数上限
status: Done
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
| 1   | PR 待审核、候选无冲突；之后主干前进，候选过期                      | 只有 review 的审核者刷新；他再刷新一次；他带冲突选择刷新                         | 第一次成功，新候选绑定新的主干头；第二次以 `state` 拒绝（候选仍是当前的）；带选择的以 `forbidden` 拒绝                                   | ✅   |
| 2   | 两名审核者同时看到过期的候选                                       | 两人同时刷新                                                                     | 一人成功；另一人得到 `conflict`（PR 修订号已变），候选只生成一次                                                                         | ✅   |
| 3   | PR 待审核，已有一名审核者批准                                      | 作者向来源引用推送新版本                                                         | 上传的同一个事务里生成新候选，旧批准不再计数，自动合并（若开启）关闭；扩展点收到「有新版本」与已批准的审核者名单；上传失败时这些都不发生 | ✅   |
| 4   | 同 AC#3，但新版本与主干冲突                                        | 推送                                                                             | 照样生成新候选，带冲突、没有选择；审核者看到的是带冲突的新候选                                                                           | ✅   |
| 5   | PR 已关闭、未合并，上面有一名审核者的要求修改；同一分支上开了新 PR | 持有 manage 与 review 的成员写理由撤销；不带理由再撤销一次                       | 前者成功并写审计；后者以 `invalid` 拒绝；撤销之后新 PR 的阻塞里不再有这条要求修改（按分支延续由扩展计算时同样）                          | ✅   |
| 6   | 作者建 PR，带描述，状态为草稿                                      | 审核者批准；合并者合并；作者改描述；作者转为待审核再批准                         | 草稿上批准与合并都以 `state` 拒绝；改描述 PR 修订号加一；转为待审核之后批准照常                                                          | ✅   |
| 7   | PR 打开，有候选与一个批准；作者另推了一条接替分支                  | 作者把 PR 改指接替分支（带预期修订号）；另一名成员把另一个 PR 改指同一条接替分支 | 前者成功：PR 标识与审核历史保留，候选与批准过期，审计记下新旧来源；后者以 `state` 拒绝（该引用已是打开 PR 的来源）                       | ✅   |
| 8   | 候选改动 10,001 条记录；另一个 PR 的候选结果没有改动               | 生成候选并合并前者；合并后者                                                     | 前者以 `limit` 拒绝，写明条数与上限，不等到入口超时；后者以 `empty` 拒绝，PR 仍可关闭                                                    | ✅   |
| 9   | Angular / React / Vue，服务端用 `./testing` 的内存命令入口         | 经三端 `useTeamPull` 刷新过期候选、改描述、转草稿、改指来源                      | 入口与结果三端同名同断言                                                                                                                 | ✅   |
| 10  | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                 | 两个入口各跑一遍 AC#1～#8；AC#3 另做上传与合并同时进行的并发用例                 | 结论一致，没有死锁                                                                                                                       | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack -- preview`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`；内存里的用例在 `src/__tests__/preview-lifecycle.spec.ts`（领域引擎，逐条对 AC#1～#8）与 `preview-client.spec.ts`（命令入口、`TeamPullClient`、`TeamPullSession`、`regenerateOnPush` 与请求体解析），真栈用例在 `src/__tests__/stack/preview.stack.spec.ts`，两个入口经 `describe.each` 跑同一组，走入口 `/push` 之下打开了 `regenerateOnPush` 的命令入口（测试应用 `stack-extension.ts` 的 `previewExtension`）。Admin 一侧由 ADMIN-US-290 AC#8、AC#9 验收）：

- **AC#1**：`preview-lifecycle.spec.ts`「AC#1」：主干前进之后读 PR 为 `current: false`、阻塞 `stale` 与 `approvals_missing`，只有 review 的审核者 `can.refreshCandidate` 为真（只读成员为假）；他刷新成功，新候选的生成者是他、来源头不变、目标头是新的主干头，PR 修订号到 3、`can.approve` 变真；再刷新以 `state`（`candidate_current`）拒绝；主干再前进之后带冲突选择刷新以 `forbidden`（`refresh_only`）拒绝，内存库状态逐项不变。还没有候选时审核者与只读成员照旧 `needs_steer`，作者与合并者照旧能生成；草稿上审核者刷新以 `state`（`draft`）拒绝而作者的 `can.refreshCandidate` 为真。真栈 AC#1 两个入口：200 的候选 `createdBy` 是审核者、`target` 是新主干头，409 `state`、403 `refresh_only`，库里这个 PR 的候选两条。
- **AC#2**：`preview-lifecycle.spec.ts`：内存库排队（`serialize`）时两名审核者以同一个 PR 修订号同时刷新，一个成功、一个以 `conflict` 拒绝（`details.revision` 是新修订号），候选只多一条、读 PR 为 `current`。真栈 AC#2 两个入口经 `Promise.all` 同时发出：状态码是 200 与 409（`conflict`），库里候选两条、PR 修订号 3。
- **AC#3**：`preview-lifecycle.spec.ts`「AC#3」（上传带 `regenerateOnPush`，装一个只记事件的扩展）：审核者已批准、合并者开启了自动合并，作者往来源推新版本：回执照常；读 PR 的候选绑定新来源头 `t-2`、生成者是作者、没有冲突选择，PR 修订号加一、`autoMerge` 为空，阶段批准者为空、阻塞是 `approvals_missing`，审核记录仍是一条；扩展只收到一次 `afterCommand`（上传事件），`regenerated` 带前后的 PR、旧候选、新候选、`approvedBy: [审核者]` 与被关掉的自动合并；这个上传事务的锁依次是作者的成员行、PR 行、`main` 与 `tasks/t` 两个引用（按名字排序），没有团队行。`insertCandidate` 注入失败时上传被拒、内存库整份状态逐项不变；草稿与已关闭的 PR 推送之后只是 `current: false`、修订号不变（草稿的上传事务只锁成员行与引用）；不打开选项的上传照旧只让候选过期。`preview-client.spec.ts` 经 `memoryTeamServer({ regenerateOnPush })` 两种取值各走一遍。真栈 AC#3 两个入口：库里 PR 行的候选换了、修订号 4、`auto_merge_by` 为空，新候选的来源是 `t-2`、生成者是作者、`resolutions` 是 `[]`，测试应用在同一个事务里记下 `new_version` 通知与已批准的审核者；上传带 `meta.fail` 时扩展写完再拒绝（409 `ext:push_refused`），PR 行、来源引用与候选条数都不变。并发用例三轮，每轮同时发上传与合并：上传都是 200，合并是 200（PR 已合并、候选是原来的）或 409 `stale`（PR 打开着、候选的来源是 `t-2`），没有出现 503（死锁会以 `unavailable` 浮出）。
- **AC#4**：`preview-lifecycle.spec.ts`：审核中的来源与主干在 `amount` 上冲突，推送之后的新候选来源是 `raise-2`、没有冲突选择，冲突是 `amount` 一处（共同起点 100、来源 120、主干 110），阻塞 `conflicts` 与 `approvals_missing`，审核者的 `can.approve` 为假；真栈 AC#4 两个入口结论相同。
- **AC#5**：`preview-lifecycle.spec.ts`（装一个按分支延续计算要求修改的扩展 `mergeBlockers`）：第一个 PR 上财务要求修改之后关闭，同一分支上的新 PR 被 `ext:branch_changes_requested` 阻塞；关闭的 PR 上管理员的 `can.dismiss` 为真、审核者为假（`needs_manage`）；管理员写理由撤销成功，审计 `dismiss` 记下撤销者、被撤销者与理由；不带理由的撤销请求以 `invalid`（`field: reason`）拒绝；之后新 PR 的阻塞为空并合并成功。已合并的 PR 上撤销以 `state`（`not_open`）拒绝，关闭的 PR 上批准照旧 `not_open`。真栈 AC#5 两个入口经测试应用的 `previewExtension` 结论相同（400 / 200，库里审计行是撤销者与被撤销者）。
- **AC#6**：`preview-lifecycle.spec.ts`：建 PR 带描述、建为草稿，读 PR 的阻塞是 `draft` 与 `approvals_missing`、审核者的 `can.approve` / `requestChanges` 为假、作者的 `can.edit` 与 `markReady` 为真；批准、要求修改、合并与开启自动合并都以 `state`（`draft`）拒绝；作者改描述 PR 修订号 2 → 3（旧修订号 `conflict`，审核者改 `needs_steer`，描述改成空串之后不再出现）；转为待审核之后 `draft` 不再出现，再转一次以 `state`（`invalid_transition`）拒绝，批准照常；扩展依次收到 `create`、`candidate`、`edit`、`edit`、`draft`、`review`。转回草稿清掉开启着的自动合并，草稿照样占住来源（`pull_exists`），一步送审可带描述。真栈 AC#6 两个入口：建出的 PR 带 `draft: true` 与描述，批准与合并 409 `draft`，库里描述与草稿两列在改描述之后是新描述与 `true`，转为待审核之后是 `false`、修订号 4。
- **AC#7**：`preview-lifecycle.spec.ts`：作者带预期修订号把 PR 改指接替分支 `tasks/t2`：PR 标识不变、来源换成 `tasks/t2`、当前候选为空、自动合并清掉、修订号加一；审核历史仍是那一条批准（针对旧候选），阻塞回到 `no_candidate` 与 `approvals_missing`；审计 `retarget` 记下旧候选、`from`、`to` 与新来源的头，扩展收到 `retarget` 事件；重新生成的候选来源是 `t2-1`。合并者把自己的另一个 PR 改指同一条以 `state`（`pull_exists`，`details.pullId` 是占着它的 PR）拒绝。审核者与只有 merge 的成员 `needs_retarget`、旧修订号 `conflict`、不存在的引用 `no_source`、原来的来源 `same_source`、主干 `source_is_trunk`；持有 manage 的管理员可以改指别人的 PR，原来的来源随即可以再开 PR，关闭的 PR 不能改指。真栈 AC#7 两个入口：库里 PR 行的来源换成 `tasks/t2`、候选列为空，审核仍是一条，审计行记下作者、新旧来源与新来源的头，另一个 PR 改指同一条 409 `pull_exists`、只读成员 403。
- **AC#8**：`preview-lifecycle.spec.ts`：一个提交新增 10,001 条价格，生成候选以 `limit`（`too_many_records`，`count: 10001`、`limit: 10000`）拒绝、内存库状态不变；一步送审与 `direct` 档的一键合并同样 `limit`（合并的重算与生成候选是同一个计算，同一处拒绝）。分支上新增又删掉的 PR：候选摘要全零、读 PR 的阻塞是 `empty` 与 `approvals_missing`，合并以 `empty`（`empty_result`）拒绝、什么都不写；批准之后阻塞只剩 `empty`、`can.merge` 为假、合并仍是 `empty`，PR 照常关闭。真栈 AC#8 两个入口：10,001 条记录的候选 413（库里候选零条），空合并 409 `empty`，关闭 200。
- **AC#9**：三端 `use-team-pull.spec.ts` 同名同断言的「US-339 AC#9」：另一条分支合并进主干之后，审核者的 `blockers` 是 `stale` 与 `approvals_missing`、`can.refreshCandidate` 为真，`refreshCandidate()` 之后 `view.current` 为真、候选生成者是审核者、修订号 3；作者 `edit({ description })` 之后修订号 4，`setDraft(true)` 之后 `draft: true`、修订号 5、阻塞以 `draft` 开头、`can.markReady` 为真；`retarget('tasks/t2')` 之后来源换了、候选为空、修订号 6；只读成员改指被拒（`forbidden`，错误进状态，`needs_retarget`）。`entries` 常量加上五个新入口（作者与合并者的 `edit`、`convertToDraft` 为真，作者的 `retarget` 为真）。绑定包只改了 TSDoc（会话的新命令与入口），`useTeamPull` 原样订阅会话状态。
- **AC#10**：`preview.stack.spec.ts` 的 AC#1～#8（AC#3 另加上传与合并同时进行的并发用例）在 Node（`node:26-slim`）与 Edge Function（`supabase/edge-runtime` v1.74）两个入口上结论一致，没有死锁。

本故事有意改动的既有断言：`pull-engine.spec.ts`「只有 merge 能合并」对只读成员 `viewer.can` 的精确断言加上五个新入口（全为假）；三端 `use-team-pull.spec.ts` 的 `entries` 常量加上五个新入口；`squash-merge.spec.ts` 的空压缩合并由 `state`（`nothing_to_squash`）改为 `empty`（`empty_result`）——AC#8 的空合并规则对两种合并形状一视同仁。其余 US-321 / US-322 / US-334～US-338 / US-340 / US-341 / US-343 的单测、绑定用例与 `extension-placement.contract.spec.ts`（不装扩展时每条命令的存储调用序列）不改断言通过：作者与合并者生成候选的存储调用序列逐条不变，不打开 `regenerateOnPush` 时上传的调用序列逐条不变。

保留：

- 审核中推送放在命令入口的选项 `regenerateOnPush` 之后（默认关）：US-322「来源分支追加提交：候选过期」与 US-338 AC#6「来源推进之后批准写明 `source_updated`」的用例要求推送只让候选过期，不打开时照旧。重算按 PR 行与引用裁决：上传先不加锁地按来源找打开着的 PR，找到才锁 PR 行，再按名字排序锁来源与主干引用；找的那一刻还没有、之后才建出的 PR 不重算（候选照旧随推送过期，审核者可以刷新）。重算失败整笔上传回滚：候选计算的任一拒绝（`limit` 的 `too_many_records` 与 `task_too_long`、`ancestry`）都让这次上传以同一个错误失败，分支长到超限之后作者向它的推送一直失败，出路是把 PR 转为草稿或关闭（之后向这条分支的推送只让候选过期），或把 PR 改指别的来源。客户端一次推送分成几批上传时每批各重算一次、PR 修订号各加一，中间批次的候选是过渡状态。找的那一刻还是草稿、之后才转为待审核的 PR 同样这一次不重算。审核中推送的团队频道通知照旧只有 `refs`（不锁团队行就不带修订号，也不另发 `pulls`），扩展不能给上传加 `announce`。
- 转为待审核不在同一个事务里重算候选（Admin 的 `pr_state` 改为待审核时会重算）：过期的候选由审核者或作者刷新。
- 只有 review 的成员刷新出的候选带冲突时平台照样存下（Admin 现行拒绝这样的刷新，留给分支所有者）；需要时由扩展在 `afterCommand` 里按调用者不是掌舵人且结果有冲突拒绝（整笔回滚）。刷新一律不带冲突选择：过期候选上作者做过的冲突选择不带到刷新出的候选上，冲突重新成为阻塞（沿用旧选择在新的主干头上可能已经不是冲突，会让刷新以 `invalid` 失败）。
- 改指来源不调 `beforeOpenPull`：接替的登记与校验由扩展在 `afterCommand` 里做（抛错即整笔回滚）。
- 记录数上限对已经存在的超限候选也成立：合并重算时同样 `limit`。

## 技术笔记

- **审核中推送的锁**：上传今天只持来源引用的咨询锁、不锁团队行。重算要读工作台与 PR：在上传事务里按「PR 行 → 引用」的子序加锁会与合并（团队行 → 成员行 → PR 行 → 引用）冲突；实现前先定是让上传在推进待审核 PR 的来源时也按完整顺序加锁（只在有待审核 PR 时），还是把重算放到上传之后的另一个事务（就不再是「同一个事务」）。Admin 现行是同一个事务。
- **记录数上限放在候选计算里**：改动的记录数在三方合并时就知道，超限当场拒绝，不写候选。
- **要改的文件**：`src/pull-protocol.ts`（`TeamPull` 的描述、草稿状态，`can` 的刷新与改指入口）、`src/server/pull-engine.ts`（刷新的授权、关闭后撤销、改指、空合并）、`src/server/commit-engine.ts`（审核中推送的重算）、`src/server/pull-candidate.ts`（记录数上限）、`src/server/pull-parse.ts`、`src/server/commit-handler.ts`（新路由）、`src/server/pg-pull-store.ts` 与 `sql/07-pulls.sql`（PR 的描述与草稿列、审计类别）、`src/pulls.ts`、`rx-plugin-team-{angular,react,vue}/src/use-team-pull.ts`、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。
- **后续（ADMIN-US-290 阶段 C 构建计划 P1、P4）**：建 PR 与一步送审可以带客户端选定的 PR 标识 `pullId`（纯增量，记在 [US-322](US-322-pr-only-write-mode.md) 与 [US-338](US-338-team-composite-commands-auto-merge.md) 的后续里）；PR 标题、审核与撤销的理由、审批阶段名的上限放宽到 10000 个字符（Admin [D-44](../../../rx-admin-template/requirements/decisions.md#d-44阶段-c-放宽平台的标题理由与阶段名上限)，只放宽，记在 US-322 与 [US-337](US-337-team-policy-stage-prerequisites.md) 的后续里）。本故事改标题（`editTeamPull`）的上限随之是 10000 个字符。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E3、P-E5，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认) 第 1 项，待确认；纯增量）**：重开、改标题与描述、转草稿或待审核与生成候选可以并成一条命令 `transition`，在同一个事务里一起成立或一起回滚，记在 [US-338](US-338-team-composite-commands-auto-merge.md) 的后续里；要在转为待审核的同一个事务里生成候选（上文的保留项）就用它，分开的 `setDraft` 照旧不重算。扩展钩子按标识读候选的结果增量（`readCandidateDelta`）记在 [US-334](US-334-team-server-extension-seam.md) 的后续里。上传时锁来源引用的全部 PR（P-E6）暂缓、没有做：上传与 PR 命令并发时，PR 命令可能回 `stale`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-321 提交图远端交换](US-321-supabase-commit-exchange.md)（上传的锁）、[US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)
- Admin [D-20](../../../rx-admin-template/requirements/decisions.md#d-20更新分支用接替两端共用同一份字段级合并)、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-256](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-256-update-branch-local-or-unreviewed.md)、[ADMIN-US-257](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-257-succeed-reviewed-branch-with-trace.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)
