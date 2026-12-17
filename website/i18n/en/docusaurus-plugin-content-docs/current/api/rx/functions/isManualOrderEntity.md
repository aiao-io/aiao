# isManualOrderEntity()

```ts
function isManualOrderEntity(metadata): boolean;
```

Defined in: [rx/src/sortable/sortable.utils.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.utils.ts#L51)

实体是否启用了手动排序

## Parameters

| Parameter  | Type                                                                                      | Description |
| ---------- | ----------------------------------------------------------------------------------------- | ----------- |
| `metadata` | `Pick`&lt;[`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md), `"manualOrder"`&gt; | 实体元数据  |

## Returns

`boolean`

声明了 `manualOrder: true` 或 `manualOrder: { groupBy }` 时为 `true`
