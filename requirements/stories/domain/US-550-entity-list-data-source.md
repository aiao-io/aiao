---
id: US-550
title: 三端 EntityList 接入独立数据库的模型数据源
status: Done
priority: High
epic: epic-010-model-driven-admin-framework
created: 2026-12-15
updated: 2026-12-15
tags: [domain, rxdb-model, entity-list, tri-framework]
---

# 用户故事：三端 EntityList 接入独立数据库的模型数据源

## 作为/我想要/以便

**作为** 维护多个数据库的后台应用开发者
**我想要** 给 EntityList 指定实体投影、读写动作和历史记录
**以便** 使用同一套列表交互，同时保持每个数据库的权限、数据和撤销范围独立。

## 范围边界

保留已有工作台实体的默认行为。独立数据源以完整的本地投影为输入，由共享层应用查询、排序和分组。页面提供业务命令，负责校验权限和处理写入失败。远端分页不在本次范围内。

## 验收标准

| #   | Given                        | When                            | Then                                                                         | 状态 |
| --- | ---------------------------- | ------------------------------- | ---------------------------------------------------------------------------- | ---- |
| 1   | 独立数据源的实体不在工作台中 | 在三端打开列表                  | 通过同一个 EntityList、字段设置、QueryBuilder 和 QueryTable 操作模型公开字段 | ✅   |
| 2   | 投影包含可写和只读行         | 编辑、粘贴或删除                | 只将允许的行和字段交给数据源命令，保留查看和删除确认                         | ✅   |
| 3   | 数据源具有独立历史           | 新增、查看、撤销、重做          | 使用来源自己的动作，工作台数据和历史不变                                     | ✅   |
| 4   | 未指定数据源                 | 打开既有实体                    | 保持原有查询、行内编辑和键盘行为                                             | ✅   |
| 5   | 需要添加业务操作             | 使用 toolbarStart 或 toolbarEnd | Angular 内容投影、React 属性和 Vue 具名插槽在相同位置渲染，保留标准视图工具  | ✅   |

## 验收证据

`rxdb-model` 的 `data-source.spec.ts` 验证固定条件与嵌套组合、数值排序、分组标题和批量写权限。三端 `orders-management.spec.ts` 验证独立数据源上的字段移动、分组、查看、行内编辑、撤销和重做。`app/list-view.spec.ts` 用默认数据库执行资产分类的字段配置、排序、分组和编辑。三端组件测试覆盖既有键盘与删除入口。

`orders.spec.ts` 验证三端工具栏与底栏的真实位置，`sync-slot.spec.ts` 覆盖插槽挂载顺序与旧页面释放。

## 实现文件

- `packages/rxdb-model/src/entity-list/` 和 `packages/rxdb-model-{angular,react,vue}/src/entity-list/`
- `rxdb-admin-template/packages/collaboration/e2e/shell/orders-management.spec.ts`
