# buildListViewTableOptions()

```ts
function buildListViewTableOptions(state, columns, i18n?): Partial<ListTableConstructorOptions>;
```

Defined in: packages/rx-model/dist/entity-list/list-view.d.ts:37

构造可折叠分组及已加载记录计数，不将当前页计数冒充全量统计。

## Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `state`   | [`ListViewState`](/api/rx-model-angular/interfaces/ListViewState.md) |
| `columns` | readonly `ColumnDefine`[]                                            |
| `i18n?`   | [`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)         |

## Returns

`Partial`&lt;`ListTableConstructorOptions`&gt;
