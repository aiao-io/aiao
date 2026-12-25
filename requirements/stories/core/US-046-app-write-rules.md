---
id: US-046
title: 应用级写入规则：一处声明，单条、批量、界面写入同口径，和派生写入同一个事务
status: Backlog
priority: Medium
epic: epic-004-future-features
created: 2026-12-25
updated: 2026-12-25
tags: [core, repository, validation, transaction]
admission: pending
---

# 用户故事：应用级写入规则

## 作为/我想要/以便

**作为** 用 AiaoRX 写业务应用的开发者
**我想要** 把「出库不能超过库存」「记流水后库存跟着变」这类跨记录的规则写在一个地方
**以便** 从表单、行内编辑、批量操作还是代码写入，结果都一样；要么全部写成功，要么什么都没变

## 立项

价值待证，留在立项池。机制上的缺口可以复现，但还没有产品因为规则被批量写入绕过而出过问题。解锁条件是下面任意一条：

- 某个产品因为规则被批量写入绕过，或派生写入只成功一半，留下了错误数据；
- 第二个应用需要跨记录的写入规则。

不等准入也能先做的小事：补一页公开文档，写清现有扩展点怎么用、批量写入要另外处理。

## 现状

单行规则已经有声明式写法：`check`、`checks`、条件唯一、区间排他，由数据库执行（US-030）。跨记录的规则没有应用级入口。

1. **现有扩展点是给插件用的。** 插件可以注册自己的仓储，覆写 `create` / `update` / `remove`，再实现 [`Repository.writeMutations`](../../../packages/rx/src/repository/Repository.ts) 管批量写入。[aiao-bom](https://github.com/aiao-io/aiao-bom) 的 `BomRepository` 就是这样做的。公开文档只在[插件开发](../../../website/docs/plugins/authoring.md)里提到注册方法，没有写应用怎么用它加规则。

2. **只覆写单条写入，批量会绕过去。** 应用注册一个只覆写 `create` 的仓储：`entity.save()` 被规则拒绝，`entityManager.saveMany()` 照样写入。

3. **要注册两次。** 只调用 `rx.repository()` 时，写入能走到自己的仓储，查询却报 `Repository 'NoteRepository' not found`：适配器也按这个名字找仓储。

4. **单条写入没有现成的事务可用。** `Repository.create()` 直接调用主端写入。想在同一个事务里再改别的记录，要自己开事务。

**怎么复验**：第 2、3 条用已发布的 0.0.31，在应用里 `rx.repository('NoteRepository', { class })` 注册一个只覆写 `create`、遇到特定标题就抛错的仓储，再分别调用 `entity.save()`、`entityManager.saveMany()` 和一次列表查询。第 1、4 条读源码。

## 方案

名称可协商：

```ts
rx.writeRules(StockMove, {
  // 写入前：可以整理本行的字段，抛错即拒绝
  prepare({ operation, entity, previous }) {
    if (operation !== 'create') throw new AiaoRxWriteRuleError('流水记下之后不能修改或删除');
  },
  // 写入后、提交前：看到的是整批写完的结果；可以改别的记录；抛错则整批撤销
  async settle({ rows, executor }) {
    const products = await recountStock(executor, rows);
    if (products.some(product => product.stock < 0)) {
      throw new AiaoRxWriteRuleError('出库数量不能超过当前库存', { field: 'qty' });
    }
  }
});
```

分成两步，是因为只在写入前逐行检查会漏掉同一批里互相影响的行：两条出库各自不超，合起来超了。

### 哪些写入经过规则

与 US-027、US-029 的权限判定同一条边界：

| 写入                                                                     | 经过规则 |
| ------------------------------------------------------------------------ | -------- |
| `entity.save()` / `remove()`、`Repository`、`EntityManager` 的单条与批量 | 是       |
| 实体表单、行内编辑、批量粘贴、批量删除                                   | 是       |
| 规则自己经 `executor` 做的派生写入                                       | 否       |
| 同步拉取、撤销与重做、切换分支、外键级联、迁移                           | 否       |

规则不是安全边界。两台设备离线时各自通过检查，合并后仍可能超出库存；要守住，服务端必须再查一次。文档必须写明这一点。

## 范围边界

### In Scope

- 规则的注册、执行时机、事务与错误类型
- 出错字段显示在表单对应控件旁，三端一致
- 应用开发者能直接照抄的公开文档

### Out of Scope

- 由规则生成服务端触发器
- 合并之后的业务冲突检测与修复
- 异步的外部校验（例如调用接口核对）
- 主存储在远端或使用查询缓存的实体：没有本地事务，注册时直接报错

## 准入前要 owner 决定

1. **派生写入要不要再触发别的实体的规则？** 建议不触发。触发会带来执行顺序和循环问题，等出现真实需要再说。
2. **撤销与重做要不要过规则？** 建议不过。撤销恢复的是曾经有效的数据，被规则拦住会让用户退不回去。

## 验收标准

| #   | 前置条件                                 | 操作                                                         | 预期结果                                                              | 状态 |
| --- | ---------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------- | ---- |
| 1   | 实体注册了规则                           | 经实体、`Repository`、`EntityManager` 新增、修改、删除各一条 | `prepare` 与 `settle` 各执行一次；`previous` 是库里的旧值，新增时为空 | ⬜   |
| 2   | 规则会拒绝其中一行                       | `saveMany` / `removeMany` / `mutations` 写一批               | 整批拒绝，库里没有任何一行改变                                        | ⬜   |
| 3   | 库存 5                                   | 一批写入两条出库，各 3                                       | 被拒，库存仍是 5                                                      | ⬜   |
| 4   | `settle` 里修改商品库存                  | 新增一条入库流水，再撤销一次                                 | 流水与库存同时生效；一次撤销同时恢复两者                              | ⬜   |
| 5   | `settle` 修改库存之后抛错                | 新增流水                                                     | 流水与库存都没有变化                                                  | ⬜   |
| 6   | 保存被规则拒绝                           | 在同一个实体对象上改对，再保存                               | 成功；没有重复记录，也不需要重新打开表单                              | ⬜   |
| 7   | 错误带 `field`                           | 在 Angular / React / Vue 的实体表单里保存                    | 提示显示在该字段旁，不出现 SQL 与物理表名；三端一致                   | ⬜   |
| 8   | 实体列表                                 | 行内编辑、批量粘贴、批量删除违反规则的数据                   | 与表单同样被拒，列表显示的仍是库里的值                                | ⬜   |
| 9   | 实体注册了规则                           | 同步拉取、撤销、重做、切换分支、外键级联、迁移               | 规则不执行，数据照常写入                                              | ⬜   |
| 10  | 实体同时声明了写权限                     | 没有权限的用户写入                                           | 先报权限错误，规则不执行                                              | ⬜   |
| 11  | 实体的主存储在远端，或使用查询缓存       | 注册规则后 `init()`                                          | 报错，说明原因                                                        | ⬜   |
| 12  | 没有注册规则的实体                       | 单条与批量写入                                               | 执行的 SQL 与今天相同                                                 | ⬜   |
| 13  | 树实体与自带 `writeMutations` 的插件仓储 | 注册规则后写入                                               | 插件的校验与应用规则都执行                                            | ⬜   |
| 14  | AC#1～#6、#9                             | 在 SQLite 系列与 PGlite 上跑同一组用例                       | 结果一致                                                              | ⬜   |
| 15  | `website/docs`                           | 按文档实现「出库不能超过库存」                               | 不读源码就能完成；写明不经过规则的写入，以及离线合并后可能违反规则    | ⬜   |

验收证据：待实现。

## 技术笔记

- 批量写入可以接在 `EntityManager.#write_mutations()` 现有的位置：它已经在事务里，写完之后能读到整批结果。单条写入在有规则时改走事务，和 `#updateGuarded` 对规则形式权限的处理相同。
- `writeMutations` 的说明写着：内存里已推进的实体状态不随回滚恢复。AC#6 要求被拒后能继续改，需要在拒绝时恢复状态。
- AC#7 依赖 [US-105](../framework/US-105-form-field-error-feedback.md) 的字段旁提示。

## 实现文件

- `packages/rx/` — 规则注册、写入路径、错误类型
- `packages/rx-model/`、`packages/rx-model-{angular,react,vue}/` — 错误归到字段
- `website/docs/model-mutation/`

## References

- [US-027](US-027-entity-permission-model.md)、[US-029](US-029-rbac-owner-role-permission.md)：写入口的边界
- [US-318](../collaboration/US-318-cascade-delete-one-transaction.md)：同一事务一次撤销
