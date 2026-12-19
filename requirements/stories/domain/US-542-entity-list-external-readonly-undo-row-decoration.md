---
id: US-542
title: EntityList 外部只读入参、撤销开关与行装饰位：三端由宿主页面关掉写入口与撤销、给行加标记
status: Done
priority: High
epic: epic-010-model-driven-admin-framework
created: 2026-12-01
updated: 2026-12-18
tags: [domain, admin-framework, rx-model, entity-list, tri-framework, admin]
---

# 用户故事：EntityList 外部只读入参、撤销开关与行装饰位

## 作为/我想要/以便

**作为** 把三端 `EntityList` 嵌进自己页面、页面状态会临时禁止写入或撤销的应用开发者
**我想要** 给 `EntityList` 传入外部只读（带原因）、关掉撤销与重做、按行加装饰（徽标或样式），Angular / React / Vue 同名同语义
**以便** 拉取进行中、空间归档或降权期间关掉写入口不必盖一层遮罩，团队空间里停用撤销不必靠清栈，未推送的行能在列表里直接标出

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 3（对应 V7 的撤销开关、V4 的写闸门；三端对称）。

## Admin 踩到的症状

- **写闸门。** 拉取期间要挡住实体页的写入，`EntityList` 没有外部写闸门，[ADMIN-US-250](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 只能整页盖遮罩；V4 证明遮罩挡不住不经界面的在途保存（平台侧由 [US-323](../collaboration/US-323-switch-branch-writes-never-lost.md) 修）。
- **只读期间。** 成员降权期间，[ADMIN-US-233](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-233-permission-change-feedback.md) 要让列表只读，只能改授权快照去掉 edit。空间归档期间的只读原属 [ADMIN-US-244](../../../rx-admin-template/requirements/archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md) 与 ADMIN-US-271，两条都已撤回并归档（[Admin D-38](../../../rx-admin-template/requirements/decisions.md#d-38撤回受阻的五条故事并归档)）。
- **撤销开关。** 撤销按钮直接读 `versionManager.history()`，团队空间里导入、推送、切分支之前的步骤不该被撤销；V7 通过，Admin 改为「三步之后清栈、每次打开空间库后也清一次」代替开关。
- **行装饰位。** 行级的「未推送」标记没有挂载点，Admin 把它移出本轮，信息改在同步中心（[ADMIN-US-231](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-231-sync-center.md)）与侧栏徽标呈现。[ADMIN-US-238](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-246](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) 的实体页同样受这三点约束。

## 平台交付前 Admin 的做法

写闸门用遮罩代替（ADMIN-US-250）；降权期间的只读用授权快照去掉 edit 代替（ADMIN-US-233，不等平台；空间归档所在的 ADMIN-US-244、ADMIN-US-271 已撤回并归档，Admin D-38）；V7 通过，清撤销栈代替撤销开关；行级未推送标记移出本轮。

## 现状

1. **写入口只按实例与授权派生。** React [`EntityList`](../../../packages/rx-model-react/src/entity-list/entity-list.tsx) 的能力上下文只有三项：

   ```ts
   () => ({ readOnly: rx.readOnly, grants, databaseScope: rx.grants.databaseScope }),
   ```

   宿主页面没有入参能关掉写入口；Angular、Vue 同构。

2. **撤销直接读 `versionManager.history()`。** 同一文件里 `vHistory` 取 `versionManager.history()`，没有外部开关。
3. **行上只有 `_readonly` 一个派生标记。** 按行能力派生（US-029）给不可编辑的行挂 `_readonly`，宿主不能按行加自己的标记。

## 范围边界

### In Scope

- 外部只读入参：为真时关掉新建、编辑、删除、排序与批量写，详情走查看模式；可带原因，列表顶部显示（与 `writeBlockedReason` 同一处）。
- 撤销开关：关掉时撤销与重做按钮不显示、快捷键不响应。
- 行装饰位：宿主按行给出徽标或样式类，渲染在行首；不改变行的可编辑性。
- 三端同名入参，Angular / React / Vue 同一组用例；可访问性（徽标有可读名，只读原因可被读屏读到）。

### Out of Scope

- 平台层的写保护：只读入参只关界面入口，不拦 `repository.save()`；拦写入归 US-323 阶段 B。

## 验收标准

| #   | 前置条件                        | 操作                                 | 预期结果                                                                 | 状态 |
| --- | ------------------------------- | ------------------------------------ | ------------------------------------------------------------------------ | ---- |
| 1   | 三端 `EntityList`，外部只读为真 | 尝试新建、编辑、删除、排序、批量操作 | 入口全部关闭，详情走查看模式，列表顶部显示传入的原因                     | ✅   |
| 2   | AC#1 之后外部只读改回假         | 再操作                               | 入口按实例与授权恢复，原有的按行派生不变                                 | ✅   |
| 3   | 撤销开关关闭                    | 找撤销与重做按钮、按快捷键           | 按钮不显示，快捷键不响应；打开开关后恢复                                 | ✅   |
| 4   | 宿主按行给出装饰                | 渲染列表                             | 被装饰的行显示徽标或样式，徽标有可读名；不影响行的可编辑性与 `_readonly` | ✅   |
| 5   | Angular / React / Vue           | 跑同名同断言的用例；运行三端对称检查 | 三端结论一致，入参名一致；axe 零违规                                     | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 入参（三端同名）：`readOnly`（默认假）、`readOnlyReason`、`undoEnabled`（默认真）、`rowDecoration`（`EntityRowDecorator`：按行返回 `{ label, badge?, tone? }` 或 `undefined`）。React 为 props，Angular 为 `input()`，Vue 为 props（模板里写作 `read-only` 等）。
- 共享实现在 `@aiao/rx-model`：外部只读并入能力派生，`EntityCapabilityContext.hostReadOnly` 为真时新增、编辑、删除按 `'read-only-host'` 关闭（按行、待建与写入口全关的原因同口径，只读实例优先），`buildEditableColumns` 同名选项让整列不挂编辑器、操作列只剩查看；独立数据源经 `readOnlyEntityListSource()` 去掉新增、写入与删除；行装饰经 `decorateEntityRows()` 挂到行记录的 `_decoration`，`withRowDecorationColumn()` 在选择列之后插一列只读的标记列（徽标文字、按色调着色），`describeEntityRow()` 把装饰的可读名放进当前行的读屏描述。单测见 [`entity-capabilities.host-read-only.spec.ts`](../../../packages/rx-model/src/__tests__/entity-capabilities.host-read-only.spec.ts)、[`row-decoration.spec.ts`](../../../packages/rx-model/src/__tests__/entity-list/row-decoration.spec.ts) 与 [`data-source.spec.ts`](../../../packages/rx-model/src/__tests__/entity-list/data-source.spec.ts)「外部只读的数据源」。
- 三端组件用例：React [组件用例](../../../packages/rx-model-react/src/__tests__/entity-list/entity-list.real.spec.tsx)、Angular [组件用例](../../../packages/rx-model-angular/src/__tests__/entity-list/entity-list.real.spec.ts)、Vue [组件用例](../../../packages/rx-model-vue/src/__tests__/entity-list/entity-list.real.spec.ts) 的「US-542 外部只读、撤销开关与行装饰位」组，九条同名同断言，真实组件 + 真 AiaoRX（内存适配器）+ 打桩的 VTable 引擎。先写红：组件未接入口时三端各 6～7 条红，接入后全绿。
- AC#1：外部只读带原因时不出「+ 新增」，顶部 `role="status"` 的说明就是传入的原因；每行挂 `_readonly`、`title` 列无编辑器、操作列只剩查看；选中单元格按 Delete 与画布改值事件都不落库（UPDATE 计数不变）；查看走 view 模式、无保存入口。可手动排序的 Task 列表钉住单组时不开拖动手柄，强制拖放不调 `reorder`。不带原因时显示内置说明「列表当前只读：不能新增、编辑或删除」。独立数据源同样不出新增、行只读、操作列只剩查看。
- AC#2：同一挂载里改回假，说明消失、「+ 新增」回来、行不再只读、编辑器与删除恢复；换到 `update: 'system'` 的实体，行照旧 `_readonly`、照旧可删——按行派生不变。
- AC#3：`undoEnabled` 为假时行内编辑照常落库，撤销与重做按钮不渲染，Ctrl+Z 不被拦（`defaultPrevented` 为假）、数据不变；改回真后按钮出现且可用，Ctrl+Z 被接管并撤回那次编辑。
- AC#4：行首多一列「标记」，被装饰的行显示徽标文字，没被装饰的行没有 `_decoration`；被装饰的可写行照旧可编辑、可删，`update: 'system'` 实体的行被装饰后仍是 `_readonly`；用方向键移到被装饰的行，行级读屏入口（US-546）的 `aria-label` 带上可读名「未推送」。画布表格没有 DOM 行，「样式」落在行首标记列的色调上（`info` / `success` / `warning` / `error` / `neutral`，取主题色变量）。
- AC#5：上述九条在三端同名同断言全部通过；三端对称：四个入参名一致，三端包入口新增的 8 个导出一致（`requirements/api-baseline/rx-model{,-angular,-react,-vue}.json` 同一组条目）。axe：三端各有一条用例在外部只读 + 原因 + 撤销关闭 + 行装饰同时开启时对列表根跑 axe-core（happy-dom 下关掉依赖排版的 `color-contrast`），零违规；同条用例断言只读原因在 `role="status"` 里、当前行的可读名带上装饰。axe-core 以根 devDependency 引入（原本只随 `@axe-core/playwright` 间接安装）。
- 只关界面入口：组件的单元格改值与批量写入口在外部只读时直接忽略，不经 `repository.save()` 的写入不拦，拦写入归 US-323 阶段 B（Out of Scope）。

## 实现文件

- `packages/rx-model/src/entity-capabilities.ts` — 外部只读并入能力派生
- `packages/rx-model/src/entity-list/row-decoration.ts` — 行装饰的类型、挂装饰与标记列；`entity-list/data-source.ts` 的 `readOnlyEntityListSource()`；`entity-table/vtable/row-navigator.ts` 的读屏描述
- `packages/rx-model-react/src/entity-list/entity-list.tsx` 与 Angular、Vue 的同构组件 — 三个入参与渲染
- 三端 `EntityList` 的组件用例

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 3；[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md) V4、V7
- [US-029 按作用域的成员写权限](../core/US-029-rbac-owner-role-permission.md)：按行派生与 `_readonly`
- [US-302 撤销/重做](../collaboration/US-302-undo-redo.md)
