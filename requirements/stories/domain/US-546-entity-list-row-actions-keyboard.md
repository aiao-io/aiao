---
id: US-546
title: EntityList 行内操作的键盘入口：只用键盘定位记录、打开详情、删除，焦点回到原来那一行
status: Done
priority: Medium
epic: epic-010-model-driven-admin-framework
created: 2026-12-06
updated: 2026-12-07
tags: [domain, admin-framework, rxdb-model, entity-list, accessibility, tri-framework, admin]
---

# 用户故事：EntityList 行内操作的键盘入口

## 作为/我想要/以便

**作为** 把三端 `EntityList` 放进页面、要让只读成员与审核者也能只用键盘查看记录的应用开发者（Admin 共享工作台）
**我想要** 只用键盘在列表里定位一条记录、打开它的详情（只读成员与审核者以查看方式打开），关闭后焦点回到原来那一行；有删除权时删除也能用键盘到达；读屏读得出行与可用的操作；Angular / React / Vue 同名同断言
**以便** 没有指针设备的成员不会被挡在记录详情之外，行内操作不再是只能用鼠标点的画布图标

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 25「EntityList 行内操作的键盘入口」（不验证，评审后追加；三端对称）。来源是 [ADMIN-US-238](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-238-team-space-entity-pages.md) AC#3 的验收记录，以及 [需求深度评审](../../../rxdb-admin-template/requirements/plans/requirements-review-2026-12-06.md)里「只读详情的键盘入口是实际阻塞，没有进入依赖治理」一节：评审时根需求里没有对应故事，238 的平台能力引用里也没有这一前置。产品已定记为平台缺口、不在产品侧做替代实现。

## Admin 踩到的症状

ADMIN-US-238 AC#3 的验收记录：只读成员与审核者用键盘走一遍实体页，Tab 经过的控件里走得到筛选，没有新增与删除入口，也能以查看方式打开详情——但只限指针。列表是画布，行内的「查看」「删除」是画布里的图标（`view-action`、`delete-action`），只能用指针点，键盘走不到。结果是只用键盘的只读成员与审核者打不开任何一条记录的详情；能 Tab 到筛选器代替不了这一点。

## 平台交付前 Admin 的做法

没有替代：产品不在本仓库另写一份列表，也不在页面上加绕过画布的「查看」按钮。ADMIN-US-238 AC#3 保持未转通过，写明还差只用键盘打开详情。「只读成员与审核者只用键盘」同时是 Admin「共享工作台切换验收」里替换旧协作入口发布的一行，缺这条证据就不放行那次发布。

## 现状

1. **行内操作是画布图标。** [`makeViewIcons()` 与 `makeDeleteIcons()`](../../../packages/rxdb-model/src/entity-table/columns/column-utils.ts) 给每行生成 SVG 图标，名字是 `view-action`、`delete-action`，只设了 `cursor: 'pointer'` 与悬停样式。
2. **只有指针事件接得到它们。** React [`EntityTable`](../../../packages/rxdb-model-react/src/entity-table/entity-table.tsx) 监听 VTable 的 `icon_click`，删除图标走 `onRowDeleted`，其余走 `onIconClicked`；[`EntityList`](../../../packages/rxdb-model-react/src/entity-list/entity-list.tsx) 的 `onIconClicked` 在 `view-action` 时打开详情对话框（`record['_readonly'] === true` 时以 `view` 方式，否则 `edit`），在 `delete-action` 时打开删除确认。Angular、Vue 同构。
3. **键盘只管几件固定的事。** [`handleTableKeydown()`](../../../packages/rxdb-model/src/entity-table/vtable/table-keyboard.ts) 处理复制、粘贴、Delete 或 Backspace 清除选中的单元格、Enter 或 Space 切换布尔单元格；没有一个键打开详情或删除整行。Delete 与 Backspace 已被「清除选中单元格」占用。
4. **没有给读屏的行结构。** 键盘焦点落在 VTable 放进容器的透明输入框 `input.table-focus-control` 上，包装层只给它补了可读名（[`labelTableFocusControl()`](../../../packages/rxdb-model/src/entity-table/vtable/focus-control-label.ts)，为了过 axe 的 `label` 规则）；它不反映当前行与行内操作，读屏只念这个输入框的名字。其余 DOM 只有承载画布的容器、空态的 `role='status'` 与单元格提示的 `role='tooltip'`，VTable 的源码里也没有输出 `aria-*` 与 `role`：行、行内操作与当前行对读屏都不存在。

## 范围边界

### In Scope

- 只用键盘在列表里逐行定位记录，当前行有可见的焦点指示，Tab 能离开列表（没有键盘陷阱）。
- 键盘打开当前行的详情：只读成员与审核者（行带 `_readonly`）以查看方式打开，与指针点「查看」图标打开的是同一个对话框。
- 关闭详情之后焦点回到原来那一行；列表在对话框打开期间重排或分批加载之后，仍回到同一条记录所在的行。
- 有删除权时删除也能用键盘到达，走与指针删除同一个确认弹层；没有删除权的成员，键盘与读屏都找不到删除入口。
- 读屏能读出每一行（位置与主要字段）与行内操作的名称，中文与英文各一套词条；axe 零违规。
- 三端同名同断言，入参名与 API 一致。
- 做法实现前先定，AC 只描述可观察的行为：在画布之外叠一层与可见行同步的无障碍 DOM（滚动、排序、筛选与分批加载时同步），或给画布本身加行级键盘模型与对应的 ARIA 语义。

### Out of Scope

- 单元格内编辑、复制粘贴、Delete 清除单元格、Enter 或 Space 切换布尔值的键盘行为：已有，本故事不改，也不得被新的键盘入口抢占。
- 列头排序、列设置、行拖拽排序与批量选择的键盘入口：不在本故事，需要时另立。
- 外部只读入参、撤销开关与行装饰位：[US-542](US-542-entity-list-external-readonly-undo-row-decoration.md)。
- 详情对话框与表单内部的可访问性：不改，只验证对话框能被键盘打开与关闭、焦点回位。
- 产品侧的任何替代实现：产品已定不做。

## 验收标准

| #   | 前置条件                                                                    | 操作                                                                                                                    | 预期结果                                                                                                                                                                                           | 状态 |
| --- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 三端 `EntityList`，有若干行，行数超过一屏、需要分批加载；有编辑权的成员     | 只用键盘：Tab 进入列表，用约定的行间移动键逐行向下、向上移动，一直移到已加载区域的末尾                                  | 每按一次，当前行落在相邻的一条记录上，当前行有可见的焦点指示；移到已加载区域的末尾时再按会触发分批加载并移到新行；Tab 能离开列表，焦点不被困在列表里                                               | ✅   |
| 2   | 同 AC#1，当前行是某一条记录                                                 | 按约定的打开键                                                                                                          | 打开这条记录的详情对话框，与指针点「查看」图标打开的是同一个对话框（同一条记录、同一个表单模式）；焦点进入对话框                                                                                   | ✅   |
| 3   | 只读成员与审核者各一个有效会话，都没有编辑权，行带 `_readonly`              | 同样只用键盘走到一行并打开详情                                                                                          | 两种角色都以查看方式打开：没有保存入口，字段只读；列表上没有新增与删除入口，整个过程不出现编辑入口                                                                                                 | ✅   |
| 4   | 对话框由键盘打开                                                            | 按 Esc，另做一遍点关闭；再做一遍：对话框打开期间列表因排序、筛选或分批加载重排                                          | 对话框关闭后焦点回到打开它的那一行；重排之后仍回到同一条记录所在的行；该记录已不在列表里时回到列表本身                                                                                             | ✅   |
| 5   | 有删除权的成员，当前行是某一条记录                                          | 只用键盘触发删除，分别确认一次与取消一次                                                                                | 出现与指针删除同一个确认弹层，焦点进入弹层，弹层可用键盘确认与取消；确认后记录被删、焦点落到相邻行（最后一行被删时落到上一行，列表变空时落到列表本身），读屏收到删除成功的提示；取消后焦点回到原行 | ✅   |
| 6   | 没有删除权的成员，以及只读行                                                | 只用键盘与读屏查找删除入口                                                                                              | 键盘走不到、读屏读不出行级删除入口                                                                                                                                                                 | ✅   |
| 7   | 读屏用户（读屏或等价的无障碍树断言），中文与英文界面各一遍                  | 逐行浏览列表                                                                                                            | 每一行读出它的位置（第几行、共几行或等价）与主要字段的值；行内的「查看」与（有权时的）「删除」有本地化的可读名称                                                                                   | ✅   |
| 8   | 列表有行、列表为空、详情对话框打开、删除确认弹层打开，四种状态              | 各跑一遍 axe                                                                                                            | 零违规；焦点顺序与视觉顺序一致                                                                                                                                                                     | ✅   |
| 9   | 现有键盘与指针行为                                                          | 指针点击行内图标打开详情与删除；单元格编辑、复制粘贴、Delete 或 Backspace 清除选中单元格、Enter 或 Space 切换布尔单元格 | 都与今天一致：新的键盘入口没有抢占已有的按键                                                                                                                                                       | ✅   |
| 10  | Angular / React / Vue                                                       | 跑同名同断言的用例；运行三端对称检查                                                                                    | 三端结论一致，入参名与 API 一致                                                                                                                                                                    | ✅   |
| 11  | Admin 的 ADMIN-US-238 AC#3 用例补上键盘打开详情；只读成员与审核者各一个会话 | 三端各跑一遍：只用键盘走到记录、打开详情、关闭                                                                          | 两种角色都能打开详情并看到查看方式的表单，关闭后焦点回到该行；ADMIN-US-238 AC#3 在 Admin 一侧转通过                                                                                                | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验入口）：

| AC      | 测试文件                                                                                                                                                                                                                                                                                      | 复验命令                                                                                                                                                                      |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | 无头层 `packages/rxdb-model/src/__tests__/entity-table/vtable/row-navigator.spec.ts`（逐行移动、Home / End、末尾触发分批加载并移到新行）；三端 `EntityTable` 组件用例「行级键盘入口（US-546）」；三端 e2e `entity-list-keyboard.a11y.spec.ts`（Tab 进入、焦点指示叠在真实画布行上、Tab 离开） | `pnpm nx test rxdb-model`；`pnpm nx test rxdb-model-{angular,react,vue}`；`pnpm nx e2e dev-rxdb-{angular,react,vue}-e2e -- src/entity-list-keyboard.a11y.spec.ts`             |
| 2、4、5 | 三端 `EntityList` 组件用例「US-546 行级键盘入口」（Enter 打开同一个详情、Esc / 关闭按钮后回位、对话框打开期间新记录插到前面仍回到同一条记录、删除确认取消回原行、确认后落到相邻行并播报）；记录已不在列表、最后一行被删、列表变空三支在无头层用例；三端 e2e 同上                              | 同上                                                                                                                                                                          |
| 3、6    | 三端 `EntityList` 组件用例与 e2e 的只读行用例（系统表 `RxDBBranch`，行带 `_readonly`）；无删除权的行在三端 `EntityTable` 组件用例与无头层用例                                                                                                                                                 | 同上                                                                                                                                                                          |
| 7       | 无头层 `describeEntityRow` 中文、英文用例与语言切换刷新用例；三端 `EntityTable` 组件用例断言行的可读名与网格行数                                                                                                                                                                              | 同上                                                                                                                                                                          |
| 8       | 三端 e2e 同时扫描列表和当前打开的弹层。空列表、有行、详情对话框打开、删除确认弹层打开四种状态均覆盖                                                                                                                                                                                           | ✅                                                                                                                                                                            |
| 9       | 三端既有 `EntityTable` / `EntityList` 组件用例全绿；三端 e2e `entity-model.spec.ts`、`entity-access.spec.ts`、`entity-model-parity.spec.ts`、`entity-list-sort.spec.ts`                                                                                                                       | `pnpm nx e2e dev-rxdb-{angular,react,vue}-e2e -- src/entity-model.spec.ts src/entity-access.spec.ts src/entity-model-parity.spec.ts src/entity-list-sort.spec.ts --workers=2` |
| 10      | 三端同名用例块与同一份 e2e 副本（`scripts/audit/e2e-spec-copies.mjs` 登记）；三端 API 基线同步新增同一组导出                                                                                                                                                                                  | `pnpm audit:e2e-spec-copies`；`pnpm audit:api-surface`                                                                                                                        |

AC#3、AC#11 由 Admin 的 [space-entities.spec.ts](../../../rxdb-admin-template/packages/collaboration/e2e/shell/space-entities.spec.ts) 覆盖。只读成员与审核者分别用键盘定位已知记录、打开只读详情、关闭并找回同一行的焦点。用例在三端各跑中英文，复验入口为 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- e2e/shell/space-entities.spec.ts --grep '只读成员与审核者只用键盘'`。

## 键盘与 DOM 契约

行级键盘入口是叠在画布上的一层无障碍 DOM，放在表格挂载容器之外（画布的 keydown 处理收不到它的事件），三端同一份实现（[`EntityRowNavigator`](../../../packages/rxdb-model/src/entity-table/vtable/row-navigator.ts)）：

| 元素                                                                    | 角色与属性                                                                                                                                                                                               |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[data-testid="entity-row-nav"]`                                        | `role="group"`、`aria-label`（「记录列表」/「Records」）、`tabindex="-1"`；「回到列表本身」时焦点落在这里                                                                                                |
| `[role="grid"]`                                                         | `aria-rowcount` = 已加载行数；列表为空时 `hidden`                                                                                                                                                        |
| `[data-testid="entity-row"]`                                            | `role="row"`、`tabindex="0"`（只有它在 Tab 顺序里）、`aria-rowindex`、`aria-label`（「第 N 行，共 M 行：字段：值；…」）、`data-record-id`；获得焦点时 `data-focused="true"` 并叠在画布对应行上显示焦点框 |
| `[data-testid="entity-row-view"]` / `[data-testid="entity-row-delete"]` | 行内操作按钮，`tabindex="-1"`，`aria-label`「查看第 N 行」/「删除第 N 行」；删除按钮只在与画布删除图标同一判定（`getRowActions`）为真时出现                                                              |
| `[data-testid="entity-row-announcement"]`                               | `EntityList` 里的 `role="status"` 读屏播报，删除成功时为「已删除一条记录」/「Record deleted」                                                                                                            |

键位：上下方向键逐行移动（已加载区域末尾再按下触发分批加载），Home / End 到首尾，Enter 打开详情（交出 `view-action`，与指针点图标同一条分发路径），左右方向键在行与行内操作按钮之间移动，按钮上 Enter / Space 触发、Esc 回到行。不绑定 Delete、Backspace、Space。命令面：`EntityTableHandle.restoreRowFocus(options?)`（`QueryTableHandle` 同），`EntityList` 在详情关闭、删除取消或失败时调用无参版本，删除成功时传 `{ removed: true }`；只对键盘触发的行内操作生效。

## 技术笔记

- 做法的取舍留到实现前定。叠加无障碍 DOM 层：读屏与键盘的语义都落在真实的 DOM 上，代价是要在滚动、列虚拟化、排序、筛选与分批加载时让这一层与画布里可见的行逐行同步，行数很大时只能同步可见窗口。给画布加行级键盘模型：不新增 DOM，但读屏要靠 ARIA 属性反映画布内的状态，可行性要先在 VTable 的键盘与事件接口上验证。无论哪种，行内操作与指针点击走同一条处理路径（`onIconClicked`、`onRowDeleted`），不另写一份打开详情与删除的逻辑。
- 焦点回位按记录标识记，不按行号：排序、筛选与分批加载都会改变行号；对话框关闭时按标识找到该记录现在所在的行。记录已不在列表里时回到列表容器。
- 「打开」与「删除」的键由实现定，约束只有一条：不得与 `handleTableKeydown()` 已占用的键冲突（Delete 与 Backspace 清除选中单元格，Enter 与 Space 切换布尔单元格）。
- 行级只读判定沿用现有的 `_readonly` 派生（[US-029](../core/US-029-rbac-owner-role-permission.md)），键盘入口不另算权限：只读行不暴露删除。
- 三端共用的判定与词条放 `packages/rxdb-model` 的无头层，三端绑定只负责渲染与事件；词条中文、英文各一份。

## 实现文件

- `packages/rxdb-model/src/entity-table/vtable/row-navigator.ts` —— 行级键盘入口（无障碍 DOM 层、键位、按记录标识的焦点回位）
- `packages/rxdb-model/src/entity-table/columns/column-utils.ts` —— `getRowActions`：行内操作与画布图标同一判定
- `packages/rxdb-model-react/src/entity-table/entity-table.tsx`、`packages/rxdb-model-react/src/entity-list/entity-list.tsx` 与 Angular、Vue 的同构组件 —— 键盘入口接到 `onIconClicked` 与 `onRowDeleted`
- 三端 `EntityTable` / `EntityList` 的组件用例；`apps/dev-rxdb-{angular,react,vue}-e2e/src/entity-list-keyboard.a11y.spec.ts`

## References

- [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 25
- [ADMIN-US-238 工作台的实体页](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-238-team-space-entity-pages.md)：AC#3
- [需求深度评审](../../../rxdb-admin-template/requirements/plans/requirements-review-2026-12-06.md)
- [US-542 EntityList 外部只读入参、撤销开关与行装饰位](US-542-entity-list-external-readonly-undo-row-decoration.md)
- [US-029 按作用域的成员写权限](../core/US-029-rbac-owner-role-permission.md)：按行派生与 `_readonly`
