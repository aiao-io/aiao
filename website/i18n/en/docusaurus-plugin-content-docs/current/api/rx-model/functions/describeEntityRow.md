# describeEntityRow()

```ts
function describeEntityRow(record, columns, index, total, i18n?): string;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L107)

一行给读屏的可读名：位置（第几行、共几行）与前三个主要字段的值。

## Parameters

| Parameter | Type                                                                 | Description                         |
| --------- | -------------------------------------------------------------------- | ----------------------------------- |
| `record`  | [`EntityTableRecord`](/api/rx-model/interfaces/EntityTableRecord.md) | 行记录                              |
| `columns` | readonly `Column`[]                                                  | 表格列定义                          |
| `index`   | `number`                                                             | 行在已加载记录里的下标（从 0 开始） |
| `total`   | `number`                                                             | 已加载的行数                        |
| `i18n?`   | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)                 | 翻译运行时                          |

## Returns

`string`

本地化的行描述
