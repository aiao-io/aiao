# RelatedItemsProviderFactory

```ts
type RelatedItemsProviderFactory = (fkField, relatedEntityName) => (() => RelatedEntityItem[]) | undefined;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:11

关联实体候选 provider 工厂：根据外键字段和关联实体名返回 provider 函数

## Parameters

| Parameter           | Type     |
| ------------------- | -------- |
| `fkField`           | `string` |
| `relatedEntityName` | `string` |

## Returns

\| (() => [`RelatedEntityItem`](/api/rx-model-angular/interfaces/RelatedEntityItem.md)[])
\| `undefined`
