---
id: US-549
title: 三端 Admin 外壳的菜单、锁屏、命令面板、偏好抽屉与设置控件换成 ui-sdk
status: Done
priority: Medium
epic: epic-010-model-driven-admin-framework
created: 2026-12-11
updated: 2026-12-18
tags: [domain, admin-framework, rx-admin, ui-sdk, menu, dialog, drawer, command, tri-framework]
---

# 用户故事：Admin 外壳换成 ui-sdk

## 作为/我想要/以便

**作为** 使用 Admin 外壳的成员
**我想要** 顶栏的语言与时区菜单、页签右键菜单、锁屏、命令面板、偏好抽屉和设置控件都有一致的键盘操作、焦点归还与读屏语义；Angular / React / Vue 三端行为一致
**以便** 不再依赖 daisyUI 纯 CSS 的焦点下拉与各端手写的键盘处理，也不再有三端各写一份的 `<dialog>` 同步代码

## 现状

1. **菜单靠 CSS 焦点下拉。** 语言、时区菜单是 daisyUI `dropdown`，选完要手动 `blur()` 才收起；页签右键菜单手写了焦点移动、方向键、Esc、点外部与窗口失焦的关闭。
2. **模态层各写各的。** 锁屏、命令面板、偏好抽屉在三端各自用原生 `<dialog>` 加 `useModalDialog` / `AdminModalDirective` 同步开关，Esc 与 `cancel`/`close` 的先后要靠一段「尾声」逻辑兜住。
3. **设置控件是原生的。** 偏好抽屉里的下拉、取色、复选框，锁屏的密码框与按钮，顶栏和页签上的图标按钮仍是原生元素加 daisyUI 类。

## 决定

- 视觉沿用 daisyUI：在模板里用 daisyUI 与 Tailwind `data-[…]` 类，不引入 ui-sdk 的 `web.css`（与 US-548 一致）。三端共用同一组菜单类名常量（各端 `menu-styles.ts`）。
- 命令面板的筛选、分组、最近使用与异步来源仍由 `shell.palette` 模型负责，ui-sdk Command 只管高亮、方向键、输入法组合与回车，筛选关掉（`filter=false`）。
- 侧栏菜单树保持 `<details>/<summary>`：它是 daisyUI 菜单里受控的折叠，换了没有收益。

## 范围边界

### In Scope

- 语言、时区、页签右键菜单、页签历史下拉：ui-sdk Menu（单选组、分组、锚点定位、Esc / 点外部 / 窗口失焦关闭，焦点归还）。
- 锁屏：Dialog（`dismissible=false`，Esc 与点背景都不关）、PasswordInput（带显示 / 隐藏）、Button。
- 命令面板：Dialog + Command。
- 偏好抽屉：Drawer；页签用 Tabs（方向键切页签）；Select、ColorPicker、Switch、Input、Textarea、Button。
- 顶栏、侧栏、顶栏部件、部件列表、页签关闭等图标与文字按钮：Button。
- 删除不再被引用的 `use-dialog.ts` / `AdminModalDirective` 与对应样式。

### Out of Scope

- 侧栏菜单树的 `<details>/<summary>`，以及 ui-sdk 部件自带的 render 槽里的原生 `<button>`。
- Angular 里 ui-sdk 以 `uiX` 指令挂在原生元素上的写法本来就是原生元素。
- 外壳在完整应用里的 e2e 与 axe 复跑（见验收标准 AC#8）。

## 验收标准

| #   | 前置条件                                       | 操作                                                                                  | 预期结果                                                                                                                                                           | 状态 |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 三端，可用语言不少于两种                       | 点语言按钮，选一种语言                                                                | 按钮打开 ui-sdk 菜单，列出可用语言并标出当前项；选定后写入偏好、菜单收起、文案切换；Esc 关闭并把焦点还给按钮；只有一种语言时不渲染                                 | ✅   |
| 2   | 三端，时区菜单                                 | 打开时区菜单，选一个时区、选「跟随浏览器」                                            | 菜单分地理区域成组（组有名称）、各项带当前时间与偏移；写入偏好；组与单选组的 `aria-labelledby` 都指向存在的元素；每 30 秒刷新各地时间                              | ✅   |
| 3   | 三端，页签右键菜单                             | 右键页签、按 ContextMenu 键或 Shift+F10                                               | 菜单锚在点击处，九项（关闭最大化后八项）；停用项保持可聚焦并带 `aria-disabled`；方向键移动高亮，Esc 与点外部关闭；滚动页签栏关闭菜单；`data-testid` 不变           | ✅   |
| 4   | 三端，锁屏                                     | 锁定；Esc；输入错误与正确的密码；设置密码；忘记密码并重置                             | 模态层遮住界面，Esc 与点背景都不关；错误提示用 `role=alert`；解锁后收起；未设置密码先要求设置；重置前有确认；密码框有显示 / 隐藏开关，名称与 `aria-pressed` 随状态 | ✅   |
| 5   | 三端，命令面板                                 | 快捷键打开，输入、方向键、回车、Esc；输入法组合中按回车                               | 模型仍是筛选与分组的唯一来源；方向键高亮并循环，回车执行高亮项，组合输入中的回车不执行，Esc 关闭；空、加载中、部分来源失败各有提示；`admin-palette*` 标识不变      | ✅   |
| 6   | 三端，偏好抽屉                                 | 打开抽屉；改下拉、取色、开关、文本与数字；窄屏下打开                                  | 宽屏停靠面板，窄屏是 ui-sdk Drawer（模态，Esc 与点背景关闭）；页签方向键切换；下拉用 Select，取色用 ColorPicker，开关用 Switch；`pref-*` 标识不变                  | ✅   |
| 7   | 三端各一套同名同断言的组件用例                 | 跑 `rx-admin-{react,angular,vue}` 的 test、lint、typecheck、build                     | 全部通过，覆盖率阈值满足；三端不再有 `<dialog>` 同步代码，源码里剩下的原生控件只有 Out of Scope 列出的                                                             | ✅   |
| 8   | 三端演示应用，完整栈（OTP 登录、协作命令服务） | 复跑 `admin-shell.spec.ts`、`admin-shell.a11y.spec.ts` 与偏好、锁屏、命令面板相关用例 | 全部通过；axe 对锁屏、命令面板、抽屉、打开的菜单零违规；开关改为 `role=switch` 后 Angular / Vue 的 `check()` / `uncheck()` 用例仍通过                              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1、AC#2、AC#3：三端 `rx-admin-{react,angular,vue}/src/__tests__/widgets-context.spec.*` 与 `tabbar.spec.*`（先打开触发按钮再在文档里取 `menuitemradio`，停用项取 `aria-disabled`，键盘用例看 `data-highlighted`，另有悬空 `aria-labelledby` 守卫）。复验：`pnpm nx test rx-admin-react`、`pnpm nx test rx-admin-angular`、`pnpm nx test rx-admin-vue`。
- AC#4、AC#5：三端 `palette-lock.spec.*`。
- AC#6：三端 `preferences-drawer.spec.*`。
- AC#7：`pnpm nx run-many -t lint typecheck build --projects=rx-admin,rx-admin-react,rx-admin-angular,rx-admin-vue --parallel=1`。
- AC#8：完整栈（一次性 Supabase 栈、OTP 登录、协作命令服务）上三端复跑 `rx-admin-template/packages/collaboration/e2e/` 的 `app/admin-shell.spec.ts`、`app/admin-shell.a11y.spec.ts`、`shell/preferences-dock.spec.ts` 与 `shell/header-widgets.spec.ts`（react / angular / vue 及双语项目）。axe 覆盖锁屏的设置密码与解锁两种界面、命令面板、偏好抽屉的五个页签，以及打开的语言菜单、时区菜单与页签右键菜单（后三条是本故事补的走查）；偏好里的开关是 `role=switch`，水印、页脚、灰色模式、快捷键总开关与单条停用这几条用 `check()` / `uncheck()` 的用例三端照常通过。复跑中 React 端命令面板的 axe 偶发报对比度违规：共用的 `settleAnimations` 在 ui-sdk 移除 `data-starting-style` 之前就放行（入场过渡那时还没开始，`getAnimations()` 里没有它），扫到透明度近 0 的面板；两份助手（`e2e/app/app-support.ts`、`e2e/support/editor.ts`）改为先等属性移除，之后各 a11y 用例三端通过、三端比对一致。复验：`ADMIN_E2E_PARITY_FULLFLOW=optional pnpm nx run rx-admin-template-fullstack-e2e:e2e -- e2e/app/admin-shell.spec.ts e2e/app/admin-shell.a11y.spec.ts e2e/shell/preferences-dock.spec.ts e2e/shell/header-widgets.spec.ts`。

## 技术笔记

- ui-sdk 的分组标签放进单选组时，各组标签共用同一个 id：时区菜单的区域分组改用 `aria-label` 加 `aria-hidden` 的可见标题，单选组自己带 `aria-label`。
- 菜单项是 `div role=menuitem`，不是原生按钮：停用项用 `aria-disabled`，保持可聚焦。
- 关闭的锁屏、命令面板、抽屉不渲染内容，不再有隐藏的 `<dialog>`。
- Angular 的 `uiX` 指令挂在原生元素上；弹层内容会被搬出组件宿主，命令面板的 Esc 处理因此挂在文档上。

## 实现文件

- `packages/rx-admin-{react,angular,vue}/src/` — 外壳三端实现（`widgets/`、`tabbar/`、`lock/`、`palette/`、`preferences/`、`menu-styles.ts`）。
- `packages/rx-admin/admin.css` — 删除不再被引用的样式，新增模态层与抽屉的共用样式。

## References

- US-548（输入控件换成 ui-sdk，视觉与不引入 `web.css` 的决定沿用）
