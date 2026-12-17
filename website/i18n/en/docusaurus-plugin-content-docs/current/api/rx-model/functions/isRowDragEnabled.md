# isRowDragEnabled()

```ts
function isRowDragEnabled(table): boolean;
```

Defined in: [rx-model/src/entity-table/vtable/table-row-move.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-row-move.ts#L100)

表格当前是否允许行拖动

## Parameters

| Parameter | Type           | Description  |
| --------- | -------------- | ------------ |
| `table`   | `ListTableAll` | 目标表格实例 |

## Returns

`boolean`

未调用过 [setRowDragEnabled](/api/rx-model/functions/setRowDragEnabled.md) 时为 `true`
