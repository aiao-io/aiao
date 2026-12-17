# buildEditableColumns()

```ts
function buildEditableColumns(source, options?): ColumnDefine[];
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L136)

根据 EntityMetadata 构建可编辑的 VTable 列定义

按照以下顺序排列列：

1. ID 列
2. 普通属性列（跳过 SKIP_FIELDS 和 DISPLAY_ONLY_FIELDS）
3. 计算属性列
4. 外键关系列
5. createdAt / updatedAt 系统时间列
6. 操作列（查看 + 删除；删除按行派生，见 [deriveRowCapabilities](/api/rx-model/functions/deriveRowCapabilities.md)：简写看实体的 `permissions.delete`，
   规则形式看这一行的作用域与 `grants`）

## Parameters

| Parameter  | Type                                                                                     | Description  |
| ---------- | ---------------------------------------------------------------------------------------- | ------------ |
| `source`   | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                               | 实体元数据   |
| `options?` | [`BuildEditableColumnsOptions`](/api/rx-model/interfaces/BuildEditableColumnsOptions.md) | 可选构建选项 |

## Returns

`ColumnDefine`[]

可编辑的列定义数组
