---
id: US-543
title: AdminLayout 顶栏在弹性占位之前的扩展位：位置标识与面包屑同侧常驻
status: Backlog
priority: Low
epic: epic-010-model-driven-admin-framework
created: 2026-12-01
updated: 2026-12-01
tags: [domain, admin-framework, admin-shell, layout, tri-framework, admin]
---

# 用户故事：AdminLayout 顶栏在弹性占位之前的扩展位

## 作为/我想要/以便

**作为** 要在后台顶栏左侧、紧挨面包屑放「我现在在哪」的应用开发者（空间切换器、分支芯片、位置标识）
**我想要** 三端 `AdminLayout` 提供一个渲染在弹性占位之前、面包屑之后的扩展位
**以便** 位置信息与面包屑同侧常驻，不被挤到顶栏右半与平台部件挤在一起

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 16（不验证；三端对称，非阻塞）。

## Admin 踩到的症状

三端顶栏的 `headerStart` 排在弹性占位（`admin-header-spacer`）之后、平台部件之前，内容落在顶栏右半。[ADMIN-US-227](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)、[ADMIN-US-237](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-249](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md) 的位置标识、空间切换器与分支芯片要放在面包屑一侧常驻标明位置，今天放不过去。

## 平台交付前 Admin 的做法

本轮挂在 `headerStart`（ADMIN-US-227、ADMIN-US-237、ADMIN-US-249）；平台交付后改挂新扩展位，部件本身不变。

## 现状

React 顶栏的渲染顺序（[header.tsx](../../../packages/rxdb-admin-react/src/layout/header.tsx)）：

```tsx
{
  layout.showBreadcrumb && <Breadcrumb />;
}
<div className="admin-header-spacer" />;
{
  start;
}
<HeaderWidgets />;
```

`start` 就是 [`AdminLayoutProps`](../../../packages/rxdb-admin-react/src/layout/admin-layout.tsx) 的 `headerStart`。Angular（`packages/rxdb-admin-angular/src/layout/header.component.html`）与 Vue（`packages/rxdb-admin-vue/src/layout/header.vue`）同序。

## 范围边界

### In Scope

- 三端 `AdminLayout` 新增一个扩展位，渲染在面包屑之后、弹性占位之前；入参名三端一致。
- 窄屏与各布局模式（[US-531](US-531-admin-shell-layout-tabbar.md) 的三种布局）下的表现写明：空间不足时的收起或换行规则。
- 键盘顺序与读屏顺序跟随视觉顺序。

### Out of Scope

- 现有 `headerStart` / `headerEnd` 的位置与语义不变。

## 验收标准

| #   | 前置条件                         | 操作               | 预期结果                                                   | 状态 |
| --- | -------------------------------- | ------------------ | ---------------------------------------------------------- | ---- |
| 1   | 三端 `AdminLayout`，传入新扩展位 | 渲染顶栏           | 内容出现在面包屑之后、弹性占位之前；`headerStart` 位置不变 | ⬜   |
| 2   | 三种布局模式与窄屏               | 逐一切换           | 表现符合文档写明的收起或换行规则，不与平台部件重叠         | ⬜   |
| 3   | 键盘与读屏                       | Tab 遍历顶栏       | 焦点顺序与视觉顺序一致；axe 零违规                         | ⬜   |
| 4   | Angular / React / Vue            | 跑同名同断言的用例 | 三端结论一致，入参名一致                                   | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 实现文件

- `packages/rxdb-admin-react/src/layout/header.tsx`、`admin-layout.tsx`
- `packages/rxdb-admin-angular/src/layout/header.component.html`、`admin-layout.component.ts` / `.html`
- `packages/rxdb-admin-vue/src/layout/header.vue` 与布局组件

## References

- [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 16
- [US-531 后台外壳布局](US-531-admin-shell-layout-tabbar.md)、[US-533 后台外壳顶栏部件](US-533-admin-shell-widgets-lock-general.md)
