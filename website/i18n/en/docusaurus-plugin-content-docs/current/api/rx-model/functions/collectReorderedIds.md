# collectReorderedIds()

```ts
function collectReorderedIds(table, idField): string[];
```

Defined in: [rx-model/src/entity-table/vtable/table-operations.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-operations.ts#L79)

收集拖拽排序后的非只读行 ID 列表

## Parameters

| Parameter | Type           | Description    |
| --------- | -------------- | -------------- |
| `table`   | `ListTableAll` | 目标表格实例   |
| `idField` | `string`       | 记录 ID 字段名 |

## Returns

`string`[]

按当前行顺序排列的非只读行 ID
