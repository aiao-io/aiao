---
id: US-531
title: 后台外壳布局：三种布局模式、侧栏图标轨、移动端抽屉与页签栏
status: Done
priority: Medium
epic: epic-010-model-driven-admin-framework
created: 2026-11-06
updated: 2026-12-18
tags: [domain, admin-framework, admin-shell, layout, tabbar, cross-framework]
---

# 用户故事：后台外壳布局：三种布局模式、侧栏图标轨、移动端抽屉与页签栏

## 作为/我想要/以便

**作为** 使用模型驱动后台管理框架的使用者
**我想要** 按习惯选择侧栏或顶栏导航，把侧栏折叠成图标轨，在手机上以抽屉访问导航，并在多个页面之间用页签切换
**以便** 同时打开多个实体列表、搜索与备份页面而不必反复通过菜单跳转，窄屏也能完整使用。

## 范围依据

owner 于 2026-11-06 批准，是 [US-530](US-530-admin-shell-preferences-appearance.md) 偏好中心的布局与页签栏分组。
布局取三种：`sidebar-nav`、`header-sidebar-nav`、`header-nav`（2026-12-11 去掉了原先的第四种 `full-content` 全屏内容），不含混合双栏与页面缓存。

## 范围边界

### In Scope

- 布局推导集中在核心包 `deriveLayout`：模式、侧栏 / 顶栏 / 页脚 / 页签栏显隐、侧栏宽度（折叠 48px、展开 160～320px）、顶栏高度与水平菜单、内容区最大宽度与四向内边距、
  半深色侧栏 / 顶栏、移动端一律按侧栏导航且侧栏以抽屉呈现；三端壳只按推导结果渲染。
- 侧栏：品牌、分组菜单（各分组互不影响，2026-12-11 去掉了原先的手风琴选项）、折叠为图标轨（压平分组、保留 `title`）、折叠时悬停临时展开、拖拽与键盘（←/→，步长 16px）调宽、折叠开关。
- 顶栏：菜单开关、品牌、水平菜单（分组悬停展开）、面包屑（样式、图标、只有一级时隐藏）、部件区。
- 页脚（可固定、版权信息）、内容区紧凑宽度、页面切换动画、顶部进度条与加载遮罩、跳到主要内容链接、屏幕阅读器可见的页面标题。
- 页签栏：随路由生成页签；点击切换、关闭、固定、拖拽与 Shift+方向键排序、中键关闭、滚轮横向滚动、切换页面时自动滚到当前页签、末尾的「更多页签」菜单（只列出没有完整显示的页签，2026-12-11 取代了原先列出全部页签的访问历史菜单）；右键菜单含关闭 / 刷新 / 固定 / 新窗口 /
  关闭左侧 / 关闭右侧 / 关闭其他 / 关闭全部 / 内容最大化；持久化模式 `off` / `session` / `local`；样式 `chrome` / `plain` / `card` / `brisk`。
- 刷新当前页重新挂载页面内容；内容最大化隐藏顶栏、侧栏与页脚。
- Angular / React / Vue 同功能；`rx-admin-template/apps/{react,angular,vue}` 三个工作台接入，以 `rx-admin-template/packages/collaboration/e2e/`（`app/`、`shell/`）完成组合验收。

### Out of Scope

- 混合双栏、双列菜单等其他布局，以及页面级缓存（keepAlive）。
- 页签与服务端会话的同步；`local` 持久化只在本机。
- 路由库适配：外壳只接收当前地址并通过 `navigate` 回调跳转。

## 验收标准

| #   | 前置条件                       | 操作                                                 | 预期结果                                                                                                                                                                                                        | 状态 |
| --- | ------------------------------ | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 外壳在桌面宽度                 | 依次切换三种布局并刷新                               | 侧栏 / 顶栏 / 水平菜单按模式出现或消失（页脚只看自己的开关，不随模式变）；`header-sidebar-nav` 的顶栏横跨整个宽度、侧栏排在它下面；`header-nav` 的分组下拉不被菜单条裁掉；刷新后保持                            | ✅   |
| 2   | 侧栏展开                       | 点击折叠开关或 `Mod+B`；悬停；拖拽与键盘调宽         | 折叠为 48px 图标轨（分组压平、保留标题），悬停临时展开且不改变占位，宽度被限制在 160～320px，状态刷新后保留                                                                                                     | ✅   |
| 3   | 视口不宽于 768px（移动端断点） | 打开菜单开关，选择菜单项，或点击遮罩                 | 侧栏是抽屉，开关的 `aria-expanded` 与抽屉一致；选择菜单项跳转后自动收起，点击遮罩收起                                                                                                                           | ✅   |
| 4   | 配置面包屑、页脚、内容区       | 调整样式、固定页脚、紧凑宽度与内边距                 | 面包屑只在需要时出现，页脚与内容区尺寸随偏好变化，水平菜单布局下面包屑隐藏                                                                                                                                      | ✅   |
| 5   | 依次访问多个页面               | 点击页签、关闭按钮、中键、拖拽与 Shift+方向键排序    | 页签随路由生成并标出当前页，关闭当前页签跳到最近访问的页签（没有访问记录时先右后左取相邻页签），最后一个关闭后回到首页（`homeUrl`），排序生效；放不下时切换页面自动滚到当前页签，「更多页签」只列出没显示的页签 | ✅   |
| 6   | 页签栏有多个页签               | 右键菜单：固定、关闭其他、关闭全部、刷新、内容最大化 | 固定页签没有关闭按钮且不被批量关闭带走；刷新重新挂载页面内容；最大化隐藏顶栏 / 侧栏 / 页脚；会话内刷新页面页签保留                                                                                              | ✅   |
| 7   | 三框架外壳与真实工作台         | 在三种布局、图标轨与移动端抽屉下扫描                 | 三端 DOM 契约一致；各变体 axe 零违规；页面切换动画结束前不影响画布点击坐标的换算                                                                                                                                | ✅   |

验收证据：见下方「验收证据」。

## 技术笔记

- [`deriveLayout`](../../../packages/rx-admin/src/layout/layout-state.ts) 把偏好、视口、最大化与是否有菜单推导成 `LayoutState`；侧栏被关闭时导航自动回退到顶栏水平菜单，不会让用户失去入口。
- 菜单模型 [`MenuNode`](../../../packages/rx-admin/src/layout/menu.ts) 描述分组与叶子，图标类型由绑定决定（React 的 `ReactNode`、Vue 的 `Component`、Angular 的 lucide 图标数据）；
  `findMenuPath` / `activeGroupIds` / `toggleGroup` 供三端共享，保证高亮与展开语义一致。
- 页签状态在 [`TabsStore`](../../../packages/rx-admin/src/tabs/tabs-store.ts)，纯函数操作在 `tabs-ops.ts`；外壳在路由同步时打开页签，页签标题取自菜单。
- 页签栏的横向溢出由 [`bindTabbarOverflow`](../../../packages/rx-admin/src/tabs/tabbar-overflow.ts) 统一处理，三端各调用一次：当前页签变了（切换页面、打开新页签）或列表自身尺寸变了（窗口、侧栏、偏好面板、「更多页签」按钮出现）就把当前页签滚到完整可见处，当前页签没变时不动，用户用滚轮滚出的位置不会被拉回；
  同时按页签顺序报告被视口裁掉（部分露出也算）的页签键，三端据此渲染「更多页签」，没有被裁掉的页签时不渲染按钮。「更多页签」与「记录访问历史」偏好无关，后者只决定关闭当前页签时回到哪里。
  点菜单条目时三端还会调用返回句柄的 `reveal(key)`：被点的页签可能正是当前页签（被滚轮滚出了视口），切换页面不会产生任何变化，只能直接把它滚回来。
- 页签键默认是去掉查询串、哈希与末尾斜杠的路径（每个路径一个页签）。外壳选项 `tabKey`（`AdminShellOptions.tabKey`，传给 `TabsStore` 的 `keyOf`）可以把地址映射成别的键：映射到同一个键的地址共用一个页签，页签记着最近一次访问的地址与标题，点页签回到那里（rx-admin-template 的「我的修改」页把历史页签 `/my-changes/history` 并进 `/my-changes`，2026-12-11）；菜单高亮与标题仍按路径前缀匹配，不受它影响。
- 「刷新」重新挂载页面内容：React / Vue 用 `key`，Angular 的 `<ng-content>` 无法重建，需要把路由出口放进 `*adminPage` 模板由布局重建实例。
- 页面进入动画会在短时间内位移内容区；对画布内元素按页面坐标换算点击位置的测试必须先等动画结束。

## 实现文件

- `packages/rx-admin/src/layout/`、`src/tabs/`、`src/shell/` — 布局推导、菜单、瞬时界面状态、页签。
- `packages/rx-admin/admin.css` — 布局、侧栏图标轨、移动抽屉、页签栏、页脚与动画。
- `packages/rx-admin-{react,vue,angular}/src/layout/`、`src/tabbar/` — 三端布局、侧栏、顶栏、菜单树、页签栏与右键菜单。
- `rx-admin-template/apps/react/src/app/app.tsx`、`apps/angular/src/app/app.ts`、`apps/vue/src/app/App.vue` 与各自的 `src/app/shell/workbench-menu.*` — 工作台的菜单与外壳接入。
- `rx-admin-template/packages/collaboration/e2e/app/admin-shell.spec.ts`、`workbench.spec.ts`、`admin-shell.a11y.spec.ts` — 布局、移动端抽屉、页签与 a11y 验收。

## 验收证据

- 核心单测：[布局推导](../../../packages/rx-admin/src/__tests__/layout/layout-state.spec.ts)、[页签](../../../packages/rx-admin/src/__tests__/tabs/tabs-store.spec.ts)、[页签栏溢出与自动滚动](../../../packages/rx-admin/src/__tests__/tabs/tabbar-overflow.spec.ts)。
- 三端组件单测：[React 布局](../../../packages/rx-admin-react/src/__tests__/layout.spec.tsx)与[页签栏](../../../packages/rx-admin-react/src/__tests__/tabbar.spec.tsx)，
  [Vue](../../../packages/rx-admin-vue/src/__tests__/layout.spec.ts)，[Angular](../../../packages/rx-admin-angular/src/__tests__/layout.spec.ts)，用例标题一一对应。
- 真实工作台：[外壳验收](../../../rx-admin-template/packages/collaboration/e2e/app/admin-shell.spec.ts)（布局切换、图标轨、侧栏宽度、页签）、[移动端抽屉](../../../rx-admin-template/packages/collaboration/e2e/app/workbench.spec.ts)与 [a11y 走查](../../../rx-admin-template/packages/collaboration/e2e/app/admin-shell.a11y.spec.ts)（三种布局、图标轨、移动端抽屉开合）。
- AC#2 悬停不改变占位：三端布局单测在悬停展开时断言 `layout.sidebarWidth`、根节点的 `--admin-sidebar-width` 仍是图标轨宽度、插槽没有内联宽度；外壳验收的图标轨用例在悬停时断言侧栏变宽而内容区左缘不动。
- AC#4 面包屑与页脚：三端布局单测都有「AdminLayout：面包屑」两条（上级项链接与首页项、只有一级时隐藏）与页脚 `data-fixed` 随 `footer.fixed` 切换；核心 [外壳装配](../../../packages/rx-admin/src/__tests__/shell/shell.spec.ts) 断言页脚高度、内容区最大宽度与四向内边距写进根节点变量并随偏好变化；水平菜单布局下隐藏面包屑见三端布局单测。
- AC#7 画布坐标：完整栈 e2e 里按画布坐标点操作列图标的助手（`e2e/support/editor.ts` 的 `actionIcon`）先等页面动画结束再换算坐标，查看、编辑与删除记录的用例都经它点击。
- 复验：`pnpm nx run-many -t test --projects=rx-admin,rx-admin-react,rx-admin-vue,rx-admin-angular`；完整栈 `ADMIN_E2E_PARITY_FULLFLOW=optional pnpm nx run rx-admin-template-fullstack-e2e:e2e -- e2e/app/admin-shell.spec.ts e2e/app/admin-shell.a11y.spec.ts e2e/app/workbench.spec.ts e2e/shell/space-entities.spec.ts`。

## References

- [epic-010 模型驱动后台管理框架](../../epics/epic-010-model-driven-admin-framework.md)
- [US-530 偏好中心与外观设置](US-530-admin-shell-preferences-appearance.md)
