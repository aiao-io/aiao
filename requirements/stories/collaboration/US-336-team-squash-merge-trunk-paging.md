---
id: US-336
title: 团队工作台可选压缩合并：主干只写单父版本，下载按主干序号分页，客户端落地单父的合并
status: Backlog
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
| 1   | 工作台设为压缩合并；任务分支在起点之后有 3 个提交，PR 已批准、候选无冲突 | 合并                                        | 主干多 1 个提交：只有一个父（合并前的主干头）、作者是合并人、单元是候选结果相对主干头的增量、带候选引用；从新主干头沿父回溯不经过那 3 个分支提交；合并审计记下来源头与候选 | ⬜   |
| 2   | 同 AC#1，另一台空设备                                                    | 经 `TeamCommitSync` 拉主干                  | 只下发主干上的提交，分支提交不下发；导入成功，本机主干头与服务端相同，数据与候选结果逐字段一致                                                                             | ⬜   |
| 3   | 同 AC#1，作者设备停在来源分支上，没有未推送修改；另一份设备有未推送修改  | 两台设备各拉取一次                          | 前者认出这次合并，回到主干并快进，本机分支标为已合并；后者的未推送修改保留，落地结果写明还有未推送修改                                                                     | ⬜   |
| 4   | 同 AC#1，合并已完成                                                      | 向来源引用再上传；以它为来源建 PR           | 都被拒，错误写明来源已由哪个 PR 合并；主干与引用不变                                                                                                                       | ⬜   |
| 5   | 两个 PR 都已批准，第二个的候选基于第一个合并之前的主干                   | 先合并第一个，再刷新第二个的候选并合并      | 第一个合并后第二个的候选过期；重算后合并，主干依次多出 2 个单父版本，第二个的父是第一个，第一个带来的数据没有被覆盖                                                        | ⬜   |
| 6   | 主干上有 1000 个压缩合并版本，设备停在第 990 个                          | 拉取；看下载函数的执行计划                  | 按主干序号取到剩下的 10 个，父先于子；执行计划没有递归展开祖先，成本与主干之外的历史无关                                                                                   | ⬜   |
| 7   | 工作台先用双父合并了一次，再改为压缩合并又合并一次                       | 空设备拉主干；读两次合并的 PR 与审计        | 两种形状都下载、导入成功，旧的双父提交原样不变；两个 PR 都能追溯到各自的来源头与作者                                                                                       | ⬜   |
| 8   | 默认配置（未设压缩）                                                     | 跑 US-321、US-322 的单测与真栈用例          | 不改断言通过，合并仍写双父提交                                                                                                                                             | ⬜   |
| 9   | Angular / React / Vue                                                    | 经三端 `useTeamCommitSync` 拉取一次压缩合并 | 落地结果（回到主干、分支已合并、未推送修改）同名同断言                                                                                                                     | ⬜   |
| 10  | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                       | 两个入口各跑一遍 AC#1～#7                   | 结论一致                                                                                                                                                                   | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`。Admin 一侧由 ADMIN-US-290 AC#6 验收。

## 技术笔记

- **实现前先定两件事。**
  1. 单父合并版本的种类：沿用 `normal` 加候选引用（工作树导入不用改，Admin 现行做法），还是在提交交换格式里加一个单父的合并种类（要改 `KIND_RULES` 与 working-tree 的导入）。前者改动小，后者让「这是合并」成为提交本身的事实。
  2. 压缩之后的合并基：来源分支终态之后，新分支一定从主干开，共同起点就是主干上的提交，现有「沿第一父往回碰到的第一个主干提交」的推导不用改；要核对的只是终态的拒绝在上传与建 PR 两处都在锁里判。
- **要改的文件**：`src/pull-protocol.ts`（合并形状的配置与 `TeamMergeReceipt`）、`src/server/pull-engine.ts`（`writeMergeCommit()` 按形状写；终态拒绝）、`src/server/commit-engine.ts`（上传到已合并来源的拒绝）、`src/server/pull-candidate.ts`、`src/server/pg-pull-store.ts`、`sql/07-pulls.sql`（单父合并登记进 `trunk_commits`，PR 记来源头）、`sql/06-commits.sql`（`rx_team_commit_page()` 按主干序号分页）、`src/commit-sync.ts`（落地）、`src/commits.ts`、`rx-plugin-team-{angular,react,vue}/src/use-team-commit-sync.ts`、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）。
- 新增导出登记进 `requirements/api-baseline/`（只新增）。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-321 提交图远端交换](US-321-supabase-commit-exchange.md)（「已知边界」：合并图的分页）、[US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)
- Admin [D-25](../../../rx-admin-template/requirements/decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 第 5 项、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-275](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-275-squash-merge-single-parent-main.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C12](../../../rx-admin-template/requirements/collaboration-contract.md#c12统一工作台主干写入与压缩合并)
