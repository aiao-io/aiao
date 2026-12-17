# preserveActionsColumnWidthOnResize()

```ts
function preserveActionsColumnWidthOnResize(table): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-operations.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-operations.ts#L127)

手动调整数据列时保持操作列的当前内容宽度，避免 autoFillWidth 重新分配冻结列。

## Parameters

| Parameter | Type           |
| --------- | -------------- |
| `table`   | `ListTableAll` |

## Returns

`void`
