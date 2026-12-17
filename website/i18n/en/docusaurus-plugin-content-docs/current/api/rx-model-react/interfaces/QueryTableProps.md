# QueryTableProps

Defined in: [rx-model-react/src/entity-table/query-table.tsx:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L24)

[QueryTable](/api/rx-model-react/variables/QueryTable.md) 的 props。

## Properties

### cellClearable? \{#cellclearable\}

```ts
cellClearable?: (record, field) => boolean;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L40)

业务层回调判断单元格是否可清空。

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `record`  | `Record`&lt;`string`, `unknown`&gt; |
| `field`   | `string`                            |

#### Returns

`boolean`

---

### cellErrorDetector? \{#cellerrordetector\}

```ts
cellErrorDetector?: (record, field) => string | null;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L36)

单元格错误检测器。

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `record`  | [`EntityTableRecord`](/api/rx-model-react/interfaces/EntityTableRecord.md) |
| `field`   | `string`                                                                   |

#### Returns

`string` \| `null`

---

### columns \{#columns\}

```ts
columns: ColumnsDefine;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L28)

列定义。

---

### emptyState? \{#emptystate\}

```ts
emptyState?: ReactNode;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L56)

空态插槽（对应 Angular 的 `[emptyState]` 内容投影）。

---

### filterBar? \{#filterbar\}

```ts
filterBar?: ReactNode;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L54)

筛选栏插槽（对应 Angular 的 `[filterBar]` 内容投影）。

---

### filteredCount? \{#filteredcount\}

```ts
filteredCount?: number;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L46)

筛选后结果数。

---

### idField? \{#idfield\}

```ts
idField?: string;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L30)

主键字段名，缺省 `'id'`。

---

### isDarkMode? \{#isdarkmode\}

```ts
isDarkMode?: boolean;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L38)

暗色模式；缺省时自动探测。

---

### loading? \{#loading\}

```ts
loading?: boolean;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L48)

是否显示加载状态。

---

### loadingMore? \{#loadingmore\}

```ts
loadingMore?: boolean;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L50)

加载更多中。

---

### loadMore? \{#loadmore\}

```ts
loadMore?: () => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L52)

触底时加载更多数据的回调，透传给 EntityTable。

#### Returns

`void`

---

### nonClearableFields? \{#nonclearablefields\}

```ts
nonClearableFields?: ReadonlySet<string>;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L32)

不可清空的字段集合。

---

### onBatchUpdated? \{#onbatchupdated\}

```ts
onBatchUpdated?: (mutations) => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L64)

批量变更。

#### Parameters

| Parameter   | Type                                                                     |
| ----------- | ------------------------------------------------------------------------ |
| `mutations` | [`BatchChangeItem`](/api/rx-model-react/interfaces/BatchChangeItem.md)[] |

#### Returns

`void`

---

### onCellChanged? \{#oncellchanged\}

```ts
onCellChanged?: (event) => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L58)

单元格变更。

#### Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `event`   | [`CellChangeEvent`](/api/rx-model-react/interfaces/CellChangeEvent.md) |

#### Returns

`void`

---

### onIconClicked? \{#oniconclicked\}

```ts
onIconClicked?: (event) => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L62)

非删除类图标点击。

#### Parameters

| Parameter      | Type                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------- |
| `event`        | \{ `name`: `string`; `record`: [`EntityTableRecord`](/api/rx-model-react/interfaces/EntityTableRecord.md); \} |
| `event.name`   | `string`                                                                                                      |
| `event.record` | [`EntityTableRecord`](/api/rx-model-react/interfaces/EntityTableRecord.md)                                    |

#### Returns

`void`

---

### onRowDeleted? \{#onrowdeleted\}

```ts
onRowDeleted?: (record) => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L60)

行删除。

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `record`  | [`EntityTableRecord`](/api/rx-model-react/interfaces/EntityTableRecord.md) |

#### Returns

`void`

---

### onRowMoved? \{#onrowmoved\}

```ts
onRowMoved?: (move) => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L70)

单行拖放：被拖行与落点前后邻居。

#### Parameters

| Parameter | Type                                                             |
| --------- | ---------------------------------------------------------------- |
| `move`    | [`RowMoveEvent`](/api/rx-model-react/interfaces/RowMoveEvent.md) |

#### Returns

`void`

---

### onRowReordered? \{#onrowreordered\}

```ts
onRowReordered?: (orderedIds) => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L66)

行重排。

#### Parameters

| Parameter    | Type       |
| ------------ | ---------- |
| `orderedIds` | `string`[] |

#### Returns

`void`

---

### onScrollNearBottom? \{#onscrollnearbottom\}

```ts
onScrollNearBottom?: () => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L72)

触底且未提供 loadMore 时输出。

#### Returns

`void`

---

### onSortClicked? \{#onsortclicked\}

```ts
onSortClicked?: (event) => void;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L74)

列头排序点击。

#### Parameters

| Parameter     | Type                                          |
| ------------- | --------------------------------------------- |
| `event`       | \{ `field`: `unknown`; `order`: `unknown`; \} |
| `event.field` | `unknown`                                     |
| `event.order` | `unknown`                                     |

#### Returns

`void`

---

### queryActive? \{#queryactive\}

```ts
queryActive?: boolean;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L42)

查询条件是否激活（显示筛选状态标签）。

---

### records \{#records\}

```ts
records: EntityTableRecord[];
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L26)

表格记录。

---

### rowDragEnabled? \{#rowdragenabled\}

```ts
rowDragEnabled?: boolean;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L68)

是否显示行拖动手柄，缺省 `true`。

---

### tableOptions? \{#tableoptions\}

```ts
tableOptions?: Partial<ListTableConstructorOptions>;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L34)

透传给 VTable 的额外表格选项。

---

### totalCount? \{#totalcount\}

```ts
totalCount?: number;
```

Defined in: [rx-model-react/src/entity-table/query-table.tsx:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-table/query-table.tsx#L44)

结果总数（显示在筛选状态栏中）。
