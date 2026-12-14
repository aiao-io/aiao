---
id: US-542
title: EntityList 外部只读入参、撤销开关与行装饰位：三端由宿主页面关掉写入口与撤销、给行加标记
status: Backlog
priority: Medium
epic: epic-010-model-driven-admin-framework
created: 2026-12-01
updated: 2026-12-01
tags: [domain, admin-framework, rxdb-model, entity-list, tri-framework, admin]
---

# 用户故事：EntityList 外部只读入参、撤销开关与行装饰位

## 作为/我想要/以便

**作为** 把三端 `EntityList` 嵌进自己页面、页面状态会临时禁止写入或撤销的应用开发者
**我想要** 给 `EntityList` 传入外部只读（带原因）、关掉撤销与重做、按行加装饰（徽标或样式），Angular / React / Vue 同名同语义
**以便** 拉取进行中、空间归档或降权期间关掉写入口不必盖一层遮罩，团队空间里停用撤销不必靠清栈，未推送的行能在列表里直接标出

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 3（对应 V7 的撤销开关、V4 的写闸门；三端对称）。

## Admin 踩到的症状

- **写闸门。** 拉取期间要挡住实体页的写入，`EntityList` 没有外部写闸门，[ADMIN-US-250](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 只能整页盖遮罩；V4 证明遮罩挡不住不经界面的在途保存（平台侧由 [US-323](../collaboration/US-323-switch-branch-writes-never-lost.md) 修）。
- **只读期间。** 成员降权期间，[ADMIN-US-233](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-233-permission-change-feedback.md) 要让列表只读，只能改授权快照去掉 edit。空间归档期间的只读原属 [ADMIN-US-244](../../../rxdb-admin-template/requirements/archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md) 与 ADMIN-US-271，两条都已撤回并归档（[Admin D-38](../../../rxdb-admin-template/requirements/decisions.md#d-38撤回受阻的五条故事并归档)）。
- **撤销开关。** 撤销按钮直接读 `versionManager.history()`，团队空间里导入、推送、切分支之前的步骤不该被撤销；V7 通过，Admin 改为「三步之后清栈、每次打开空间库后也清一次」代替开关。
- **行装饰位。** 行级的「未推送」标记没有挂载点，Admin 把它移出本轮，信息改在同步中心（[ADMIN-US-231](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-231-sync-center.md)）与侧栏徽标呈现。[ADMIN-US-238](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-246](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) 的实体页同样受这三点约束。

## 平台交付前 Admin 的做法

写闸门用遮罩代替（ADMIN-US-250）；降权期间的只读用授权快照去掉 edit 代替（ADMIN-US-233，不等平台；空间归档所在的 ADMIN-US-244、ADMIN-US-271 已撤回并归档，Admin D-38）；V7 通过，清撤销栈代替撤销开关；行级未推送标记移出本轮。

## 现状

1. **写入口只按实例与授权派生。** React [`EntityList`](../../../packages/rxdb-model-react/src/entity-list/entity-list.tsx) 的能力上下文只有三项：

   ```ts
   () => ({ readOnly: rxdb.readOnly, grants, databaseScope: rxdb.grants.databaseScope }),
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
| 1   | 三端 `EntityList`，外部只读为真 | 尝试新建、编辑、删除、排序、批量操作 | 入口全部关闭，详情走查看模式，列表顶部显示传入的原因                     | ⬜   |
| 2   | AC#1 之后外部只读改回假         | 再操作                               | 入口按实例与授权恢复，原有的按行派生不变                                 | ⬜   |
| 3   | 撤销开关关闭                    | 找撤销与重做按钮、按快捷键           | 按钮不显示，快捷键不响应；打开开关后恢复                                 | ⬜   |
| 4   | 宿主按行给出装饰                | 渲染列表                             | 被装饰的行显示徽标或样式，徽标有可读名；不影响行的可编辑性与 `_readonly` | ⬜   |
| 5   | Angular / React / Vue           | 跑同名同断言的用例；运行三端对称检查 | 三端结论一致，入参名一致；axe 零违规                                     | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 实现文件

- `packages/rxdb-model/src/entity-capabilities.ts` — 外部只读并入能力派生
- `packages/rxdb-model-react/src/entity-list/entity-list.tsx` 与 Angular、Vue 的同构组件 — 三个入参与渲染
- 三端 `EntityList` 的组件用例

## References

- [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 3；[阶段 0 验证记录](../../../rxdb-admin-template/requirements/plans/sync-workbench-validation-verification.md) V4、V7
- [US-029 按作用域的成员写权限](../core/US-029-rbac-owner-role-permission.md)：按行派生与 `_readonly`
- [US-302 撤销/重做](../collaboration/US-302-undo-redo.md)
