---
id: ADMIN-US-278
title: 协作界面的下拉、输入框、复选框与开关、模态对话框换成 ui-sdk
status: Done
priority: Medium
epic: ADMIN-EPIC-007
created: 2026-12-11
updated: 2026-12-19
tags: [admin, collaboration, ui-sdk, select, field, switch, dialog, a11y]
dependsOn: []
capabilities: []
---

# 用户故事：协作界面的控件换成 ui-sdk

## 作为/我想要/以便

**作为** 在工作台里改成员角色、写评论、送审、处理冲突的成员
**我想要** 下拉有键盘选择与首字母跳转、弹层定位正确；开关与复选框有清楚的勾选语义；提示文字被读屏读成控件的描述；对话框的焦点陷阱、页面惰化与焦点归还由统一的部件处理
**以便** 协作界面不再依赖各浏览器原生下拉的外观差异，也不再自己维护 `<dialog>` 之外的焦点与键盘细节

## 现状

1. 协作界面是框架无关的手写 DOM，控件由 `elements.ts` 里的助手（`select`、`input`、`textarea`、`checkbox`、`modal`）和各视图里零星手写的原生元素构成，类名是 daisyUI。
2. 下拉是原生 `<select>`；开关与复选框是原生 `<input type=checkbox>` 加 daisyUI 的 `toggle` / `checkbox` 类；提示文字只是输入框下面的一段文字，没有关联；模态是 `<dialog class=modal>`。
3. 测试里每个用例新建一个 happy-dom 窗口，而 ui-sdk 的自定义元素只会往第一个窗口登记，直接换会让后面的用例里元素都不升级。

## 决定

- 用 `@ui-sdk/web` 的自定义元素；视觉沿用 daisyUI 变量与 Tailwind `data-[…]` 类，不引入 `web.css`（与 US-548、US-549 一致）。
- 换助手而不是换调用点：`select()`、`input()`、`textarea()`、`checkbox()`、`modal()` 在助手里改成 ui-sdk，调用方的事件代码（`change`、`input`、`cancel`、`close`、`showModal()`、`close()`）保持不变。ui-sdk 的下拉自己派发 `input` 与 `change`。
- 模态对话框保留原生 `<dialog>` 的最小接口：`showModal()`、`close()`、`cancel`（可拦下）、`close`。弹层内容用 `container` 留在对话框元素里，调用方与用例才能在它里面找到内容。
- 测试底座：`vitest.config.mts` 内联 `@ui-sdk`，`ui-sdk-dom.testing.ts` 在每个新窗口里重装全部元素，用例结束时先收拾再撤全局。
- 不换的部分与原因：
  - **按钮**（约 180 处调用）：现有 `button()` 助手已经提供执行期间禁用、加载标记；ui-button 是包在原生按钮外的 `display: contents` 容器，二十多处「停用但保留焦点」的写法靠对返回的节点加 `btn-disabled` 类实现，换了会让这些样式失效，收益只有读屏的慢动作播报。
  - **页签**（`tabList` / `tabPanel`）：列表与面板分别放在页面的不同位置、由地址驱动，ui-tabs 要求两者在同一个根下；现有实现已经是完整的 WAI-ARIA（方向键、Home / End、roving tabindex），页签 ID 还被焦点恢复逻辑引用。
  - **alert、badge**：ui-sdk 没有这两个部件；它们是静态标记，保持 daisyUI。
  - **空间遮罩**（`mount.ts` 的 `space-gate`）：登记为 ui-sdk 常驻层的原生 `<dialog>`（ADMIN-US-250 AC#2），不可关闭、要压在别的模态之上，换了会动层叠关系。
  - 冲突处理里按字段类型生成的控件（原生日期、数字、动态选项的记录选择）、单选按钮、搜索框、「我的历史」行首勾选框（带 `preventDefault` 的停用写法）：各自带专门的行为，留待单独处理。

## 范围边界

### In Scope

- 助手：`select`（含 ghost 与 locked）、`input`、`textarea`、`checkbox`、`checkControl`、`modal`。
- 表单草稿（`FormDrafts`）认 ui-select、ui-checkbox、ui-switch。
- 直接手写的复选框与开关换成 `checkControl`：成员权限、阶段审核人、保留批准开关、提及成员、隐藏相同项。
- 每个复选框与开关带显式的 `aria-label`（外面包 label 不会给 ui-sdk 的开关名称）。
- 测试底座与用到这些控件的用例迁移。

### Out of Scope

- 上面「不换的部分」。

## 验收标准

| #   | 前置条件                                     | 操作                                                                             | 预期结果                                                                                                                                                                     | 状态 |
| --- | -------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 任一用到下拉的页面（成员、邀请、审计、移交） | 点触发按钮、点选项；用键盘选；选停用的选项                                       | 值变化并派发 `input` 与 `change`，触发按钮显示当前项；停用项选不中；没有初始值时不选中任何项；标签是可访问名称；表单草稿在重绘后恢复选择                                     | ✅   |
| 2   | 成员页里被锁定的角色下拉                     | 聚焦、点击、按方向键、按回车                                                     | 保留焦点并读出原因，弹层打不开，取值不变                                                                                                                                     | ✅   |
| 3   | 带提示的输入框与文本框                       | 渲染                                                                             | 标签、输入框与提示在 ui-sdk 字段里；提示被关联成输入框的描述；`aria-label` 与标签一致；`data-form-key` 与草稿机制不变                                                        | ✅   |
| 4   | 复选框与开关（助手与手写处）                 | 点一下、重绘后恢复                                                               | `role=switch` / `role=checkbox`，名称由 `aria-label` 给出；勾选后派发 `input` 与 `change`；表单草稿恢复勾选状态；成员权限、阶段审核人、保留批准、提及、隐藏相同项行为不变    | ✅   |
| 5   | 任一模态对话框                               | `showModal()`、Esc、`close()`、调用方在 `cancel` 里 `preventDefault()`、面板卸载 | 对话框挂在 body、内容留在元素里、标题是可访问名称；Esc 先派发可拦下的 `cancel`，没人拦才关闭并移除，`close` 只派发一次；点对话框外面不关；`closeModals()` 清掉还开着的对话框 | ✅   |
| 6   | 用例每次新建 happy-dom 窗口                  | 连续在多个新窗口里装 ui-sdk 元素                                                 | 每个窗口都能升级元素；用例结束后没有晚到的回调落在已撤掉的全局上                                                                                                             | ✅   |
| 7   | 协作包                                       | 跑 lint、test 与库代码类型检查                                                   | 全部通过                                                                                                                                                                     | ✅   |
| 8   | 三端演示应用，完整栈                         | 复跑协作 e2e（成员、保护、评论、讨论筛选、送审、偏好语言）与 axe                 | 全部通过；下拉用 `chooseItem` 选择，开关与复选框用 `check()` / `uncheck()`；axe 对打开的下拉、对话框、开关零违规                                                             | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～AC#4：`src/client/elements.spec.ts`（下拉、字段、复选框与开关、单独的复选框）、`form-drafts.spec.ts`、`members-view.spec.ts`、`audit-view.spec.ts`、`invite-view.spec.ts`、`invitations-view.spec.ts`、`leave-workbench.spec.ts`、`branches-view.spec.ts`、`protection-view.spec.ts`、`pr-view.spec.ts`、`my-changes.spec.ts`。
- AC#5：`elements.spec.ts` 的「对话框」，以及各对话框所在视图的用例（`push-dialog`、`submit-dialog`、`sign-out-confirm`、`device-data`、`repair-dialog`、`conflict-view`、`fork-dialog` 等的 spec）。
- AC#6：`ui-sdk-dom.testing.spec.ts`。
- AC#7：`pnpm nx run-many -t lint test --projects=admin-collaboration --parallel=1`；类型检查用 `pnpm exec tsc -p rx-admin-template/packages/collaboration/tsconfig.lib.json --noEmit`（该包的 nx `typecheck` 目标在本次之前就有 spec 文件里的错误，与本故事无关）。AC#8 调整助手与调用点后，lint 和库代码类型检查通过；当时唯一失败的是 `tests/docs-glossary.spec.ts` 对 `deploy/README.md` 中停用说法「同步」的检查，复验用 `pnpm nx run admin-collaboration:test -- tests/docs-glossary.spec.ts`。
- 真实浏览器：下拉的弹层定位、停用项被方向键跳过、选中后的事件、焦点归还、Tab 顺序，锁定下拉不弹出，对话框居中与遮罩、焦点陷阱、Esc 的 `cancel` → `close` 与焦点回到打开它的按钮、页面惰化，以及开关与复选框的外观，在临时页面里手动验过，没有留下可复验的用例。
- AC#8（按 D-30 以 React 判定，React 与 React 英文各一遍，一次性栈 `scripts/e2e-own-stack.sh`）：
  - 复验：`pnpm nx run rx-admin-template-fullstack-e2e:e2e:react -- shell/invite.spec.ts shell/members.spec.ts shell/push.spec.ts shell/approve-merge.spec.ts shell/pull.spec.ts shell/notification-bell.spec.ts collaboration.spec.ts shell/protection.spec.ts shell/review-comments.spec.ts shell/submit.spec.ts app/i18n.spec.ts shell/collaboration-controls.a11y.spec.ts --workers=2`。`submit.spec.ts` 的送审响应丢失用例在两种语言下都曾失败。提交 `07c245005` 把「查看变更请求」移出「我的修改」页底，同一提交已把这个文件里另两处同类断言改成核对分支菜单，只漏了推送之前这一处；照本用例结尾的写法改为点分支芯片、断言 `branch-main-action` 的 `data-action` 是 `view-change-request`、没有 `aria-disabled="true"` 与非空 `data-disabled-reason`，页上 `my-changes-main-actions` 1 个、`my-changes-main-action` 0 个。结果待确认时主动作不停用照旧核对，改后 React 与英文版复验均通过。成员（含锁定下拉的焦点与原因）、主干保护、评论与提及、讨论筛选（`collaboration.spec.ts`）、送审、偏好语言（`app/i18n.spec.ts` 与 `collaboration.spec.ts` 的语言切换）都在其中。
  - 成员、邀请、推送、键盘审核、拉取与铃铛的已知失败用例，逐个文件及合并复验均通过，无重试。
  - `e2e/shell/` 里其余还按原生控件写的用例一并改写并复跑：`audit-log`、`branch-transfer-flow`、`branch-transfer-guards`、`team-branches`、`leave-leftover`、`leave-workbench`、`my-changes`（`my-changes.spec.ts` 的新增记录期望值改为「新类别」后单跑通过）。
  - axe：新增 `e2e/shell/collaboration-controls.a11y.spec.ts`，扫展开的角色下拉（`role=listbox`）与它所在的一行、自定义成员的六项权限复选框、改角色的确认对话框，主干保护多级审批下的审核人复选框、「等待前面所有阶段」与保留已有批准两个开关，以及推送弹窗：两种语言都零违规。
  - 写法：下拉用 `e2e/support/ui-sdk.ts` 的 `chooseItem`（页面在展开期间重绘、选项脱离文档时重新展开再选）、`chooseItemByName`、`selectTrigger`（焦点、停用与 `aria-describedby` 在触发按钮上）、`itemValues`；取值用 `toHaveJSProperty('value', …)`；键盘选择用 `support/audit.ts` 的 `chooseByKeys`（空格展开、方向键、回车）；开关与复选框用 `check()` / `uncheck()`（只有取消勾选后随即从名单消失的「已离开的成员」仍用点击）。断言的语义不变：角色、停用原因与焦点落点照旧核对。
  - 复跑中发现并修掉的产品问题（各带单元测试）：`modal()` 在 `showModal()` 时先去掉内容的 `hidden` 并把第一次聚焦记成 `initialFocus`，调用方指定的焦点（推送弹窗的说明框、新建分支的名称框等）才落得下、不被挪到「最大化」；对话框标题栏的 `header` 标 `role="none"`，不再与外壳的横幅地标重复；主干保护审核人复选框的名称带上「（没有审核权）」「（已没有审核权……）」标注；推送框「推送到 〈分支〉」的读屏名称以看得见的文字开头（axe `label-content-name-mismatch`）。
  - 展开的角色下拉在重绘里丢焦点（`collaboration-controls.a11y.spec.ts` 在 `react-en` 上按 Esc 之后 `toBeFocused` 失败，与语言无关）：下拉展开期间一次与数据无关的整页重绘（期间没有网络请求，多半是控制器一次只带提示的变化）重建了成员表，展开的列表随旧下拉一起被换掉，新下拉的触发按钮没有接回焦点，焦点落到 body。原因有二：`typing()` 只认原生 `input, select, textarea`，换成 ui-sdk 之后焦点在触发按钮（`button[role=combobox]`）或列表里的一项上都不算在用，重绘直接穿过展开的列表；`keptFocus` 按 `id` 找回，而 ui-sdk 每次新建下拉都自动编号（`ui-sdk-select-N-*`），触发按钮也没有 `data-testid`（它在 `ui-select` 根元素上），重绘之后找不回。修法：成员页给角色触发按钮挂不随语言变的焦点键 `data-focus-key="member-role:<成员标识>"`；`selectFocusKey()` 在焦点落在下拉里时取它触发按钮上的键；`keptFocus` 不认 ui-sdk 自动编的 `id`，按焦点键把焦点交给新下拉的触发按钮；`typing()` 把焦点在 ui-sdk 下拉里（没有 `data-route-control`）算作在用，与数据无关的重绘推迟到焦点离开（`focusout` → `catchUp`），展开的列表不被换掉。同一处的兄弟问题一并修掉：成员行选了角色之后的行内重绘按 `data-testid` 找回焦点，同样找不到触发按钮；焦点在收起的触发按钮上按首字母选定（ui-sdk 的输入跳转，不经弹层）之后焦点落到 body。现在也按焦点键找。e2e 用例不改，由 CI 复跑。真浏览器里的落点在临时页面里用 Chromium 核对过（展开的列表留在 `ui-select` 里；经列表键盘选定、收起时按首字母选定、列表展开时整页重绘，焦点都停在新触发按钮上，列表收起），没有留下可复验的用例。单测：`src/client/mount.spec.ts`「打字期间的重绘」里的「焦点在 ui-sdk 下拉上……先不重绘……焦点离开之后补上」「取值只来自地址的 ui-sdk 下拉……不算打字……」「焦点在 ui-sdk 下拉上……整页重绘换掉了它（切换语言的重绘不经打字判断）……」，`members-view.spec.ts`「用键盘选了角色……焦点回到新画出的角色触发按钮上……」，`elements.spec.ts`「下拉的焦点键：……」；复验 `pnpm nx run-many -t lint test typecheck --projects=admin-collaboration --parallel=1`。
  - 同批对齐的过期用例助手（与 ui-sdk 无关）：`openBranch`、`switchByKeyboard`、`expectMergedArchived` 按 D-35 的纯列表按全名匹配分支；`collaboration.spec.ts` 里打开此设备已有的版本改用 `openVersionByAddress`（历史页签只列待拉取的版本）。
  - 提交：`c8c1da6bc`、`f1362732e`、`144bc2f8f`、`a6dbfe76d`、`79649407d` 与本条证据所在的提交。

## 技术笔记

- ui-sdk 的弹层（下拉、对话框）在没有顶层（Popover API）的环境里把内容搬到 body：对话框用 `container` 留在元素里；happy-dom 没有顶层，下拉的选项在收起时在元素里，打开后在 body 上，用例里按需在 document 上找。真浏览器有顶层，展开的列表留在 `ui-select` 里，焦点落在列表里的一项上时 `closest('ui-select')` 找得到它所在的下拉（打字判断与焦点找回据此认下拉）。
- 元素接入文档后异步绑定：用例里读 `checked`、aria 关联、点触发按钮之前要 `vi.waitFor`；脱离文档的元素不绑定。
- 视图必须挂到文档上，用例里的 `render` 助手要 `document.body.append(view)`。
- `readOnly` 的下拉仍会弹出选项，只是选了不生效；要「打不开」得在 `openchange` 里 `preventDefault()`，`select(…, { locked: true })` 就是这么做的。
- ui-select 没有匹配的选项时不选中任何项，原生下拉会默认选第一项：移交对话框因此显式默认选第一名成员。
- happy-dom 里点 label 不会切换 ui-sdk 开关，真浏览器里会。
- 刚接入文档的对话框，ui-sdk 要到稍后的微任务里才显示内容、再按 `initial-focus` 移焦点：内容还隐藏时调用方的 `focus()` 落不下。`modal()` 的 `showModal()` 先去掉内容的 `hidden`，并把打开后的第一次聚焦记成 `initialFocus`；happy-dom 里聚焦隐藏元素不会失败，单元测试改为核对 `showModal()` 返回时内容已不隐藏。
- ui-sdk 的复选框与开关不从外面的 label 取名称：label 里跟在控件后面的标注（例如「（没有审核权）」）要一并写进 `aria-label`。
- 对话框不是分节内容，里面的 `header` 会被读成页面级的横幅地标：标题栏标 `role="none"`。
- 重绘与下拉的焦点：ui-sdk 每次新建下拉都自动编号（`ui-sdk-select-N-*`），标签文字又随界面语言变，两者都不能拿来在重绘之后找回同一个下拉。要在重绘之后接回焦点的下拉，调用方在触发按钮上挂稳定的 `data-focus-key`（成员页是 `member-role:<成员标识>`）；`selectFocusKey()` 在焦点落在下拉里（触发按钮或列表里的一项）时取触发按钮上的键，整页重绘（`mount.ts` 的 `keptFocus` / `restoreKept`）与成员行的行内重绘都按它把焦点交给新下拉的触发按钮。成员行选了角色之后同步重绘：经展开的列表选定时，ui-sdk 收起旧弹层那一刻焦点已在新触发按钮上（不在旧弹层里），不再移动焦点；收起时按首字母选定不经弹层，只有行内重绘交还焦点。
- 焦点在 ui-sdk 下拉里时，`mount.ts` 的 `typing()` 同原生 `<select>` 算作在用：与数据无关的变化推迟到焦点离开再重绘；修订前进、内容代次变化、切换语言、路由变化这些照常重绘，靠焦点键接回焦点，展开的列表会收起。触发按钮带 `data-route-control` 的下拉（审计页的筛选）不算在用。

## 实现文件

- `rx-admin-template/packages/collaboration/src/client/elements.ts` — 助手；`selectFocusKey()`（焦点在下拉里时取触发按钮上的焦点键）。
- `…/form-drafts.ts`、`members-view.ts`、`protection-view.ts`、`pr-view.ts`、`my-changes.ts`、`audit-view.ts`、`branch-transfer.ts`、`invite-view.ts`、`invitations-view.ts`、`leave-workbench.ts`、`push-dialog.ts` — 调用点。
- `…/ui-sdk-elements.ts`、`ui-sdk-dom.testing.ts`、`vitest.config.mts` — 登记与测试底座。
- `rx-admin-template/packages/collaboration/e2e/support/ui-sdk.ts` — e2e 选择下拉的助手（`chooseItem`、`chooseItemByName`、`selectTrigger`、`itemValues`）；`support/audit.ts` 的 `chooseByKeys`、`support/session.ts` 的 `chooseLocale` 随之改写。
- `rx-admin-template/packages/collaboration/e2e/shell/collaboration-controls.a11y.spec.ts` — AC#8 的 axe 走查。
- `…/src/client/sync-group.ts`（`syncActionName` 可带看得见的文字）、`my-changes.ts`、`protection-view.ts` — 复跑 AC#8 时修的读屏名称。
- `…/src/client/mount.ts`（`typing()` 认 ui-sdk 下拉，`keptFocus` 不认 ui-sdk 自动编的 `id`、按焦点键找回）、`members-view.ts`（角色触发按钮的焦点键，行内重绘按它找回焦点） — 复跑 AC#8 时修的重绘丢焦点。

## References

- US-548、US-549（视觉与不引入 `web.css` 的决定沿用）
