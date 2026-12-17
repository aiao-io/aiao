# createListTable()

```ts
function createListTable(container, records, columns, isDarkMode, options?, i18n?, onReadonlyEdit?): ListTableAll;
```

Defined in: [rx-model/src/entity-table/vtable/table-factory.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-factory.ts#L109)

创建 VTable ListTable 实例

## Parameters

| Parameter         | Type                                                                   | Description                    |
| ----------------- | ---------------------------------------------------------------------- | ------------------------------ |
| `container`       | `HTMLElement`                                                          | 挂载容器元素                   |
| `records`         | [`EntityTableRecord`](/api/rx-model/interfaces/EntityTableRecord.md)[] | 表格行数据                     |
| `columns`         | `ColumnsDefine` \| `undefined`                                         | 列定义                         |
| `isDarkMode`      | `boolean`                                                              | 是否暗色主题                   |
| `options?`        | `Partial`&lt;`ListTableConstructorOptions`&gt;                         | 额外选项（可选），覆盖默认配置 |
| `i18n?`           | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)                   | 翻译运行时                     |
| `onReadonlyEdit?` | (`message`) => `void`                                                  | 接收只读行的双击编辑提示       |

## Returns

`ListTableAll`

已注册基础编辑器的 ListTable 实例；接键盘焦点的隐藏输入框已补上可读名
