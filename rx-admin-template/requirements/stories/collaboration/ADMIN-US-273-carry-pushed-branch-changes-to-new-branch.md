---
id: ADMIN-US-273
title: 新建分支时带走已推送分支上的未推送修改
status: Done
priority: Medium
epic: ADMIN-EPIC-008
created: 2026-11-30
updated: 2026-12-04
tags: [admin, branch, replay, collaboration]
dependsOn: [ADMIN-US-226, ADMIN-US-229, ADMIN-US-230, ADMIN-US-249]
capabilities: [rx:US-306, rx:US-314]
---

# 用户故事：新建分支时带走已推送分支上的未推送修改

## 作为/我想要/以便

**作为** 在一条已推送的分支上又改了几项、还没推送的编辑者
**我想要** 新建分支时把这几项修改一起带到新分支上，原分支回到已推送的样子
**以便** 发现这些修改其实属于另一件事时，不用先推送到错的分支、也不用手工重做一遍

## 背景

- 交付阶段：阶段 2，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)。不承接旧验收。
- 现状：[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md) 的「新建分支…」在当前分支仅在此设备时可以二选一；当前分支已登记时「把这些修改带到新分支」停用并写明原因，只能留在原分支（249 AC#23）。仅在此设备的分支带走时不搬数据，只改记录；已登记的分支在云端有版本，修改要从它上面搬到以本机主干头为起点的新分支，原分支再放弃这些修改，这需要三方判定与按变更重放。
- 规则依据：[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)中 C09 的「分支与所有者」（起点只能是主干）、C07 显式边界（本机落地在跨标签页的锁下进行）；[D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-16、D-20（客户端复用协作包与服务端共用的 `mergeRecords`，以 ADMIN-US-226 的 V5 通过为前提）。
- V5 是前提：ADMIN-US-226 的 V5（本机重放与服务端合并预览逐字一致）不通过时，本故事标 Blocked，249 里这个选项保持停用。

## 范围边界

### In Scope

- 已登记分支上的未推送修改带到新分支：先判定能否整组带走，能则在本机主干头建新分支重放，再放弃原分支上的这些修改
- 不能带走时零变化并写明原因：依赖本分支已推送的内容；与本机主干同字段不一致；有尚未确认的上传
- 带走中途中断后的续做：不出现两边都没有的情形
- 249 对话框里这个选项从停用改为可用，249 AC#23 由本故事接替

### Out of Scope

- 仅在此设备的分支带到新分支、留在原分支、新建对话框本身（ADMIN-US-249）
- 只带走其中一部分修改：不提供，一组修改要么全部带走、要么都不带
- 与主干同字段不一致时逐项裁决：不在新建分支里做；留在原分支后用「更新分支」处理（[ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md)）
- 跨标签页的锁与遮罩（[ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)，占用表的「切换、新建与取回分支」一行）

### 前置的平台能力

- 已有并直接使用：working-tree 的 `diff()`、`discard()`、`status()`（[US-306](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)）与 `createBranchFromCommit()`（[US-314](../../../../requirements/stories/collaboration/US-314-writable-worktrees.md) 阶段 A）；history 插件的 `versionManager.switchBranch()`、`removeBranch()`。
- 不依赖平台新能力。按变更写入的入口由 ADMIN-US-229 的超限分批与 ADMIN-US-230 的自动带入共用，谁先交付谁实现，本故事复用。

## 验收标准

| #   | 前置条件                                                                         | 操作                                                                        | 预期结果                                                                                                                                                             | 状态 |
| --- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 当前分支乙已推送，另有 2 项未推送修改，与本机主干没有同字段的不一致              | 点芯片下拉里的「新建分支…」，命名「调价」，选「把这些修改带到新分支」并确认 | 位置变为「调价」，2 项修改都在「调价」上，字段取值与带走之前逐一相同，「调价」标「仅在此设备」；切到乙，乙回到已推送的版本，未推送 0。没有向云端发出命令，云端乙不变 | ✅   |
| 2   | 当前分支戊已推送，未推送的 1 项改的是戊已推送版本里才新增的那条记录              | 同 AC#1                                                                     | 不创建分支、零变化；对话框保留，用记录显示名写明这项修改依赖本分支已推送的内容，可改选「留在原分支」                                                                 | ✅   |
| 3   | 当前分支乙已推送，另有 2 项未推送修改，其中 1 项改的是乙已推送版本里才新增的记录 | 同 AC#1                                                                     | 整组都不带：不创建分支、零变化；对话框保留，写明依赖已推送内容的那一项；另一项也留在乙上；可改选「留在原分支」                                                       | ✅   |
| 4   | 当前分支乙已推送，另有 2 项未推送修改，其中 1 项与本机主干在同一字段上取值不同   | 同 AC#1                                                                     | 不创建分支、零变化；对话框保留，用记录显示名与字段标签写明哪一项与主干不一致，并写明可以留在原分支后用「更新分支」处理；可改选「留在原分支」                         | ✅   |
| 5   | 当前分支乙已推送，有一个已存成、尚未确认上传结果的版本，另有 1 项未推送修改      | 点「新建分支…」                                                             | 「把这些修改带到新分支」停用、可聚焦并读出原因：先重试或确认上次推送                                                                                                 | ✅   |
| 6   | 同 AC#1；用例在新分支已写入、原分支尚未放弃时关闭页面（注入）                    | 重新打开同一空间                                                            | 2 项修改在「调价」上；乙上的这 2 项已被放弃、回到已推送的版本；两条分支都在下拉里；没有一项修改丢失或重复                                                            | ✅   |
| 7   | 三端                                                                             | 以 Angular、React、Vue 三个应用为目标运行同一份用例                         | 结果一致；对话框的停用原因、不能带走时的说明的位置、文案与 testid 相同                                                                                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：三端全栈用例 `e2e/shell/carry-branch.spec.ts` 在真栈上运行通过（`pnpm nx run rx-admin-template-fullstack-e2e:e2e -- carry-branch --workers=2`，18 条，react/angular/vue，中文与英文各一遍），AC#1～AC#7 通过；内核单测在 `src/client/carry.spec.ts`。停在 In Review：硬依赖 ADMIN-US-229、230、249 尚未 Done。交付时按 AC 编号补测试文件与复验命令。验证层级：全部 AC 都是三端浏览器用例，跑在 ADMIN-US-225 的全栈基座上；AC#6 的中断用内核的测试注入点；三方判定与重放另有内核单测（`team-tasks.spec.ts`），与 ADMIN-US-226 V5 的对照套件共用夹具。

## 技术笔记

未带前缀的路径相对协作包源码 `rx-admin-template/packages/collaboration/src/`。

- 全程在 ADMIN-US-250 的独占段内，属占用表「切换、新建与取回分支」一行。
- 判定：`diff()` 读出工作树条目，用 `records.ts` 的 `mergeRecords()` 在这些记录上做三方判定（分支头的取值、工作树的取值、本机主干头的取值）。改动的记录在本机主干头上不存在、只存在于本分支已推送的版本里，记为依赖已推送内容（AC#2、AC#3）；同一字段在本机主干头上的取值与分支头不同、工作树也改了它，记为同字段不一致（AC#4）。任一项不能带走，整组都不带，零变化。
- 带走：在本机主干头建新分支（位置模型的三步，见 ADMIN-US-249）、切过去，用按变更写入的入口写入这些修改；全部成功后切回原分支 `discard()`，再切到新分支。新条目未登记、用户起名；原分支未推送回到 0，状态仍是已推送。
- 先复制后放弃：中断时宁可两边都有，不能两边都没有。开始写入前在原分支的本机记录里记一个进行中标记（带新分支的平台分支 ID），放弃完成后清除；下次进入时发现标记：新分支上的条目数与标记记下的一致就补做放弃，否则删除新分支、清除标记（AC#6）。任一步失败就删除新分支、回到原分支，零变化。
- 前提：当前分支没有未完成上传的版本（ADMIN-US-229 的待确认上传），有的话选项停用并写明原因（AC#5）。本机版本都已随另存出的新分支到了云端的（ADMIN-US-232 AC#2）不算，只剩工作树里的修改，照常可以带走。
- 选项开放后，ADMIN-US-249 AC#23 的断言改为本故事 AC#1 的结果，在 249 AC#23 旁注明由本故事接替。
- 三端对称：判定与重放都在协作包内核里，对话框是 249 的同一份原生 DOM；三端没有各自的代码。

## 实现文件

- `rx-admin-template/packages/collaboration/src/client/team-tasks.ts` —— 已登记分支的三方判定、新分支上的重放、原分支的放弃、进行中标记的续做
- `rx-admin-template/packages/collaboration/src/client/task-ledger.ts` —— 进行中标记
- `rx-admin-template/packages/collaboration/src/client/branch-chip.ts`（ADMIN-US-249 新增）—— 已登记分支上开放「把这些修改带到新分支」；不能带走时的说明
- `rx-admin-template/packages/collaboration/src/messages.ts` —— 不能带走的原因与停用原因的中英文词条
- `rx-admin-template/packages/collaboration/src/client/team-tasks.spec.ts` —— 三方判定、整组不可带、中断续做
- `rx-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— 三端用例；249 AC#23 的断言改写

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C07「显式边界」、C09
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-16、D-20
- [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)
- 前置：[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)（新建对话框、位置模型的三步）
- 前置：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V5）
- 前置：[ADMIN-US-229 顶栏显式推送](ADMIN-US-229-explicit-push.md)、[ADMIN-US-230 顶栏显式拉取：主干落地并立即可见](ADMIN-US-230-explicit-pull-visible.md)（按变更写入的入口、待确认上传）
- 相关：[ADMIN-US-250 本机一致性保护](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（独占段）、[ADMIN-US-256 更新分支](ADMIN-US-256-update-branch-local-or-unreviewed.md)（同字段不一致时的出路）
- 平台能力：[US-306 工作树与提交操作](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)
- 平台能力：[US-314 可写检出位与从提交建分支：对齐 GitHub Desktop 3.6 的 worktree](../../../../requirements/stories/collaboration/US-314-writable-worktrees.md)（只用阶段 A 的 `createBranchFromCommit()`）
