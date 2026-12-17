# getEntityType()

```ts
function getEntityType(metadata): EntityType;
```

Defined in: [rx/src/rx-utils.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-utils.ts#L75)

从实体元数据取回实体类。

## Parameters

| Parameter  | Type                                                       | Description                                                                                          |
| ---------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据（由 [getEntityMetadata](/api/rx/functions/getEntityMetadata.md) 或 `SchemaManager` 取得） |

## Returns

[`EntityType`](/api/rx/type-aliases/EntityType.md)

实体类型

## Throws

AiaoRxError 当元数据上没有实体类反向引用时

## Remarks

**入参从 `T | InstanceType<T> | EntityMetadata` 收窄成只剩 `EntityMetadata`。**
`ENTITY_TYPE` 这个槽位全仓只在 `entity-manager.ts` 往**元数据对象**上写过一次，
类和实例上从来没有 —— 也就是说旧签名里 `T | InstanceType<T>` 那两支
传什么都只会拿到 `undefined`（被 `!` 压住）。收窄之后误用在编译期就被挡下。
