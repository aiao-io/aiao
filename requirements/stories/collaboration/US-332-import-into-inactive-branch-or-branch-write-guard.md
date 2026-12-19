---
id: US-332
title: 拉取不再切到主干镜像：远端提交导入到非激活分支，拉取全程不切换
status: Done
priority: High
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-18
tags: [collaboration, working-tree, branch, import, admin]
---

# 用户故事：拉取不再切到主干镜像

## 作为/我想要/以便

**作为** 让用户常驻工作分支、从云端拉取主干版本的应用开发者（Admin 团队空间）
**我想要** 把远端提交导入一条不是当前激活的分支，拉取全程不切换激活分支
**以便** 拉取不必「切到主干镜像 → 导入 → 切回」，省掉每次两次切换，也不再需要在产品里检测并修复落到主干镜像的写入

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 1「导入提交到非激活分支或分支级写保护」（对应验证 V2、V4）中不阻塞 Admin 的那一半。阻塞的那一半（切换进行中的写入不丢）由 [US-323](US-323-switch-branch-writes-never-lost.md) 在本轮修复；本故事产品负责人未排进本轮。

2026-12-18 owner 排进 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 3 步，同日定下做法：导入写进非激活分支，不做分支级写保护。它也是 epic-017 平台化之后团队数据客户端的拉取路径。

## Admin 踩到的症状

- **每次拉取多两次切换（V2）。** 导入只推进激活分支，拉取必须先切到主干镜像、导入、再切回；1 万条记录、落后 100 个版本时，两次切换合计 514～768 毫秒，占一次不带入修改的拉取（1,306～1,727 毫秒）的四成左右。
- **主干镜像上的写入要产品自己兜（V4）。** 拉取窗口里落到主干镜像的写入（经界面之外的在途保存、故意直写），由 Admin 的写脏检测读出条目、在主干镜像上放弃、切回分支重放；V4 的 200 轮里发现并修复 266 条。这套检测靠 ADMIN-US-230、ADMIN-US-236、ADMIN-US-250 三条产品故事维持。

## 平台交付前 Admin 的做法

拉取照旧切换两次；跨标签页锁加遮罩挡住经界面的写入，写脏检测与修复兜住其余落到主干镜像的写入。US-323 交付后切换进行中的写入不再丢失，这套做法即可交付，本故事只省掉切换的耗时与检测的复杂度。

## 现状

- **导入只在主检出位、只推进激活分支。** [`importWorkingTreeCommits()`](../../../packages/rx-plugin-working-tree/src/working-tree/import-command.ts) 挂在可写检出位上返回 `not_main_checkout`，工作树有未提交条目时返回 `dirty_working_tree`。

## 范围边界

### In Scope

- 导入写进非激活分支：推进它的头与变更日志、不动业务表，拉取全程不切换激活分支；之后切到该分支时由物化带上导入的内容。
- 三端绑定对称（Angular / React / Vue）。

### Out of Scope

- 切换进行中的写入落点：[US-323](US-323-switch-branch-writes-never-lost.md)。
- 可写检出位内导入：[US-328](US-328-import-commits-in-writable-checkout.md)。
- 分支级写保护（不采用，见技术笔记）。

## 验收标准

| #   | 前置条件                           | 操作                                             | 预期结果                                                                                                                                 | 状态 |
| --- | ---------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 激活的是工作分支，上面有未提交改动 | 把远端提交导入主干镜像的过程中，经普通写入口保存 | 保存留在工作分支、不落到主干镜像；导入全程激活分支不变                                                                                   | ✅   |
| 2   | 同 AC#1                            | 导入之后切到主干镜像读头与工作树，再撤销、切回   | 主干镜像的头快进到导入的提交、工作树为空，业务表在切过去时由物化带上；撤销与切分支的语义与 [US-319](US-319-remote-commit-import.md) 一致 | ✅   |
| 3   | Angular / React / Vue              | 经三端绑定把提交导入非激活分支                   | 三端 API 对称，入参与返回值用插件包同一份类型                                                                                            | ✅   |
| 4   | 1 万条记录、落后 100 个版本        | 导入非激活分支，与「切换 → 导入 → 切回」对比     | 省掉两次切换的耗时；拉取窗口里没有写入落到主干镜像                                                                                       | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现：[`importCommitsToBranch(branchId, commits, { expectedHeadRevision })`](../../../packages/rx-plugin-working-tree/src/working-tree/import-to-branch-command.ts)。判定与 `importCommits()` 同一套（批次形状、内容指纹、快进、实体、前像），目标分支被检出（激活或被可写检出位持有）时返回 `branch_checked_out`；前像按「业务表叠上切到目标分支的切换增量」换算（[`import-precondition.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/import-precondition.ts) 的叠加层）。写入只推进目标分支的头、提交节点、分叉点与工作树基线，第一父链上新到的单元写成目标分支名下的变更日志行（整次导入共用一个 `transactionId`），业务表不动；这些变更行由捕获认领（`writeUncapturedChangeRows()`），表集标记是一个没有任何实例挂着的后缀，派出的实体事件活查询不收。`branchSummary()` 的每条分支带 `headRevision`，作为导入的捕获位。三端 `useWorkingTree()` 加 `importCommitsToBranch` 与 `importCommitsToBranchState`。
- 撤销栈落点（技术笔记要求写明）：整次导入记在**目标分支**的撤销栈上，是一步；切到目标分支之后撤销，与 US-319 一样把业务表退回导入之前，退回的改动落成工作树条目（相对新 HEAD）。
- AC#1～AC#2：一致性套件 [`import-to-branch.suite.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/testing/import-to-branch.suite.ts) 在 wa-sqlite、sqlite-wasm、sqlite（Node）、sqliteai、electron 与 PGlite 上通过。AC#1：停在工作分支、有一条未提交改动时把远端两个版本导入主干镜像，导入进行中经普通写入口保存一条；之后激活分支仍是工作分支，工作分支的未提交改动是 2 条、业务表是工作分支的数据，订阅中的活查询从没出现过导入的两条记录；主干镜像的头是导入的最后一个提交、`headRevision` 加一、工作树为空。AC#2：切到主干镜像，头是导入的提交、工作树为空、业务表由切换带上远端两个版本；撤销一次，业务表回到导入之前、工作树出现 2 条、头不变；切回工作分支，数据与未提交改动原样。另有一条被拒零写入：目标是激活分支（`branch_checked_out`）、凭据过期（`conflict`）、缺父（`missing_parent`），主干镜像的头与数据都不变。
- AC#3：三端 `use-working-tree.spec` 同名同断言的「导入到非激活分支（US-332）」一组（三个实参原样交给核心、结果进 `importCommitsToBranchState`、不重读当前分支的 status、`branch_checked_out` 落在 `success`）与清单守卫（22 格状态）；入参与返回值用插件包的 `CommitBranchImportOptions` 与 `CommitImportResult`。命令层接线见 [`branch-commands.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/branch-commands.spec.ts)。
- AC#4：[`import-to-branch.bench.ts`](../../../benchmarks/node/working-tree/import-to-branch.bench.ts)（`pnpm nx run benchmarks:bench-import-to-branch`，PGlite memory，单进程顺序跑）：远端主干 1 万条记录（100 个提交）之上再提交 100 个版本（各改 10 条），两个本机库各导入那 1 万条的历史、停在工作分支上并留 100 条未提交改动。旧做法切到主干 2446 ms、导入 11295 ms、切回 2261 ms，合计 16003 ms；导入到非激活分支一步 3053 ms，省下 12950 ms。新做法的导入进行中在工作分支上保存一条，拉取之后主干镜像的工作树条目为 0，工作分支的未提交改动是 100 加那一条，激活分支没变。数字是本机一次运行，只在同一次运行里比。
- 文档：[工作树插件文档](../../../website/docs/plugins/rx-plugin-working-tree/README.md)「导入到非激活分支」一节。
- 从非激活分支的提交建分支（落地后从新头建工作分支要用，本故事补）：[`createBranchFromCommit(branchId, commitId, { sourceBranchId })`](../../../packages/rx-plugin-working-tree/src/working-tree/branch-from-commit.ts) 与 `checkBranchFromCommit(commitId, { sourceBranchId })` 按源分支判可达（损坏守卫、读头、浅边界都换到源分支上），缺省仍是当前激活分支；源分支不存在时抛错。导入时每个提交都记下了分叉点，切到新分支读到的是导入之后的数据。一致性套件「落地之后从导入的头建工作分支、不切换（sourceBranchId）」：不给源分支时 `unreachable_target`，给了之后建成、激活分支与业务表不动，切过去头是导入的提交、工作树为空、数据是远端两个版本（wa-sqlite、sqlite-wasm、sqlite（Node）、sqliteai、electron 与 PGlite 上通过）。判定与门面接线见 [`branch-from-commit.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/branch-from-commit.spec.ts)、[`facade-branch-from-commit.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/facade-branch-from-commit.spec.ts)、[`working-tree-commands.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/working-tree-commands.spec.ts)；三端 `use-working-tree.spec` 同名同断言的「从非激活分支的提交建分支（US-332）」一组（源分支原样交给核心、结果进各自的状态），入参类型是插件包的 `WorkingTreeBranchFromCommitOptions`。
- Admin 已改用（roadmap 批次 23 主线第 3 步）：协作包的主干落地（[`team-tasks.ts`](../../../rx-admin-template/packages/collaboration/src/client/team-tasks.ts) 的 `landMain()` / `importMain()`，拉取与合并之后的落地共用）逐页 `importCommitsToBranch('main', …)`，头修订号先读分支汇总、之后换成每页交回的那一个；拉取摘要按落地的各页算，不再切到镜像 `exportCommits()`；停在「主干」位置时用 `sourceBranchId` 从镜像的新头另建分支、切过去（唯一的一次切换）；主干镜像的写脏检测改读分支汇总的未提交条数，有条目时才记下拉取前的位置、停到镜像上交给 mirror-dirty 遮罩（[ADMIN-US-236](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-236-local-copy-self-check-repair.md)）；`TeamWorkingTree` 加 `importCommitsToBranch` / `branchSummary` / `createBranchFromCommit` 的选项，测试替身 `team.testing.ts` 同步。单测 `team-tasks.spec.ts` 的「拉取期间的保存留在工作分支上（US-332）……」（真实 PGlite 团队库：第二页下载期间保存一条，落在工作分支上，两页都落地、镜像没有条目）与「拉取全程不切换（US-332）……」（内存团队库：停在分支上一次都不切；停在「主干」位置只切一次到新分支）。Admin 浏览器层受影响的用例（多标签页的拉取落地与写入前置条件、误写检测、合并之后的落地）已按新行为改写，由 PR #12 的 CI 验证。

## 技术笔记

- 做法（owner 2026-12-18 定）：导入到非激活分支。省掉每次拉取的两次切换，拉取窗口里也没有写入能落到主干镜像；代价是要在不动业务表的前提下推进非激活分支的头与变更日志，切过去时由物化带上。不采用分支级写保护：改动面小，但拉取仍要切换两次。
- 导入在撤销栈上是一步（US-319）；导入到非激活分支时这一步记在哪条分支的撤销栈上，实现时定，证据写进 AC#2。

## 实现文件

- `packages/rx-plugin-working-tree/src/working-tree/import-command.ts` —— 导入
- `packages/rx-plugin-working-tree/src/working-tree/import-to-branch-command.ts` —— 导入到非激活分支
- `packages/rx-plugin-working-tree/src/working-tree/branch-from-commit.ts` —— 从非激活分支的提交建分支（`sourceBranchId`）
- `packages/rx-plugin-working-tree-{angular,react,vue}/` —— 三端绑定

## References

- [ADMIN-US-226 阶段 0 技术验证与平台缺口立项](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 1、V2、V4
- [US-323 切换分支进行中发起的写入不静默丢失](US-323-switch-branch-writes-never-lost.md)、[US-319 导入远端提交](US-319-remote-commit-import.md)
