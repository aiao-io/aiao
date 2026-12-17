# readRowMove()

```ts
function readRowMove(table, idField, change): RowMoveEvent | null;
```

Defined in: [rx-model/src/entity-table/vtable/table-row-move.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-row-move.ts#L66)

从一次行拖放读出被拖行与落点邻居

## Parameters

| Parameter | Type                                                                       | Description                                                      |
| --------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `table`   | `ListTableAll`                                                             | 已完成换位的表格实例（VTable 先 `changeRecordOrder` 再派发事件） |
| `idField` | `string`                                                                   | 记录主键字段名                                                   |
| `change`  | [`HeaderPositionChange`](/api/rx-model/interfaces/HeaderPositionChange.md) | `change_header_position` 的事件参数                              |

## Returns

[`RowMoveEvent`](/api/rx-model/interfaces/RowMoveEvent.md) \| `null`

拖的是列、原位放下或被拖行主键不是字符串时为 `null`

## Example

```typescript
table.on('change_header_position', args => {
  const move = readRowMove(table, 'id', args);
  if (move) emitRowMoved(move);
});
```
