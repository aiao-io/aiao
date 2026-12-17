# EntityPermissionOptions

Defined in: [rx/src/entity/entity-options.interface.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L165)

实体的写操作权限声明

## Remarks

这是**快速失败**，不是安全边界：它在用户写入的入口处早报错，并让 UI 据此隐藏新增 / 编辑 / 删除，
但它挡不住绕过门面的写入。

- 检查点：门面 `Repository` 的 `create()` / `update()` / `remove()`，
  `EntityManager.mutations()` 整批预检，以及 `Repository.reorder()`（读邻居与写入走执行器，
  所以在开事务前自己按 `update` 判定）；
- 不检查：适配器与执行器层（同步拉取、迁移、历史回放、工作树物化都走这里），这是系统写入的通道。

规则形式（[EntityOperationRule](/api/rx/interfaces/EntityOperationRule.md)）按行判定：create 看新行的作用域，update 看持久化前像与写后的行
（改了作用域属性就两边都要有权限），delete 看持久化前像；前像与写入在本地主适配器的同一个事务里。
授权快照还没取到时一律拒绝。只支持本地主端：remote-only 与 QueryCache 的写不经本地事务。

按操作就近继承：子类只写 `{ delete: 'system' }` 时，父类收紧的 `update` 照样传下来；
整条原型链都没声明的操作取 `'both'`。

## Example

```typescript
@Entity({ name: 'ExchangeRate', permissions: { create: 'system', update: 'system', delete: 'system' } })
class ExchangeRate extends EntityBase {}
```

## Properties

### create? \{#create\}

```ts
create?: EntityOperationPermission;
```

Defined in: [rx/src/entity/entity-options.interface.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L167)

新增

---

### delete? \{#delete\}

```ts
delete?: EntityOperationPermission;
```

Defined in: [rx/src/entity/entity-options.interface.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L171)

删除

---

### update? \{#update\}

```ts
update?: EntityOperationPermission;
```

Defined in: [rx/src/entity/entity-options.interface.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L169)

修改
