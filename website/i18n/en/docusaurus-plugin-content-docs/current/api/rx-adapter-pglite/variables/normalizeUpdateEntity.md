# normalizeUpdateEntity

```ts
const normalizeUpdateEntity: (metadata, entity) => EntityData;
```

Defined in: packages/rx/dist/entity/entity.utils.d.ts:132

规范化更新数据并过滤 readonly 字段。

## Parameters

| Parameter  | Type                                                       | Description        |
| ---------- | ---------------------------------------------------------- | ------------------ |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据         |
| `entity`   | [`EntityData`](/api/rx/type-aliases/EntityData.md)         | 用户提交的更新数据 |

## Returns

[`EntityData`](/api/rx/type-aliases/EntityData.md)

以数据库列名为键的可写字段
