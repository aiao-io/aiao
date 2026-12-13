---
id: ADMIN-EPIC-007
status: In Progress
startDate: TBD
targetDate: TBD
owner: jimmy
---

# 工作台与按角色显隐

## 愿景

所有人登录后进入同一个共享工作台，用完整外壳浏览与编辑；不同角色看到不同的菜单、页面与按钮，并知道为什么。

## 为什么单列一个 Epic

涉及外壳路由、三端装配与权限显隐，风险在数据面与权限。路由换绑以 ADMIN-US-226 的 V1（三端实体页能在路由子树里换绑到另一个库）通过为前提，V1 已通过。2026-12-01 的 [D-25](../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间：工作台由可信初始化建立，自助建空间（ADMIN-US-244）与改名、归档、恢复（ADMIN-US-271）不交付。邀请落地卡片的预览是第一个对非成员开放的读面，它与拒绝邀请命令同批过独立安全评审：发现登记在仓库根 `requirements/reviews/admin-collaboration/`，评审范围、所评提交与逐项结论（含「通过」）写进验证记录，故事的验收证据链接它，有未关闭的发现不合入。方案与顺序见[统一工作台改动清单](../plans/unified-workbench-tasks.md)，规则见 [D-18](../decisions.md#d-18角色预设与授权来源分工)、D-25 与[共享契约](../collaboration-contract.md#下一版规则)的 C08、C12。

## 目标

- [x] 登录后直接进入共享工作台，业务路由在站点根，用完整实体页浏览与编辑；首次载入有进度、离线可浏览；还不是成员或工作台为空时有引导（[ADMIN-US-237](../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-238](../stories/collaboration/ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-239](../stories/collaboration/ADMIN-US-239-first-load-offline-import-local.md)、[ADMIN-US-240](../stories/collaboration/ADMIN-US-240-first-use-guidance-empty-states.md)）
- [x] 角色预设取代六项复选，成员表与账号菜单显示角色；一张功能权限表驱动三端的菜单、路由与入口（[ADMIN-US-241](../stories/collaboration/ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-242](../stories/collaboration/ADMIN-US-242-role-based-visibility.md)）
- [x] 侧栏设置组里成员与权限、邀请成员、邀请记录、主干保护各有入口；管理员在主干保护页决定修改怎样进入主干（[ADMIN-US-241](../stories/collaboration/ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-243](../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)、[ADMIN-US-245](../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)）
- [x] 按角色邀请同事，受邀人在落地卡片上加入或拒绝；成员可以退出，退出之后仍至少有一名六项俱全的有效成员（[ADMIN-US-245](../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)、[ADMIN-US-272](../stories/collaboration/ADMIN-US-272-leave-space-succession.md)）
- [x] 审计、规模与配额、实体接入各有归属（[ADMIN-US-259](../stories/collaboration/ADMIN-US-259-space-audit-log.md)、[ADMIN-US-248](../stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md)、[ADMIN-US-246](../stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md)）
- [x] 工作台有搜索、概览与命令面板，是本机工作台库下线的前提；V8 已通过（[ADMIN-US-247](../stories/collaboration/ADMIN-US-247-team-space-search-dashboard.md)）

## 故事

本清单只列范围，状态见 [status-overview](../status-overview.md)。

- [ADMIN-US-237 进入共享工作台、路由与上下文恢复](../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md) (High)
- [ADMIN-US-238 工作台的实体页](../stories/collaboration/ADMIN-US-238-team-space-entity-pages.md) (High)
- [ADMIN-US-239 首次载入、离线浏览与从本机数据导入](../stories/collaboration/ADMIN-US-239-first-load-offline-import-local.md) (Medium)
- [ADMIN-US-240 首次使用引导与空态](../stories/collaboration/ADMIN-US-240-first-use-guidance-empty-states.md) (Medium)
- [ADMIN-US-241 角色预设与成员管理](../stories/collaboration/ADMIN-US-241-role-presets-member-management.md) (High)
- [ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](../stories/collaboration/ADMIN-US-242-role-based-visibility.md) (High)
- [ADMIN-US-243 主干保护：三档与审批阶段配置](../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md) (High)
- [ADMIN-US-244 自助创建团队空间](../stories/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md) (High)
- [ADMIN-US-245 邀请：按角色、落地卡片一键加入](../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md) (Medium)
- [ADMIN-US-246 实体接入工作台：声明、启动期校验与数据模式升级](../stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) (Medium)
- [ADMIN-US-247 工作台的搜索、概览与命令面板](../stories/collaboration/ADMIN-US-247-team-space-search-dashboard.md) (Medium)
- [ADMIN-US-248 工作台规模、配额与保留](../stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md) (High)
- [ADMIN-US-259 审计日志](../stories/collaboration/ADMIN-US-259-space-audit-log.md) (Medium)
- [ADMIN-US-271 空间改名、归档与恢复](../stories/collaboration/ADMIN-US-271-space-rename-archive-restore.md) (Medium)
- [ADMIN-US-272 退出工作台与接任](../stories/collaboration/ADMIN-US-272-leave-space-succession.md) (High)
- [ADMIN-US-278 协作界面的下拉、输入框、复选框与开关、模态对话框换成 ui-sdk](../stories/collaboration/ADMIN-US-278-collaboration-controls-ui-sdk.md) (Medium)

## 非目标

- 实体级、行级或字段级读隔离（需要隔离数据时各自部署一套）
- 访客与匿名身份
- 一个部署里有多个工作台、组织层级与跨工作台共享
- 自助创建工作台，工作台的改名、归档、恢复与删除（D-25 取消，ADMIN-US-244、271 不交付）
- 私有分支开关
- 系统代发邀请邮件
