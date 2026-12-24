---
id: US-336
title: 团队工作台可选压缩合并：主干只写单父版本，下载按主干序号分页，客户端落地单父的合并
status: Done
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, merge, squash, three-framework, admin]
---

# 用户故事：团队工作台可选压缩合并

## 作为/我想要/以便

**作为** 希望主干一次合并一个版本、分支上的中间版本不进主干的团队数据应用开发者（Admin：压缩合并是唯一的合并方式）
**我想要** 工作台可以设为压缩合并：合并在主干上写一个单父版本（父是事务内读到的主干头，内容是候选的结果，带候选引用），来源分支合并后是终态；主干下载按主干序号分页；客户端能认出并落地单父的合并
**以便** 主干历史一条直线，拉取成本只随主干版本数增长，Admin 改用平台引擎时 D-25 第 5 项与 ADMIN-US-275 的验收照旧成立

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 1 项（owner 拍板）：平台加压缩合并选项，Admin 保留压缩合并（[D-25](../../../rx-admin-template/requirements/decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 第 5 项不变）。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 的前置（AC#6）。

## Admin 踩到的症状

- 平台合并写双父提交，分支上的每个版本都随合并下发到每台设备；Admin 的历史、↓N、合并标签与「合并后回到主干」都按单父的压缩合并做（[ADMIN-US-275](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-275-squash-merge-single-parent-main.md) AC#1、AC#3、AC#5 在平台现状下不成立）。
- 主干下载要展开合并带进来的侧枝，段内有合并就要展开已知提交的祖先；双父合并让每一段都有合并，拉取成本随历史增长（[ADMIN-US-248](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md) 的拉取成本要求，Admin 今天按主干序号分页）。

## 现状

1. **合并只有双父一种。** [`mergeTeamPull`](../../../packages/rx-plugin-team/src/server/pull-engine.ts) 经 [`writeMergeCommit()`](../../../packages/rx-plugin-team/src/server/pull-engine.ts) 写合并提交：

   ```ts
   parentIds: [candidate.target, candidate.source],
   ```

2. **下载按第一父链往回走。** `rx_team_commit_page()`（`sql/06-commits.sql`）从分支头沿第一父链走到 `p_after`，合并提交的非第一父那一侧随合并下发；本页的第一父链上有合并时要展开 `p_after` 的祖先。
3. **主干序号已经有了。** `rx_team.trunk_commits`（`sql/07-pulls.sql`）给主干第一父链上的合并提交记 `mainline_seq`，下载还没按它分页。
4. **客户端导入的种类规则。** 工作树导入（`packages/rx-plugin-working-tree` 的 `import-batch.ts`，`KIND_RULES`）要求 `merge` 至少两个父、`normal` 至多一个父；Admin 的压缩合并版本因此写成 `kind: 'normal'` 加候选引用，客户端按「带候选引用的主干版本」认出合并（ADMIN-US-275 技术笔记）。

## 范围边界

### In Scope

- **合并形状按工作台配置**：默认双父（今天的行为），可设为压缩；改它要 manage、规则版本加一并写审计（放在合并规则里还是工作台上随实现定）。
- **压缩合并**：主干写一个单父版本，父是事务内读到的主干头，作者是合并人，单元是候选结果相对主干头的增量，带候选引用；PR 记下合并时的来源头，历史与审计经它追溯到分支上的版本与作者；回避名单照旧按分支上的版本计。合并的批准、候选绑定与原子性（C04～C06）不变。
- **来源分支终态**：压缩合并的工作台上，已合并的来源引用不再收上传、不能再作 PR 的来源，错误写明它由哪个 PR 合并；继续改就从主干开新分支。
- **下载按主干序号分页**：主干的下载按 `trunk_commits.mainline_seq` 取，成本与主干之外的历史无关；双父与单父混存的主干照样能下载。
- **客户端落地**：`TeamCommitSync` 拉取时认出压缩合并（候选引用对上本机分支），作者设备回到主干并快进，本机分支标为已合并，未推送的修改不丢；三端 `useTeamCommitSync` 暴露同一份落地结果。

### Out of Scope

- 合进主干以外的分支（Admin D-25 第 4 项）。
- 改写已有的双父合并提交。
- 自动归档已合并的分支、分支登记：Admin 的扩展（经 [US-334](US-334-team-server-extension-seam.md)）。

## 验收标准

| #   | 前置条件                                                                 | 操作                                        | 预期结果                                                                                                                                                                   | 状态 |
| --- | ------------------------------------------------------------------------ | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 工作台设为压缩合并；任务分支在起点之后有 3 个提交，PR 已批准、候选无冲突 | 合并                                        | 主干多 1 个提交：只有一个父（合并前的主干头）、作者是合并人、单元是候选结果相对主干头的增量、带候选引用；从新主干头沿父回溯不经过那 3 个分支提交；合并审计记下来源头与候选 | ✅   |
| 2   | 同 AC#1，另一台空设备                                                    | 经 `TeamCommitSync` 拉主干                  | 只下发主干上的提交，分支提交不下发；导入成功，本机主干头与服务端相同，数据与候选结果逐字段一致                                                                             | ✅   |
| 3   | 同 AC#1，作者设备停在来源分支上，没有未推送修改；另一份设备有未推送修改  | 两台设备各拉取一次                          | 前者认出这次合并，回到主干并快进，本机分支标为已合并；后者的未推送修改保留，落地结果写明还有未推送修改                                                                     | ✅   |
| 4   | 同 AC#1，合并已完成                                                      | 向来源引用再上传；以它为来源建 PR           | 都被拒，错误写明来源已由哪个 PR 合并；主干与引用不变                                                                                                                       | ✅   |
| 5   | 两个 PR 都已批准，第二个的候选基于第一个合并之前的主干                   | 先合并第一个，再刷新第二个的候选并合并      | 第一个合并后第二个的候选过期；重算后合并，主干依次多出 2 个单父版本，第二个的父是第一个，第一个带来的数据没有被覆盖                                                        | ✅   |
| 6   | 主干上有 1000 个压缩合并版本，设备停在第 990 个                          | 拉取；看下载函数的执行计划                  | 按主干序号取到剩下的 10 个，父先于子；执行计划没有递归展开祖先，成本与主干之外的历史无关                                                                                   | ✅   |
| 7   | 工作台先用双父合并了一次，再改为压缩合并又合并一次                       | 空设备拉主干；读两次合并的 PR 与审计        | 两种形状都下载、导入成功，旧的双父提交原样不变；两个 PR 都能追溯到各自的来源头与作者                                                                                       | ✅   |
| 8   | 默认配置（未设压缩）                                                     | 跑 US-321、US-322 的单测与真栈用例          | 不改断言通过，合并仍写双父提交                                                                                                                                             | ✅   |
| 9   | Angular / React / Vue                                                    | 经三端 `useTeamCommitSync` 拉取一次压缩合并 | 落地结果（回到主干、分支已合并、未推送修改）同名同断言                                                                                                                     | ✅   |
| 10  | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                       | 两个入口各跑一遍 AC#1～#7                   | 结论一致                                                                                                                                                                   | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`；内存里的服务端用例在 `src/__tests__/squash-merge.spec.ts`，PostgreSQL 存储的语句在 `pg-squash-store.spec.ts`，客户端下载与落地在 `commit-sync-landing.spec.ts`，真栈用例在 `src/__tests__/stack/squash.stack.spec.ts`，两个入口经 `describe.each` 跑同一组。Admin 一侧由 ADMIN-US-290 AC#6 验收）：

- **AC#1**：`squash-merge.spec.ts`：压缩合并的回执带 `squash`（主干上的版本、PR、候选引用、来源引用 `tasks/t`、来源头 `t-3`）；主干上的版本 `kind: 'normal'`、父只有合并前的主干头、作者是合并人、单元是候选结果相对主干头的两条新增（改过金额的 A 与 B），从新主干头沿全部父回溯只经过它与根；`trunk_commits` 里它带候选引用、三个分支提交记作压进序号 1（`squashed`）；合并审计记下候选、来源头、`mergeMethod: 'squash'`、来源作者与 PR 作者；候选相对主干没有改动时拒绝、什么都不写（当时是 `state`（`nothing_to_squash`），US-339 起与双父合并同样是 `empty`（`empty_result`））；`recordMerge` 失败整笔回滚。合并形状经改规则的命令修改：要 manage、规则版本加一、写审计、读工作台带着它，进行中的候选随之过期；`mergeMethod` 只收 `merge` / `squash`，应用的 `defaultPolicy` 可以带它（不合规时建处理函数就拒绝）。真栈 AC#1 两个入口：库里合并提交是 `normal`、作者是合并人、父是根，变更是 `insert:A:2,insert:B:5`，主干引用指向它，沿父回溯只有它与根，`trunk_commits` 的行与审计的候选、来源头、`mergeMethod` 逐项相符。
- **AC#2**：真栈 AC#2 两个入口：另一台空设备的 `download` 首页只有根与主干上的版本（分支上的 3 个提交不下发），`squashes` 等于合并回执里的 `squash`；经 `TeamCommitSync` 拉主干导入 2 个提交、本机主干头等于服务端，本机价目表的 `id`、`sku`、`amount`、`currency` 与 `rx_team.records` 逐字段一致。
- **AC#3**：`commit-sync-landing.spec.ts`：带 `landing` 的拉取把主干导入非激活的主干分支（`importCommitsToBranch`，带它的头修订号），作者停在来源分支、没有未推送修改时切回主干，`landing` 写明 `branchId: 'main'` 与被合并的分支（`unpushed: false`、`returned: true`）；分支上有未提交条目、或分支头不是 `remoteHead` 时不切换，写明 `unpushed: true`；当前分支就是主干分支时直接导入、不切换；来源引用对不上本机分支时只快进主干分支；本机拒绝导入时不切换、不交落地结果；多页拉取在结束时落地一次，下载期间保存的修改留在来源分支、判为未推送修改，第二页被拒或下载抛错时先落地第一页再交回失败、重试不再切换，落地又抛错时原来的失败不变；没给本机分支操作就要落地时在下载之前报错；不带 `landing` 的拉取与之前相同。真栈 AC#3 两个入口用真实设备：作者干净的设备拉取之后当前分支是 `main`、本机主干头是合并版本、价目表是合并后的数据；作者另一台改了一处不提交的设备留在 `task-x`、工作树不干净、那处修改仍在，本机主干分支同样快进到合并版本。
- **AC#4**：`squash-merge.spec.ts`：向来源引用再上传与以它为来源建 PR 都以 `state`（`source_merged`，带 `ref` 与合并它的 `pullId`）拒绝，存储状态前后逐项相同；同一操作 ID 重发合并之前的那次上传照样原样返回原回执（重放先于终态的检查）；从压缩合并过的提交另开引用照样能上传，生成候选时以 `ancestry`（`already_merged`）拒绝。真栈 AC#4 两个入口：那台设备提交之后推送与建 PR 都回同样的错误，库里 `main` 与 `tasks/x` 的头、`tasks/x` 的 `squashed_by` 前后不变。
- **AC#5**：`squash-merge.spec.ts`：第一个合并后第二个 PR 的阻塞是 `stale`、合并回 `stale`；重新生成候选、批准之后合并，两个版本都是 `normal`，第二个的父是第一个，沿父回溯只有两个版本与根，主干内容含两个 PR 的全部记录。真栈 AC#5 两个入口结论相同，空设备拉主干导入 3 个提交、看到两个 PR 的数据。
- **AC#6**：真栈 AC#6 两个入口：第 1 个版本经合并命令写下，第 2～1000 个按合并命令写下的形状直接写进库（提交、变更、PR、候选、主干序号与候选引用）。设备在第 990 个时从空库拉主干导入 991 个提交；再写下最后 10 个之后，`download` 从第 990 个之后取到恰好那 10 个（`more: false`、`remaining: 10`，每个的父是前一个，`squashes` 列出这 10 个），设备再拉取导入 10 个、本机有 1000 项价格。以可读成员身份调 `rx_team_commit_page()`、经 `auto_explain` 读出函数里每条语句的执行计划：读到 `trunk_commits` 上的区间，没有 `Recursive Union` / `WorkTable Scan`——主干的下载不展开任何祖先，成本只与要下发的主干提交有关。
- **AC#7**：`squash-merge.spec.ts`：先双父合并（回执不带 `squash`、提交是 `merge` 且父是根与来源头），改为压缩合并后再合并，旧的双父提交逐字段不变，新版本的父是它；侧枝记下序号 1、压进去的分支提交记作序号 2 且 `squashed`；读两个 PR 都带各自的候选（来源头、来源作者）与 PR 作者，两条合并审计的来源头与 PR 作者都在，只有后一条带 `mergeMethod: 'squash'`。真栈 AC#7 两个入口：空设备的首页是根、双父合并带进来的侧枝、双父合并提交与压缩合并版本，`squashes` 只列后者；拉主干导入 4 个提交、数据齐全；库里旧的合并提交前后逐字段相同；两个 PR 与审计都能追溯到来源头与作者。
- **AC#8**：默认配置下合并仍写双父提交、回执只有原来的五项、审计不带 `mergeMethod`、`trunk_commits` 的合并行不带候选引用、来源引用照常收上传（`squash-merge.spec.ts` AC#8）；US-321、US-322 的单测（`pull-engine.spec.ts`、`pull-handler.spec.ts`、`commit-engine.spec.ts`、`commit-sync.spec.ts`、`commits.spec.ts`、`pg-pull-store.spec.ts` 等）与 US-334 的存储调用序列契约 `extension-placement.contract.spec.ts` 不改断言全部通过（终态的检查不在默认配置下多读存储：上传读的是锁引用时本来就读的那一行，建 PR 只在压缩合并的工作台上读引用状态）；`test-stack` 的 `commits.stack.spec.ts`、`pulls.stack.spec.ts`（主干下载改走 `rx_team.trunk_page()`，页与顺序与之前相同）及其余真栈用例不改断言通过（整组跑时 `pulls.stack.spec.ts` 的一条在机器满载时超过 180 秒的时限，单独重跑通过）；`test-runtimes` 在 Node 与 Supabase Edge Runtime 上通过。
- **AC#9**：三端 `use-team-commit-sync-landing.spec.ts` 同名同断言：真的 `TeamCommitSync` 配桩传输与桩工作树拉一次压缩合并，`landing` 在挂载时为 `null`，拉取之后是 `{ branchId: 'main', merged: [{ …, unpushed: false, returned: true }] }` 且与 `lastPull.landing` 相同；有未推送修改时是 `{ branchId: 'task-x', merged: [{ …, unpushed: true, returned: false }] }`；不带 `landing` 的拉取为 `null`。三端都按主入口的 `teamCommitLandingOf()` 从 `lastPull` 推出。
- **AC#10**：`squash.stack.spec.ts` 的 AC#1～#7 在 Node（`node:26-slim`）与 Edge Function（`supabase/edge-runtime` v1.74）两个入口上结论一致；`test-stack` 的 fresh（目录比较）、app-owned（各文件装两遍）与 full 三组全部通过（见 AC#8 的重跑说明）。

保留：

- 工作台从压缩合并改回双父合并之后，建 PR 不再查来源是否已被压缩合并（上传照样拒绝，生成候选以 `already_merged` 拒绝）；重开一个早先关闭、来源随后被另一个 PR 压缩合并的 PR 不在锁里拒绝，同样在生成候选时拒绝。两者都是为了默认配置下命令对存储的读取序列不变（US-334 的契约）。
- 自动归档已合并的分支、分支登记与合并后的通知不在范围内（Admin 经 US-334 的扩展做）。

## 技术笔记

- **实现前先定两件事。**
  1. 单父合并版本的种类：沿用 `normal` 加候选引用（工作树导入不用改，Admin 现行做法），还是在提交交换格式里加一个单父的合并种类（要改 `KIND_RULES` 与 working-tree 的导入）。前者改动小，后者让「这是合并」成为提交本身的事实。
  2. 压缩之后的合并基：来源分支终态之后，新分支一定从主干开，共同起点就是主干上的提交，现有「沿第一父往回碰到的第一个主干提交」的推导不用改；要核对的只是终态的拒绝在上传与建 PR 两处都在锁里判。
- **要改的文件**：`src/pull-protocol.ts`（合并形状的配置与 `TeamMergeReceipt`）、`src/server/pull-engine.ts`（`writeMergeCommit()` 按形状写；终态拒绝）、`src/server/commit-engine.ts`（上传到已合并来源的拒绝）、`src/server/pull-candidate.ts`、`src/server/pg-pull-store.ts`、`sql/07-pulls.sql`（单父合并登记进 `trunk_commits`，PR 记来源头）、`sql/06-commits.sql`（`rx_team_commit_page()` 按主干序号分页）、`src/commit-sync.ts`（落地）、`src/commits.ts`、`rx-plugin-team-{angular,react,vue}/src/use-team-commit-sync.ts`、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）。
- 新增导出登记进 `requirements/api-baseline/`（只新增）。
- **实现时定下的**：
  1. 单父合并版本沿用 `kind: 'normal'`（工作树导入与交换格式不改）。候选引用记在 `rx_team.trunk_commits.candidate_id` 上，合并回执的 `squash` 与主干下载页的 `squashes` 带着它连同 PR、来源引用与合并时的来源头（候选的 `source`）；PR 经它当前的候选（合并之后不变）记下合并时的来源头，`TeamPull` 不加字段。
  2. 合并形状放在合并规则里（`TeamMergePolicy.mergeMethod`，不带即 `merge`）：改它天然要 manage、规则版本加一并写审计，候选绑定规则版本，合并时的形状就是生成候选时的那一种；旧请求不带它时解析结果与指纹不变。
  3. 终态：合并在持着来源引用的锁时把 `rx_team.refs.squashed_by` 写成 PR；上传在锁住引用之后读到它即拒绝（与合并同一把锁），建 PR 在压缩合并的工作台上读引用状态（持着团队行，与合并同一把锁）。
  4. 主干下载：`rx_team_commit_page()` 在 `p_ref` 是工作台的主干时转给 `rx_team.trunk_page()`（`07`）。侧枝记下把它带进主干的合并的序号（`merge_seq`），压缩合并压进去的分支提交另标 `squashed`（不下发，候选从它们往回走照样认出已合并）；早先装的库重跑 `07` 时从各个双父合并的第二父往回补记 `merge_seq`。两条下载路径共用 `rx_team.commit_records()` 组装交换记录。
  5. 客户端落地：`TeamCommitSync.pull` 带 `landing`（本机主干分支与本机分支 → 远端引用、远端头）；本机分支操作（`importCommitsToBranch`、`branchSummary`、`switchBranch`）由 `team.commitSync()` 在装了历史插件时给出。「未推送修改」= 分支上有未提交条目，或分支头不是应用记下的远端头。
- **后续（多页拉取失败时也落地已导入的各页，返回类型不变）**：原来各页的压缩合并收在内存里、全部页导完才落地，后面某页被拒或抛错时已导入各页的合并就丢了，下次从它们之后下载，本机停在已经合并的分支上（ADMIN-US-290 记过的遗留）。现在各页的压缩合并照旧先收着，在每个出口统一落地一次：全部页导完时、某页被拒交回之前、下载或导入抛错重新抛出之前；切换分支因此只发生在拉取结束时，下载期间保存的修改仍在来源分支上。落地自己又抛错时，成功出口照抛，失败出口交回的仍是原来的失败，落地的错误打到控制台。没有成功的拉取仍不交 `landing`（AC#3 不变）：没有未推送修改的当前分支已经切回主干，要拿到前面各页已合并分支的清单（包括还有未推送修改、没有切换的），从原来的 `afterCommitId` 再拉一次，已导入的提交不重复写入，切回过的分支 `returned` 为 `false`。所以带 `landing` 时 `afterCommitId` 用应用自己保存的「上一次成功落地的拉取的 `head`」，不用本机主干头，也不用失败结果的 `head`。用例：`commit-sync-landing.spec.ts`「多页拉取结束时落地一次」。
- **后续（ADMIN-US-290 阶段 C 构建计划 P3，纯增量）**：合并提交的说明可由扩展钩子 `mergeMessage(pull)` 决定，压缩合并与双父合并都经它；不装钩子时仍是 `合并数据 PR：<标题>`。Admin 返回 `Merge <标题>`，全栈用例从服务端读这条说明。钩子的约束与用例记在 [US-334](US-334-team-server-extension-seam.md) 的同名后续里。
- **后续（ADMIN-US-290 阶段 C 的平台后续 P5，只改合并单元的先后）**：合并提交的单元按任务分支上第一次写下的先后排（候选计算记下改到的记录第一次写下的先后），原来按记录键排；摘要指纹照旧按记录键规范化，与先后无关。设备逐个单元落库与撤回合并提交时，被引用的记录先写、倒着撤，不撞外键（Admin 的团队库交换用例里恢复到起点原先撞上外键）。用例 `src/__tests__/merge-unit-order.spec.ts`（同一个提交里先写的在前、跨提交按提交的先后、同一条记录只出一个单元且排在第一次写下的位置）。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E4，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法) 第 1 项，已确认；只改装了扩展时的次序）**：上传到已被压缩合并收走的来源引用时，扩展的 `beforeUpload` 先于 `source_merged` 运行，扩展的拒绝（如不是分支所有者）先报，放行了照样以 `source_merged` 拒绝；不装扩展时与之前相同，终态的判定仍在引用锁里。记在 [US-334](US-334-team-server-extension-seam.md) 的同名后续里。用例：`extension-placement.contract.spec.ts` C 部分；`commit-engine.spec.ts` 与本故事的用例不改断言通过。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-321 提交图远端交换](US-321-supabase-commit-exchange.md)（「已知边界」：合并图的分页）、[US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)
- Admin [D-25](../../../rx-admin-template/requirements/decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 第 5 项、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-275](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-275-squash-merge-single-parent-main.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)
