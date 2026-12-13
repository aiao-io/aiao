---
id: ADMIN-EPIC-009
status: In Progress
startDate: TBD
targetDate: TBD
owner: jimmy
---

# 主干保护与审核精简

## 愿景

主干只经变更请求改变，每次合并在主干上只留一个版本；小团队无需审核时一键合并，严肃数据走审核；作者一步送审，审核者一屏完成；变更请求的列表与详情照 GitHub 的拉取请求呈现。

## 为什么单列一个 Epic

改动服务端审核与合并语义，需要独立安全评审：发现登记在仓库根 `requirements/reviews/admin-collaboration/`，评审范围、快照与结论写进各故事的验收证据，有未关闭的发现不合入。2026-12-01 的 [D-25](../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 取消直接推送（ADMIN-US-261 标 Blocked、不交付），无需审核档的一键「合并到主干」并入 ADMIN-US-262；压缩合并（ADMIN-US-275）改变合并版本的形状，开工前先核实服务端现状。方案与顺序见[统一工作台改动清单](../plans/unified-workbench-tasks.md)，规则见 [D-19](../decisions.md#d-19审核绑定与合并权不被便捷入口放宽)、D-25 与[共享契约](../collaboration-contract.md#下一版规则)的 C04～C06、C12。

## 目标

- [x] 作者一步送审或请求合并，合并预览随送审与上传生成、主干前进后惰性重算；主干保护为无需审核时，有合并权的所有者一键把自己已推送的分支合并到主干（[ADMIN-US-262](../stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md)）
- [x] 每次合并在主干上只留一个单父版本，分支上的版本经变更请求可查（[ADMIN-US-275](../stories/collaboration/ADMIN-US-275-squash-merge-single-parent-main.md)）
- [x] 审核者一屏完成：合并条件清单、批准并合并、自动合并，批准由服务端归入阶段（[ADMIN-US-263](../stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md)）
- [x] 由管理员决定主干无冲突前进后是否保留已有批准；默认关闭，接替与策略修订之后不适用（[ADMIN-US-264](../stories/collaboration/ADMIN-US-264-keep-approvals-on-clean-advance.md)）
- [x] 通知铃铛进顶栏，变更请求收件箱与在线成员在变更请求页（[ADMIN-US-265](../stories/collaboration/ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)）
- [x] 变更请求照 GitHub 的拉取请求：列表 `/pulls` 与详情 `/pull/:id`，详情分对话、版本、改动三个页签（接替 ADMIN-US-263 的一屏），分支页与列表页都能新建变更请求（[ADMIN-US-277](../stories/collaboration/ADMIN-US-277-github-style-change-requests.md)，[D-33](../decisions.md#d-33变更请求照-github-的拉取请求改版列表-pulls-与详情-pullid-分三个页签分支页可以新建变更请求)）

## 故事

本清单只列范围，状态见 [status-overview](../status-overview.md)。

- [ADMIN-US-261 直接推送到主干](../stories/collaboration/ADMIN-US-261-direct-push-to-main.md) (High)
- [ADMIN-US-262 一步送审与请求合并](../stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md) (High)
- [ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](../stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md) (High)
- [ADMIN-US-264 主干无冲突前进时保留已有批准（空间开关）](../stories/collaboration/ADMIN-US-264-keep-approvals-on-clean-advance.md) (Low)
- [ADMIN-US-265 变更请求收件箱、通知与在线成员进入外壳](../stories/collaboration/ADMIN-US-265-review-inbox-notifications-presence-in-shell.md) (Medium)
- [ADMIN-US-275 压缩合并：每次合并在主干上只留一个单父版本](../stories/collaboration/ADMIN-US-275-squash-merge-single-parent-main.md) (High)
- [ADMIN-US-277 变更请求照 GitHub 的拉取请求：列表 /pulls、详情 /pull/:id 分三个页签，分支页可以新建变更请求](../stories/collaboration/ADMIN-US-277-github-style-change-requests.md) (High)

## 非目标

- 直接推送到主干（D-25 取消，ADMIN-US-261 不交付）
- 合进主干以外的分支（D-25，有实际场景时另立故事）
- 放宽服务端权威合并
- 取消不可变合并预览
- 指派与看板
- 批量审核与定时合并
- 邮件、短信与移动推送
