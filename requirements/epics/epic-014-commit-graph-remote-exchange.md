---
id: epic-014-commit-graph-remote-exchange
status: Done
startDate: 2026-11-17
targetDate: TBD
owner: jimmy
---

# 提交图远端交换与草稿回写

## 愿景

让 working-tree 的本地提交图能与外部权威提交图交换：原样导入服务端下发的提交（保留 ID、父链、作者与内容指纹，含合并提交），并让 `discard()` / `restore()` 的结果直接体现在业务表里，使产品可以把「团队任务草稿」直接落在工作树上，而不必另写一套提交存储。首个使用方是 Admin 产品的 [ADMIN-US-221](../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-221-task-drafts-on-working-tree.md)。

## 为什么单列一个 Epic

[epic-006](epic-006-working-tree-commits.md) 把 v1 定为纯本地的工作树与提交历史：远端 push / pull、冲突解决 UI 都是它的非目标，`discard()` 只回滚逻辑工作树也是 v1 有意划定的边界。本 Epic 跨过这些边界，并新增受信写意图，需要独立的范围评审与发布门禁，不能作为 epic-006 的顺延项悄悄扩大 v1。

## 目标

- [x] 导入远端提交并快进分支头，保留提交身份，支持多父合并提交（[US-319](../stories/collaboration/US-319-remote-commit-import.md)）。
- [x] `discard()` / `restore()` 回写业务表，查询结果与工作树状态一致（[US-320](../stories/collaboration/US-320-discard-restore-projection.md)）。
- [x] 导入支持已知浅边界，首次载入不必下载全部历史（[US-329](../stories/collaboration/US-329-import-known-shallow-boundary.md)；Admin [ADMIN-US-226](../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 10）。

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-319 导入远端提交：保留提交身份并快进分支头](../stories/collaboration/US-319-remote-commit-import.md) (High)
- [US-320 放弃与恢复回写业务表](../stories/collaboration/US-320-discard-restore-projection.md) (High)
- [US-329 导入支持已知浅边界：首次载入只取最近一段历史，不必下载主干全部提交](../stories/collaboration/US-329-import-known-shallow-boundary.md) (High)

## 非目标

- 推送协议与服务端实现：导出沿用 `commits$` / `commitChanges()`，上传与权威裁决由使用方的服务端负责（Admin 产品见其协作包）。做成平台能力由 [epic-017](epic-017-pr-only-team-data.md) 的 US-321 交付。
- 三方字段级合并与「停在合并状态由用户裁决」：目前由使用方服务端执行，平台一侧由 [epic-017](epic-017-pr-only-team-data.md) 的 US-322 交付。
- 可写检出位上的同步：沿用 epic-006 的「只有主检出位同步」。可写检出位上的导入今天返回 `not_main_checkout`，不在本 Epic 范围，见[撤回的故事](#撤回的故事)。

## 撤回的故事

owner 2026-12-21 决定撤回 [US-328 可写检出位内导入远端提交](../archive/collaboration/US-328-import-commits-in-writable-checkout.md)并归档，编号不再复用：唯一的使用方 ADMIN-US-260 已撤回（Admin D-38），没有应用要在可写检出位里拉取它持有的分支。重新立项的条件：出现这样的产品场景并通过 epic-006 的准入评审；届时新开编号，不把归档文件移回 `stories/`。
