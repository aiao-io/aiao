---
sidebar_label: 'EntityMutationsOptions⟨T⟩'
---

# EntityMutationsOptions`<T>`

Defined in: [rx/src/entity/entity.utils.ts:452](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity.utils.ts#L452)

[getEntityMutations](/api/rx/functions/getEntityMutations.md) 的入参

## Remarks

此前它既不导出、字段又是 snake_case：`getEntityMutations` 本身在公开面上，
于是包外要么照抄一份结构、要么被迫写 `Parameters<typeof getEntityMutations>[0]`
才能给这个对象起名——本轮把类型一并转出，字段也改成与仓内其余接口一致的 camelCase。

## Type Parameters

| Type Parameter                                                                                 | Default type                                       | Description |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md) | 根实体类型  |

## Properties

### needRemoveEntities \{#needremoveentities\}

```ts
needRemoveEntities: object[];
```

Defined in: [rx/src/entity/entity.utils.ts:461](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity.utils.ts#L461)

待删除的实体

#### Remarks

与 getNeedRemoveEntities 同源：装的是关系另一侧的 Junction，不是根实体 `T`。

---

### needSaveEntities \{#needsaveentities\}

```ts
needSaveEntities: (InstanceType < T) > [];
```

Defined in: [rx/src/entity/entity.utils.ts:454](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity.utils.ts#L454)

待写入（新增或更新由各自的 [getEntityStatus](/api/rx/functions/getEntityStatus.md) 判定）的实体
