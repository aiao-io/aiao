# applySystemText()

```ts
function applySystemText(table, text, columns?): PendingWrite[];
```

Defined in: [rx-model/src/entity-table/vtable/table-clipboard.ts:296](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-clipboard.ts#L296)

从系统剪贴板文本（TSV）收集待写入操作。
布尔列自动将文本转为布尔值（true/1/yes/是 → true，false/0/no/否/空 → false），
无法识别的值跳过；枚举列跳过不在 menuList 中的值；行/列数不足时循环复用。
跳过只读行、新增行与不可写列（列级只读、系统 / 选择 / 操作列）。

## Parameters

| Parameter  | Type                                           | Description                                                    |
| ---------- | ---------------------------------------------- | -------------------------------------------------------------- |
| `table`    | `ListTableAll`                                 | 目标表格实例                                                   |
| `text`     | `string`                                       | 系统剪贴板文本（TSV 格式，按 \n 分行、\t 分列）                |
| `columns?` | readonly `Record`&lt;`string`, `unknown`&gt;[] | 列定义列表（可选），用于读取列属性类型、枚举选项与列级只读标记 |

## Returns

[`PendingWrite`](/api/rx-model/interfaces/PendingWrite.md)[]

待写入操作列表
