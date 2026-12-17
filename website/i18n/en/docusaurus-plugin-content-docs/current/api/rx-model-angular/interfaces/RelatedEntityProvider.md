# RelatedEntityProvider()

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:99

关联实体数据提供者

## Remarks

根据实体名（与可选命名空间）返回可选的关联实体列表

```ts
RelatedEntityProvider(entityName, namespace?): RelatedEntityItem[];
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:101

按实体名（与可选命名空间）取得可关联实体条目

## Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `entityName` | `string` |
| `namespace?` | `string` |

## Returns

[`RelatedEntityItem`](/api/rx-model-angular/interfaces/RelatedEntityItem.md)[]
