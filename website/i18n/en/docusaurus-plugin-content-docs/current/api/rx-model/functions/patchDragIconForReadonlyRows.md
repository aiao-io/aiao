# patchDragIconForReadonlyRows()

```ts
function patchDragIconForReadonlyRows(table): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-operations.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-operations.ts#L18)

HACK: VTable 不提供禁用特定行拖拽的 API，通过 monkey-patch 内部属性实现

只读行、新增行不给手柄；`setRowDragEnabled(table, false)` 之后所有行都不给。

TODO(vtable-upstream): 跟踪 VTable 上游 API，一旦提供 per-row dragOrder 配置即可移除此 hack

## Parameters

| Parameter | Type           | Description  |
| --------- | -------------- | ------------ |
| `table`   | `ListTableAll` | 目标表格实例 |

## Returns

`void`

## See

https://github.com/AgoraIO/vtable/issues — 搜索 "drag order per row"
