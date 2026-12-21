---
id: US-544
title: 外壳右侧面板插槽：宽屏是一栏，窄屏是带遮罩的抽屉
status: Backlog
priority: Low
epic: epic-010-model-driven-admin-framework
created: 2026-12-01
updated: 2026-12-01
tags: [domain, admin-framework, admin-shell, layout, tri-framework, admin]
admission: pending
---

# 用户故事：外壳右侧面板插槽

## 作为/我想要/以便

**作为** 要在后台内容区右侧常驻一个面板的应用开发者（同步中心、详情侧栏）
**我想要** 三端 `AdminLayout` 提供右侧面板插槽：宽屏时是与内容区并排的一栏，窄屏时是带遮罩的抽屉，开合由外壳管理
**以便** 面板不必塞进某一层路由出口，切换路由时也不丢

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 17（不验证；三端对称，非阻塞）。

## Admin 踩到的症状

[ADMIN-US-231](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-231-sync-center.md) 的同步中心宽屏时要占右侧一栏，三端 `AdminLayout` 没有右侧面板插槽，外壳级没有它的位置。

## 平台交付前 Admin 的做法

放在空间布局的路由出口一层，窄屏用带遮罩的抽屉（ADMIN-US-231）。

## 现状

React [`AdminLayoutProps`](../../../packages/rx-admin-react/src/layout/admin-layout.tsx) 的扩展槽只有 `renderMenuExtra`、`headerStart`、`headerEnd`，路由内容走 `children`；Angular、Vue 的布局组件同构，没有右侧面板。

## 范围边界

### In Scope

- 三端 `AdminLayout` 的右侧面板插槽：开、合与宽度由外壳管理，宽度随外壳偏好持久化。
- 窄屏下以带遮罩的抽屉呈现：焦点进入与归还、Esc 关闭、遮罩点击关闭。
- 入参名与开合 API 三端一致。

### Out of Scope

- 面板里的内容：使用方自己提供。

## 验收标准

| #   | 前置条件               | 操作                       | 预期结果                                                       | 状态 |
| --- | ---------------------- | -------------------------- | -------------------------------------------------------------- | ---- |
| 1   | 宽屏，三端传入右侧面板 | 打开、调宽、切换路由、刷新 | 与内容区并排一栏；切换路由不丢；刷新后宽度与开合状态保留       | ⬜   |
| 2   | 窄屏                   | 打开面板，按 Esc，点遮罩   | 以带遮罩的抽屉出现，焦点进入面板；Esc 与点遮罩关闭并把焦点归还 | ⬜   |
| 3   | 键盘与读屏             | 遍历                       | axe 零违规，抽屉有可读名                                       | ⬜   |
| 4   | Angular / React / Vue  | 跑同名同断言的用例         | 三端结论一致，入参与开合 API 一致                              | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 实现文件

- `packages/rx-admin/` — 外壳状态里的面板开合与宽度偏好
- `packages/rx-admin-react/src/layout/admin-layout.tsx` 与 Angular、Vue 的布局组件 — 插槽与抽屉

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 17
- [US-530 后台外壳偏好中心](US-530-admin-shell-preferences-appearance.md)、[US-531 后台外壳布局](US-531-admin-shell-layout-tabbar.md)
