# getRowActions()

```ts
function getRowActions(columns, record): EntityRowAction[];
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:193

某一行可用的行内操作：与操作列给这一行画出的图标同一判定。

## Parameters

| Parameter | Type                                                  | Description |
| --------- | ----------------------------------------------------- | ----------- |
| `columns` | readonly `Record`&lt;`string`, `unknown`&gt;[]        | 表格列定义  |
| `record`  | `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt; | 行记录      |

## Returns

[`EntityRowAction`](/api/rx-model-angular/type-aliases/EntityRowAction.md)[]

按画布图标顺序排列的行内操作；表格没有操作列时为空
