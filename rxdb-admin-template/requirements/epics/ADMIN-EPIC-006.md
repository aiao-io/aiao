---
id: ADMIN-EPIC-006
status: Done
startDate: 2026-12-01
targetDate: TBD
owner: jimmy
---

# 显式同步与外壳同步工作台

## 愿景

任何成员在团队空间的任何页面都能看清本机与云端差多少，自己决定何时推送、何时拉取，出了问题有明确出路。

## 为什么单列一个 Epic

其余四个 Epic 的公共底座：同步工作台内核、三端同名绑定、顶栏同步组、计量口径与出错路径都在这里定下。按现有平台能力设计，平台缺口各有替代做法；阶段 0 的技术验证决定后续故事按原设计交付、换做法还是改 Blocked。方案与分阶段顺序见[计划](../plans/sync-workbench-redesign-tasks.md)，规则见 [D-14～D-17](../decisions.md#d-14单一数据通道) 与[共享契约](../collaboration-contract.md#下一版规则)的 C07。

## 目标

- [x] 承重假设先验证，平台缺口先立项：十项技术验证各有结论与处置，工作树有去留结论（[ADMIN-US-226](../stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)）
- [x] 旧验收不断证据：三端全栈用例项目随任一端应用源码的改动运行，五个角色有预置账号；30 条已交付故事的 219 行旧 AC 逐行登记去向与证据入口；术语一次切换（[ADMIN-US-225](../stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)、[ADMIN-US-269](../stories/collaboration/ADMIN-US-269-ac-continuity-table-evidence-check.md)、[ADMIN-US-228](../stories/collaboration/ADMIN-US-228-terminology-switch-e2e-migration.md)）
- [x] 显式推送与拉取进入外壳顶栏，三端用同名绑定（[ADMIN-US-227](../stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)、[ADMIN-US-229](../stories/collaboration/ADMIN-US-229-explicit-push.md)、[ADMIN-US-230](../stories/collaboration/ADMIN-US-230-explicit-pull-visible.md)）
- [x] 计量可信、清单可查：一个同步中心看清会推什么、能拉什么（[ADMIN-US-231](../stories/collaboration/ADMIN-US-231-sync-center.md)）
- [x] 出错路径都有出路：分叉、结果不确定、会话过期、权限变化、合并之后、本机副本异常（[ADMIN-US-232](../stories/collaboration/ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、[ADMIN-US-233](../stories/collaboration/ADMIN-US-233-permission-change-feedback.md)、[ADMIN-US-235](../stories/collaboration/ADMIN-US-235-after-merge-local-landing.md)、[ADMIN-US-236](../stories/collaboration/ADMIN-US-236-local-copy-self-check-repair.md)）
- [x] 未推送的修改常驻标明「只存在于此设备」，退出、换号与移除前拦截并可导出（[ADMIN-US-234](../stories/collaboration/ADMIN-US-234-device-only-content-protection.md)）

## 故事

本清单只列范围，状态见 [status-overview](../status-overview.md)。

- [ADMIN-US-225 三端全栈验收基座、角色预置账号与冲突基线用例](../stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) (High)
- [ADMIN-US-269 旧 AC 连续性对照表与证据入口校验](../stories/collaboration/ADMIN-US-269-ac-continuity-table-evidence-check.md) (High)
- [ADMIN-US-226 阶段 0 技术验证与平台缺口立项](../stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) (High)
- [ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](../stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md) (High)
- [ADMIN-US-228 术语一次切换与协作用例迁移](../stories/collaboration/ADMIN-US-228-terminology-switch-e2e-migration.md) (High)
- [ADMIN-US-229 顶栏显式推送](../stories/collaboration/ADMIN-US-229-explicit-push.md) (High)
- [ADMIN-US-230 顶栏显式拉取：主干落地并立即可见](../stories/collaboration/ADMIN-US-230-explicit-pull-visible.md) (High)
- [ADMIN-US-231 我的修改：未推送的记录、待拉取的版本与需要处理](../stories/collaboration/ADMIN-US-231-sync-center.md) (High)
- [ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](../stories/collaboration/ADMIN-US-232-needs-attention-divergence-uncertain-session.md) (High)
- [ADMIN-US-233 权限变化的即时反馈](../stories/collaboration/ADMIN-US-233-permission-change-feedback.md) (Medium)
- [ADMIN-US-234 只在此设备的内容：退出拦截、导出与移除](../stories/collaboration/ADMIN-US-234-device-only-content-protection.md) (High)
- [ADMIN-US-235 合并之后的本机落地](../stories/collaboration/ADMIN-US-235-after-merge-local-landing.md) (High)
- [ADMIN-US-236 本机副本自检与修复](../stories/collaboration/ADMIN-US-236-local-copy-self-check-repair.md) (High)

## 非目标

- 日志同步或 RLS 直写
- 自动推送、离线排队与联网后自动重发
- 勾选式部分推送与逐条放弃
- 未推送修改的云端备份与远程抹除
- 实时共同编辑
