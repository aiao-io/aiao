# buildListViewOrderBy()

```ts
function buildListViewOrderBy(state, metadata): OrderBy<string>[];
```

Defined in: packages/rx-model/dist/entity-list/list-view.d.ts:33

构造数据库游标排序，分组字段优先，唯一键负责稳定分页。

## Parameters

| Parameter  | Type                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| `state`    | [`ListViewState`](/api/rx-model-angular/interfaces/ListViewState.md)                                 |
| `metadata` | \| `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt; \| `undefined` |

## Returns

[`OrderBy`](/api/rx/interfaces/OrderBy.md)&lt;`string`&gt;[]
