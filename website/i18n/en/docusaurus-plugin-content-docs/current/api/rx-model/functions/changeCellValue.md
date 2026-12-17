# changeCellValue()

```ts
function changeCellValue(table, col, row, value): void;
```

Defined in: [rx-model/src/entity-table/vtable/vtable-compat.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/vtable-compat.ts#L79)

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
