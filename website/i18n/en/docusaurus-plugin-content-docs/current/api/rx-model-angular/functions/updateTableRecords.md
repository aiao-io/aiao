# updateTableRecords()

```ts
function updateTableRecords(table, records, prevColumns, newColumns): void;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-operations.d.ts:60

更新表格数据并恢复数据列宽；操作列按内容重新计算宽度。

## Parameters

| Parameter     | Type                                                                           | Description                    |
| ------------- | ------------------------------------------------------------------------------ | ------------------------------ |
| `table`       | `ListTableAll`                                                                 | 目标表格实例                   |
| `records`     | [`EntityTableRecord`](/api/rx-model-angular/interfaces/EntityTableRecord.md)[] | 更新后的行数据                 |
| `prevColumns` | `ColumnsDefine` \| `undefined`                                                 | 更新前的列定义，用于读取旧列宽 |
| `newColumns`  | `ColumnsDefine` \| `undefined`                                                 | 更新后的列定义                 |

## Returns

`void`
