# defaultListOrderBy()

```ts
function defaultListOrderBy(metadata): OrderBy<string>[];
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:64

列表未按列排序时的游标排序

## Parameters

| Parameter  | Type                                                                                                                                | Description                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `metadata` | \| `Pick`&lt;`Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;, `"manualOrder"`&gt; \| `undefined` | 实体元数据；未注册实体为 `undefined` |

## Returns

[`OrderBy`](/api/rx/interfaces/OrderBy.md)&lt;`string`&gt;[]

手动排序实体为 `[分组字段… asc, sortOrder asc, id asc]`，其余为 `[id desc]`
