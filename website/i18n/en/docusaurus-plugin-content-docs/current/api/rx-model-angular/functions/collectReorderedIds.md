# collectReorderedIds()

```ts
function collectReorderedIds(table, idField): string[];
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-operations.d.ts:51

收集拖拽排序后的非只读行 ID 列表

## Parameters

| Parameter | Type           | Description    |
| --------- | -------------- | -------------- |
| `table`   | `ListTableAll` | 目标表格实例   |
| `idField` | `string`       | 记录 ID 字段名 |

## Returns

`string`[]

按当前行顺序排列的非只读行 ID
