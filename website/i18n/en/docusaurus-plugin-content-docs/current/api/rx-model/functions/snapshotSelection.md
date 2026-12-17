# snapshotSelection()

```ts
function snapshotSelection(table, columns?): ClipboardContent | null;
```

Defined in: [rx-model/src/entity-table/vtable/table-clipboard.ts:186](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-clipboard.ts#L186)

将当前 VTable 选区快照为剪贴板内容。

跳过：表头行、只读行、新增行、元字段列（`_` 前缀）。

## Parameters

| Parameter  | Type                                           | Description                            |
| ---------- | ---------------------------------------------- | -------------------------------------- |
| `table`    | `ListTableAll`                                 | 目标表格实例                           |
| `columns?` | readonly `Record`&lt;`string`, `unknown`&gt;[] | 列定义列表（可选），用于读取列属性类型 |

## Returns

[`ClipboardContent`](/api/rx-model/type-aliases/ClipboardContent.md) \| `null`

剪贴板快照；无可复制单元格时返回 null
