---
id: US-545
title: AdminLayout 底部状态栏插槽：所有布局下常驻的位置与状态信息
status: Done
priority: Medium
epic: epic-010-model-driven-admin-framework
created: 2026-12-01
updated: 2026-12-07
tags: [domain, admin-framework, admin-shell, layout, tri-framework, admin]
---

# 用户故事：AdminLayout 底部状态栏插槽

## 作为/我想要/以便

**作为** 要像 VS Code 那样在窗口底部常驻显示「当前分支、未推送项数、在线状态」的应用开发者
**我想要** 三端 `AdminLayout` 提供一条底部状态栏，左右各一个扩展位，在所有布局模式、内容最大化与窄屏下都显示
**以便** 位置与状态信息常驻可见，不再挤在顶栏里

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 23（不验证；三端对称，非阻塞）。来源是 Admin 的 [D-26](../../../rxdb-admin-template/requirements/decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 第 4 项（2026-12-01）。

## Admin 踩到的症状

Admin 进入工作台后顶栏右侧有约 14 个控件。D-26 把分支芯片、「未推送 n 项，只存在于此设备」、在线状态与上次检查时间移到底部常驻，顶栏只留全局入口。平台现有的页脚（[footer.tsx](../../../packages/rxdb-admin-react/src/layout/footer.tsx)）只放版权与备案号，默认关闭（`footer.enable: false`），在内容最大化时隐藏（交付时还有 full-content 布局，2026-12-11 去掉了；[layout-state.ts](../../../packages/rxdb-admin/src/layout/layout-state.ts) 的 `showFooter`），不能承载必须常驻的位置信息。

## 平台交付前 Admin 的做法

分支芯片与状态标识留在顶栏（[ADMIN-US-227](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)、[ADMIN-US-249](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md)），不做替代实现；平台交付后改挂状态栏，部件本身不变。

## 范围边界

### In Scope

- 三端 `AdminLayout` 新增底部状态栏与左右两个扩展位，入参名三端一致；没有传入任何内容时不渲染状态栏，不占高度。
- 状态栏在 [US-531](US-531-admin-shell-layout-tabbar.md) 的三种布局（2026-12-11 去掉了原先的第四种全屏内容）、内容最大化与窄屏下都显示；与页脚同时开启时，状态栏在页脚之下、贴住窗口底边。
- 内容区高度扣除状态栏，滚动内容不被遮住；窄屏时左右两侧放不下的部分按文档写明的规则收起。
- 状态栏是一个有可访问名称的 landmark，键盘顺序与读屏顺序跟随视觉顺序。

### Out of Scope

- 页脚（版权与备案号）的位置、开关与偏好项不变。
- 状态栏的偏好项（隐藏、调整高度）不做：放进来的是常驻位置信息，用户不能关掉。

## 验收标准

| #   | 前置条件                                          | 操作                           | 预期结果                                                                                               | 状态 |
| --- | ------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 三端 `AdminLayout`，左右扩展位各传入一段内容      | 渲染外壳                       | 状态栏贴住窗口底边，左侧内容靠左、右侧内容靠右；不传任何内容时不渲染状态栏                             | ✅   |
| 2   | 三种布局模式、内容最大化、窄屏（不大于 768 像素） | 逐一切换                       | 状态栏每一种都显示；内容区高度扣除状态栏，滚到底时最后一行不被遮住；窄屏按文档规则收起，不出现横向滚动 | ✅   |
| 3   | 页脚开启（版权与备案号）                          | 渲染外壳                       | 页脚在内容之后，状态栏在页脚之下贴住底边；两者不重叠                                                   | ✅   |
| 4   | 键盘与读屏                                        | Tab 遍历整个外壳，读屏浏览地标 | 焦点顺序与视觉顺序一致；状态栏是带可访问名称的地标；axe 零违规                                         | ✅   |
| 5   | Angular / React / Vue                             | 跑同名同断言的用例             | 三端结论一致，入参名一致                                                                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：见下方「验收证据」。

## 技术笔记

- **显示判定在核心**：[`deriveLayout`](../../../packages/rxdb-admin/src/layout/layout-state.ts) 的输入多了 `hasStatusBar`，输出 `showStatusBar` 只取决于它，不看页脚、内容最大化、布局模式与窄屏——用户关不掉状态栏，所以没有偏好项。`hasStatusBar` 由状态栏组件按左右扩展位是否有内容经 [`ShellUi.setHasStatusBar`](../../../packages/rxdb-admin/src/layout/ui-state.ts) 同步，三端都不在组件里各自判断「显示不显示」。
- **扩展位有没有内容**：React 看 `statusBarStart` / `statusBarEnd` 是不是空节点（`null`、布尔值、空字符串、空数组不算）；Vue 看有没有提供对应插槽；Angular 的 `<ng-content>` 投影内容无法在模板里探测，没有渲染状态栏时扩展位内容先投影到一个隐藏的暂存容器，每轮渲染之后检查容器里有没有元素再同步给外壳（实现见 `AdminStatusBarComponent` 的 TSDoc）。三端语义一致：传入了就算有，条件显示由应用在传入处决定。
- **位置与宽度**：状态栏是内容列（`#layout-container`）的最后一个子元素，在页脚之后，内容区是 `flex: 1 1 auto`，高度自动扣除状态栏；`header-sidebar-nav` 的网格里状态栏落在第 5 行并横跨整个窗口，侧栏（`2 / -1`）止于它之上。宽度规则是「与顶栏同宽」：顶栏横跨窗口的布局里它也横跨，侧栏导航布局里它在内容列、侧栏仍占满高度。
- **窄屏收起规则**（写进三个绑定包 README 与[三端用法](../../../website/docs/admin-shell/frameworks.md)的「底部状态栏」）：始终单行，不换行、不出现横向滚动条；左右两侧各是 `min-width: 0` 的弹性容器，空间不足时先收缩右侧（从右往左被裁掉，直到整侧收起），左侧保持自身宽度、至多占满整行；窄屏收紧左右留白与间距；要省略号的文字由应用自己加 `truncate`。横向用 `overflow-x: clip`、纵向保持可见，键盘焦点环不会被截掉。
- **地标**：`<section role="region">` + `aria-label`，名称取自外壳文案 `layout.statusBar`（「状态栏」/ "Status bar"），随语言切换；不用 `role="status"`，避免把常驻信息变成实时播报区。

## 实现文件

- `packages/rxdb-admin/src/layout/layout-state.ts`、`ui-state.ts`、`src/shell/create.ts` —— 状态栏的显示判定（不随页脚与最大化隐藏）与「是否有内容」的同步入口。
- `packages/rxdb-admin/src/i18n/zh-hans.ts`、`en.ts` —— 地标名称 `layout.statusBar`。
- `packages/rxdb-admin/admin.css` —— `.admin-status-bar*` 样式、`--admin-status-bar-height`、`header-sidebar-nav` 网格第 5 行、材质主题卡片、窄屏收紧。
- `packages/rxdb-admin-react/src/layout/status-bar.tsx`、`admin-layout.tsx` —— `StatusBar` 与入参 `statusBarStart` / `statusBarEnd`。
- `packages/rxdb-admin-angular/src/layout/status-bar.component.ts`、`status-bar.component.html`、`admin-layout.component.html` —— `AdminStatusBarComponent` 与投影 `[statusBarStart]` / `[statusBarEnd]`。
- `packages/rxdb-admin-vue/src/layout/status-bar.vue`、`admin-layout.vue` —— `StatusBar` 与插槽 `status-bar-start` / `status-bar-end`。
- 三个绑定包的 README 与 `website/docs/admin-shell/frameworks.md` —— 入参、位置与宽度规则、窄屏收起规则、无障碍。

## 验收证据

复验命令（仓库根目录，Node 26）：

```bash
pnpm nx test rxdb-admin
pnpm nx test rxdb-admin-react
pnpm nx test rxdb-admin-vue
pnpm nx test rxdb-admin-angular
```

三端用例在各自 `layout.spec` 的「状态栏」用例组里，标题一一对应（个别框架特有的用例除外）：[React](../../../packages/rxdb-admin-react/src/__tests__/layout.spec.tsx)、[Vue](../../../packages/rxdb-admin-vue/src/__tests__/layout.spec.ts)、[Angular](../../../packages/rxdb-admin-angular/src/__tests__/layout.spec.ts)；核心判定在[布局推导](../../../packages/rxdb-admin/src/__tests__/layout/layout-state.spec.ts)的「状态栏」用例组与[外壳](../../../packages/rxdb-admin/src/__tests__/shell/shell.spec.ts)的派生状态。

三端浏览器分别以中文和英文运行 [status-bar.spec.ts](../../../rxdb-admin-template/packages/collaboration/e2e/shell/status-bar.spec.ts)。

```bash
pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- e2e/shell/status-bar.spec.ts
```

- AC#1：单测覆盖双侧、单侧、空插槽与内容动态装卸。浏览器测量状态栏贴住底边、分支芯片在左、同步状态与上次检查时间在右。
- AC#2：同一概览页逐个切换三种布局（交付时是四种，后来去掉了全屏内容）并核对实际布局。短窗口和窄屏中滚到最后一个操作，该操作完整可见且位于状态栏上方，页面无横向滚动。另验内容最大化时状态栏仍贴底，窄屏只显示分支名且保留完整可访问名称。
- AC#3：同时开启固定页脚、版权与备案号，测量内容区、页脚和状态栏依次排列且互不重叠。内容最大化时页脚隐藏，状态栏仍在。
- AC#4：从内容区最后一个操作用 Tab 经过版权和备案链接到分支芯片，再用 Shift+Tab 回到备案链接。无障碍树含本地化的状态栏地标，状态栏的 axe 扫描通过。
- AC#5：三端运行同一份浏览器用例。绑定单测覆盖 `statusBarStart` / `statusBarEnd`、`status-bar-start` / `status-bar-end`、`[statusBarStart]` / `[statusBarEnd]` 的对应语义。
