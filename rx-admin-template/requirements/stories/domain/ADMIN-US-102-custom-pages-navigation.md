---
id: ADMIN-US-102
title: 自定义页面与导航扩展路径
status: Done
priority: Medium
epic: ADMIN-EPIC-001
created: 2026-11-06
updated: 2027-01-02
tags: [admin, routing, navigation, customization]
dependsOn: [ADMIN-US-002]
capabilities: [rx:US-531, rx:US-532]
---

# 用户故事：自定义页面与导航扩展路径

## 作为/我想要/以便

**作为** Admin 业务开发者
**我想要** 按文档增加实体 CRUD 之外的业务页面和导航入口
**以便** 用相同外壳承载概览、操作页等真实业务，而无需复制外壳逻辑。

## 范围边界

### In Scope

- 用一个最小自定义页面验证路由、菜单、面包屑、页签与命令面板接线。
- 记录懒加载页面、导航标识和应用偏好扩展的实际入口。
- 覆盖桌面与移动端导航及刷新后的深链进入。
- 面包屑、标题、页签与命令面板只从菜单与当前 URL 派生，不另建标题或路由映射；应用自定义偏好只经外壳偏好 API 持久化，不另写一份设置（[页面扩展指南](../../plans/custom-pages-navigation.md)第 4、7 步）。

### Out of Scope

- 为尚无实例的扩展设计插件系统、低代码页面编辑器或独立模板导出。
- 独立部署、账号菜单与远程权限。

## 验收标准

| #   | 前置条件                   | 操作                           | 预期结果                                             | 状态 |
| --- | -------------------------- | ------------------------------ | ---------------------------------------------------- | ---- |
| 1   | 按文档添加自定义页面与菜单 | 从桌面、移动菜单进入并刷新深链 | 页面正常显示，实体与备份入口可继续使用               | ✅   |
| 2   | 页面有稳定路由与标题       | 使用页签、面包屑与命令面板切换 | 路由与外壳状态一致，返回实体页不丢失已有操作路径     | ✅   |
| 3   | 有一项应用自定义偏好       | 修改偏好、刷新并恢复默认       | 页面按偏好更新，存储遵守应用前缀，步骤有对应回归用例 | ✅   |

验收证据（以真实 Dashboard 为验收实例，三端共用的浏览器用例，按用例标题对应）：

- #1：[`dashboard.spec.ts`](../../../apps/fullstack-e2e/e2e/app/dashboard.spec.ts)「移动菜单进入 Dashboard 自动收起，深链刷新后仍可进入实体页」。
- #2：`dashboard.spec.ts`「桌面菜单、页签、面包屑和命令面板共用 Dashboard 路由」。再点当前这一页的菜单项、页签，或在概览上点品牌，不新增历史：[`admin-shell.spec.ts`](../../../apps/fullstack-e2e/e2e/app/admin-shell.spec.ts)「再点当前这一页的菜单项、页签……」；React 的接线见 `router-navigator.spec.ts`，命令面板选中的记录见三端 `space-page.spec` 同名用例「命令面板选中的记录就在现在这一页……」。
- #3：[`admin-shell.spec.ts`](../../../apps/fullstack-e2e/e2e/app/admin-shell.spec.ts)「拓展：搜索每页条数即时生效、按应用前缀持久化，刷新保留且可恢复默认」；三端 `app-config.spec.ts` 验证自定义前缀与默认前缀互不覆盖。
- 复验：`pnpm nx run rx-admin-template-<angular|react|vue>-e2e:e2e`。

三端接线、可复现步骤与存储前缀见 [页面扩展指南](../../plans/custom-pages-navigation.md)，带日期的运行结果见 [Dashboard 三端验收](../../plans/nexus-dashboard-verification.md)。

## 技术笔记

沿用 [routes](../../../apps/react/src/app/router.tsx) 和 [buildWorkbenchMenu](../../../apps/react/src/app/shell/workbench-menu.tsx)，优先把现有接线路径讲清楚，用实际业务验证后再判断是否需要新的抽象。

首页不连业务库、WASM 在进入 Dashboard 连接时才加载一次，由 `dashboard.spec.ts` 的请求断言与 `audit-lazy-backend` 守护；Dashboard 大日志量的性能预算是一次性优化结论，不设门禁（[D-04](../../decisions.md#d-04模板扩展先验证实际路径)）。

## 实现文件

- `rx-admin-template/apps/react/src/app/pages/` — 自定义页面。
- `rx-admin-template/apps/react/src/app/router.tsx` — 懒加载路由。
- `rx-admin-template/apps/react/src/app/shell/` — 菜单与偏好扩展。
- `rx-admin-template/apps/react-e2e/src/dashboard.spec.ts` — 三端共享的 Dashboard 导航接线验收。
- `rx-admin-template/apps/react-e2e/src/admin-shell.spec.ts` — 搜索分页偏好与存储验收。

## References

- [ADMIN-US-002](../platform/ADMIN-US-002-application-configuration.md)
- [US-531](../../../../requirements/stories/domain/US-531-admin-shell-layout-tabbar.md)
- [US-532](../../../../requirements/stories/domain/US-532-admin-shell-shortcuts-palette-extensions.md)
