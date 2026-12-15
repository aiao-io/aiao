---
id: ADMIN-US-289
title: 独立订单库复用资产页的实体管理交互
status: Done
priority: High
epic: ADMIN-EPIC-011
created: 2026-12-15
updated: 2026-12-15
tags: [admin, orders, entity-list, collaboration]
dependsOn: [ADMIN-US-284, ADMIN-US-287]
capabilities: [rxdb:US-550]
---

# 用户故事：独立订单库复用资产页的实体管理交互

## 作为/我想要/以便

**作为** 管理商品和订单的工作台成员
**我想要** 在商品管理的订单页使用与资产页一致的列表、查询和编辑操作
**以便** 切换业务页面时沿用相同的操作习惯，订单仍可离线处理和独立同步。

## 范围边界

保留 `/orders`、订单命令、用户订单的状态规则、管理者邮箱权限、订单项和被拒操作。实体投影以本机已拉取的订单叠加尚待同步的操作为准。完整邮箱仅供有权限的在线成员查看。

## 验收标准

| #   | Given                    | When                               | Then                                                                       | 状态 |
| --- | ------------------------ | ---------------------------------- | -------------------------------------------------------------------------- | ---- |
| 1   | 打开订单页               | 拖动字段、排序、折叠分组、组合筛选 | 三端与资产共用标准列表和弹层，字段来自订单模型                             | ✅   |
| 2   | 成员订单与用户订单共存   | 查看、编辑和新增                   | 成员订单的可写字段能行内修改，用户订单仅允许授权的业务操作，明细随订单保存 | ✅   |
| 3   | 本机有未推送修改         | 撤销、重做、推送、拉取或切分支     | 列表随订单簿更新，工作台分支与历史不受影响                                 | ✅   |
| 4   | 管理者、编辑者与只读成员 | 查看订单与切换权限                 | 邮箱和写入口遵守权限，未保存备注得到保护                                   | ✅   |
| 5   | 订单页已打开             | 推拉、切页或移出工作台             | 推送和拉取位于列表标题旁，订单计数位于工作台右侧状态栏，离开或锁定后撤下   | ✅   |

## 验收证据

三端 `orders-management.spec.ts` 与 `orders.a11y.spec.ts` 验证标准表格的视图设置、组合条件、操作列、行内金额、撤销与重做、工作分支推拉和无障碍。`order-view.spec.ts` 验证订单操作叠加、权限变化、离线清除完整邮箱和备注输入保护。订单项、备注与推拉回执由订单页扩展提供。

`orders.spec.ts` 验证三端工具栏与底栏的真实位置，`sync-slot.spec.ts` 覆盖插槽挂载顺序与旧页面释放。

## 实现文件

- `rxdb-admin-template/apps/{angular,react,vue}/src/app/pages/orders-page.*`
- `rxdb-admin-template/packages/collaboration/src/client/order-view.ts` 与 `order-entities.ts`
- `rxdb-admin-template/packages/collaboration/e2e/shell/orders-management.spec.ts`
