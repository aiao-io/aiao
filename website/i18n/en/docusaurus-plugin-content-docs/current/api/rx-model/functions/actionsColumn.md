# actionsColumn()

```ts
function actionsColumn(title, deleteLabel, canDelete, viewLabel?, options?): ColumnDefine;
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:728](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L728)

操作列：可选包含查看（view）和删除按钮

## Parameters

| Parameter     | Type                                                                           | Description                                                                       |
| ------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `title`       | `string`                                                                       | 列标题                                                                            |
| `deleteLabel` | `string`                                                                       | 删除按钮文案                                                                      |
| `canDelete`   | [`RecordDeletePredicate`](/api/rx-model/type-aliases/RecordDeletePredicate.md) | 逐行判定是否出删除按钮；与行是否只读无关（`update: 'system'` 的实体行只读仍可删） |
| `viewLabel?`  | `string`                                                                       | 查看按钮文案（可选，不传则只显示删除按钮，不可删的行因此无图标）                  |
| `options?`    | `Pick`&lt;`ColumnDefine`, `"maxWidth"`&gt;                                     | 操作列宽度选项，仅允许配置最大宽度                                                |

## Returns

`ColumnDefine`

操作列定义（不承载实体数据，带列级只读标记，粘贴 / 清空不写入）
