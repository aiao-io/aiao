# buildTableOptions()

```ts
function buildTableOptions(records, columns, isDarkMode, options?): ListTableConstructorOptions;
```

Defined in: [rx-model/src/entity-table/vtable/table-factory.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-factory.ts#L71)

构建 ListTable 初始化选项

## Parameters

| Parameter    | Type                                                                   | Description                    |
| ------------ | ---------------------------------------------------------------------- | ------------------------------ |
| `records`    | [`EntityTableRecord`](/api/rx-model/interfaces/EntityTableRecord.md)[] | 表格行数据                     |
| `columns`    | `ColumnsDefine` \| `undefined`                                         | 列定义                         |
| `isDarkMode` | `boolean`                                                              | 是否暗色主题                   |
| `options?`   | `Partial`&lt;`ListTableConstructorOptions`&gt;                         | 额外选项（可选），覆盖默认配置 |

## Returns

`ListTableConstructorOptions`

ListTable 构造选项
