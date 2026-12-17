# changeCellValue()

```ts
function changeCellValue(table, col, row, value): void;
```

Defined in: packages/rx-model/dist/entity-table/vtable/vtable-compat.d.ts:51

回写单元格值（不触发编辑事件）

## Parameters

| Parameter | Type           | Description  |
| --------- | -------------- | ------------ |
| `table`   | `ListTableAll` | 目标表格实例 |
| `col`     | `number`       | 列索引       |
| `row`     | `number`       | 行索引       |
| `value`   | `unknown`      | 写入的值     |

## Returns

`void`
