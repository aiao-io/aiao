---
id: ADMIN-EPIC-008
status: In Progress
startDate: TBD
targetDate: TBD
owner: jimmy
---

# 分支与工作树

## 愿景

保存即有分支，随时知道自己在哪条分支上，能整理、交接、更新、回看；需要时并行处理另一条分支。

## 为什么单列一个 Epic

产品负责人的独立诉求，含本机一致性这一承重风险：拉取要临时切到主干镜像，本机主干靠锁、遮罩、清栈与修复四道产品措施保护，多标签页并发以 ADMIN-US-226 的 V3、V4 为准；更新分支依赖本机重放与服务端合并预览逐字一致（V5）。工作树以 D-22 的三项前置为条件，结论为本轮不交付时 ADMIN-US-260 标 Blocked，分支管理不受影响。方案与分阶段顺序见[计划](../plans/sync-workbench-redesign-tasks.md)，规则见 [D-16、D-20、D-22](../decisions.md#d-14单一数据通道) 与[共享契约](../collaboration-contract.md#下一版规则)的 C09、C11。

## 目标

- [x] 保存即有分支（直接推送空间里有合并权的成员停在主干位置），本机一致性受保护，离线可开工；新建分支能带走已推送分支上的修改（[ADMIN-US-249](../stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md)、[ADMIN-US-250](../stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)、[ADMIN-US-252](../stories/collaboration/ADMIN-US-252-offline-start.md)、[ADMIN-US-273](../stories/collaboration/ADMIN-US-273-carry-pushed-branch-changes-to-new-branch.md)）
- [x] 分支可整理、可交接：改名、归档、恢复、删除、移交，看见同事在改什么（[ADMIN-US-253](../stories/collaboration/ADMIN-US-253-branch-management.md)、[ADMIN-US-254](../stories/collaboration/ADMIN-US-254-team-branches-transfer.md)）
- [x] 更新分支与看得懂的冲突处理：同字段冲突用业务语言逐项选择；已送审的分支更新后变更请求随接替分支保留，覆盖与差异留痕（[ADMIN-US-255](../stories/collaboration/ADMIN-US-255-readable-diff-conflict-resolution.md)、[ADMIN-US-256](../stories/collaboration/ADMIN-US-256-update-branch-local-or-unreviewed.md)、[ADMIN-US-257](../stories/collaboration/ADMIN-US-257-succeed-reviewed-branch-with-trace.md)）
- [x] 版本历史可回看、可对比、可恢复（[ADMIN-US-258](../stories/collaboration/ADMIN-US-258-version-history-compare-restore.md)）
- [x] 协作三页用熟悉的方式呈现：「我的修改」与历史像 GitHub Desktop 那样合在一页，审计照 GitHub 的拉取请求，分支页照 GitHub 的 branches 页（[ADMIN-US-276](../stories/collaboration/ADMIN-US-276-github-style-collaboration-pages.md)，[D-32](../decisions.md#d-32协作三页照-github-desktop-与-github-改版我的修改与历史合成一页审计照拉取请求分支页照-branches)）
- [ ] 工作树：为另一条分支开独立编辑位并集中管理；D-22 的三项前置全部通过才交付，否则标为 Blocked（[ADMIN-US-260](../stories/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)）

## 故事

本清单只列范围，状态见 [status-overview](../status-overview.md)。

- [ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](../stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md) (High)
- [ADMIN-US-250 本机一致性保护：多标签页、切换与拉取期间不写错分支、撤销边界](../stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) (High)
- [ADMIN-US-252 离线开工](../stories/collaboration/ADMIN-US-252-offline-start.md) (Medium)
- [ADMIN-US-253 分支管理：列表、改名、归档、恢复与删除](../stories/collaboration/ADMIN-US-253-branch-management.md) (High)
- [ADMIN-US-254 团队分支：看见同事在改什么，并能移交](../stories/collaboration/ADMIN-US-254-team-branches-transfer.md) (Medium)
- [ADMIN-US-255 看得懂的差异与冲突处理](../stories/collaboration/ADMIN-US-255-readable-diff-conflict-resolution.md) (High)
- [ADMIN-US-256 更新分支：把主干新版本并进仅在此设备或未送审的分支](../stories/collaboration/ADMIN-US-256-update-branch-local-or-unreviewed.md) (High)
- [ADMIN-US-257 接替已送审的分支并留痕](../stories/collaboration/ADMIN-US-257-succeed-reviewed-branch-with-trace.md) (Medium)
- [ADMIN-US-258 版本历史、对比与恢复](../stories/collaboration/ADMIN-US-258-version-history-compare-restore.md) (Medium)
- [ADMIN-US-260 工作树：为另一条分支开独立编辑位并集中管理](../stories/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md) (High)
- [ADMIN-US-273 新建分支时带走已推送分支上的未推送修改](../stories/collaboration/ADMIN-US-273-carry-pushed-branch-changes-to-new-branch.md) (Medium)
- [ADMIN-US-276 协作三页照 GitHub Desktop 与 GitHub：我的修改与历史合成一页、审计与分支页改版](../stories/collaboration/ADMIN-US-276-github-style-collaboration-pages.md) (High)

## 非目标

- 多人共写同一条分支
- 以同事的分支为起点新建分支
- 改写已推送版本的变基或历史压缩（接替不改写原分支，见 D-20）
- 服务端原地更新合并
- 删除或改写已接受的版本
- 行级未推送标记
- 工作树内拉取与更新分支
