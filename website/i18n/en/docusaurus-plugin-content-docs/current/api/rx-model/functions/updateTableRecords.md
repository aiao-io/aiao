# updateTableRecords()

```ts
function updateTableRecords(table, records, prevColumns, newColumns): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-operations.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-operations.ts#L100)

更新表格数据并恢复数据列宽；操作列按内容重新计算宽度。

## Parameters

| Parameter     | Type                                                                   | Description                    |
| ------------- | ---------------------------------------------------------------------- | ------------------------------ |
| `table`       | `ListTableAll`                                                         | 目标表格实例                   |
| `records`     | [`EntityTableRecord`](/api/rx-model/interfaces/EntityTableRecord.md)[] | 更新后的行数据                 |
| `prevColumns` | `ColumnsDefine` \| `undefined`                                         | 更新前的列定义，用于读取旧列宽 |
| `newColumns`  | `ColumnsDefine` \| `undefined`                                         | 更新后的列定义                 |

## Returns

`void`
