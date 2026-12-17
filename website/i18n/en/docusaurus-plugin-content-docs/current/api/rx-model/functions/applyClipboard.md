# applyClipboard()

```ts
function applyClipboard(table, clipboard, columns?): PendingWrite[];
```

Defined in: [rx-model/src/entity-table/vtable/table-clipboard.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-clipboard.ts#L242)

从内部剪贴板收集待写入操作（按列位置匹配，类 Excel 行为）。
cellType 必须一致；行/列数不足时循环复用。
跳过只读行、新增行与不可写列（列级只读、系统 / 选择 / 操作列）；
若目标列定义了 menuList，则跳过不在枚举范围内的值。

## Parameters

| Parameter   | Type                                                                 | Description                                                    |
| ----------- | -------------------------------------------------------------------- | -------------------------------------------------------------- |
| `table`     | `ListTableAll`                                                       | 目标表格实例                                                   |
| `clipboard` | [`ClipboardContent`](/api/rx-model/type-aliases/ClipboardContent.md) | 内部剪贴板内容                                                 |
| `columns?`  | readonly `Record`&lt;`string`, `unknown`&gt;[]                       | 列定义列表（可选），用于读取列属性类型、枚举选项与列级只读标记 |

## Returns

[`PendingWrite`](/api/rx-model/interfaces/PendingWrite.md)[]

待写入操作列表
