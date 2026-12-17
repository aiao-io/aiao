# QueryTableComponent

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L40)

集成查询构建器的实体表格组件

在实体表格上方提供筛选区域位置（通过内容投影），
将 rx-query-builder 的查询结果传递给底层 EntityTableComponent。

使用方式：

```html
<rx-query-table [columns]="columns" [records]="filteredRecords()">
  <div filterBar>
    <rx-query-builder (queryChange)="onQueryChange($event)" [fields]="fields" />
  </div>
  <div emptyState>暂无数据</div>
</rx-query-table>
```

## Implements

- [`QueryTableHandle`](/api/rx-model-angular/type-aliases/QueryTableHandle.md)

## Constructors

### Constructor

```ts
new QueryTableComponent(): QueryTableComponent;
```

#### Returns

`QueryTableComponent`

## Properties

### batchUpdated \{#batchupdated\}

```ts
readonly batchUpdated: OutputEmitterRef<BatchChangeItem[]>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L69)

---

### cellChanged \{#cellchanged\}

```ts
readonly cellChanged: OutputEmitterRef<CellChangeEvent>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L66)

---

### cellClearable \{#cellclearable\}

```ts
readonly cellClearable: InputSignal<((record, field) => boolean) | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L49)

业务层回调判断单元格是否可清空

---

### cellErrorDetector \{#cellerrordetector\}

```ts
readonly cellErrorDetector: InputSignal<((record, field) => string | null) | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L46)

---

### columns \{#columns\}

```ts
readonly columns: InputSignal<ColumnsDefine | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L42)

---

### entityTable \{#entitytable\}

```ts
readonly entityTable: Signal<EntityTableComponent | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L76)

---

### filteredCount \{#filteredcount\}

```ts
readonly filteredCount: InputSignal<number | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L56)

筛选后结果数

---

### iconClicked \{#iconclicked\}

```ts
readonly iconClicked: OutputEmitterRef<{
  name: string;
  record: EntityTableRecord;
}>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L68)

---

### idField \{#idfield\}

```ts
readonly idField: InputSignal<string>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L43)

---

### isDarkMode \{#isdarkmode\}

```ts
readonly isDarkMode: InputSignal<boolean | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L47)

---

### loading \{#loading\}

```ts
readonly loading: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L58)

是否显示加载状态

---

### loadingMore \{#loadingmore\}

```ts
readonly loadingMore: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L60)

加载更多中（已有数据，底部小 spinner，不拦截滚动）

---

### loadMore \{#loadmore\}

```ts
readonly loadMore: InputSignal<(() => void) | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L62)

触底时加载更多数据的回调，透传给 EntityTableComponent

---

### nonClearableFields \{#nonclearablefields\}

```ts
readonly nonClearableFields: InputSignal<ReadonlySet<string>>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L44)

---

### queryActive \{#queryactive\}

```ts
readonly queryActive: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L52)

查询条件是否激活（显示筛选状态标签）

---

### records \{#records\}

```ts
readonly records: InputSignal<EntityTableRecord[]>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L41)

---

### rowDeleted \{#rowdeleted\}

```ts
readonly rowDeleted: OutputEmitterRef<EntityTableRecord>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L67)

---

### rowDragEnabled \{#rowdragenabled\}

```ts
readonly rowDragEnabled: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L64)

是否显示行拖动手柄，缺省 `true`，透传给 EntityTableComponent

---

### rowMoved \{#rowmoved\}

```ts
readonly rowMoved: OutputEmitterRef<RowMoveEvent>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L72)

单行拖放：被拖行与落点前后邻居

---

### rowReordered \{#rowreordered\}

```ts
readonly rowReordered: OutputEmitterRef<string[]>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L70)

---

### scrollNearBottom \{#scrollnearbottom\}

```ts
readonly scrollNearBottom: OutputEmitterRef<void>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L73)

---

### sortClicked \{#sortclicked\}

```ts
readonly sortClicked: OutputEmitterRef<{
  field: unknown;
  order: unknown;
}>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L74)

---

### statusText \{#statustext\}

```ts
readonly statusText: Signal<string>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L78)

---

### tableOptions \{#tableoptions\}

```ts
readonly tableOptions: InputSignal<Partial<ListTableConstructorOptions> | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L45)

---

### totalCount \{#totalcount\}

```ts
readonly totalCount: InputSignal<number | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L54)

结果总数（显示在筛选状态栏中）

## Accessors

### tableInstance \{#tableinstance\}

#### Get Signature

```ts
get tableInstance(): ListTableAll | null;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L86)

当前 VTable 表格实例；未初始化时为 `null`。

##### Returns

`ListTableAll` \| `null`

#### Implementation of

`QueryTableHandle.tableInstance`

## Methods

### changeCellValue() \{#changecellvalue\}

```ts
changeCellValue(
   col,
   row,
   value
): void;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L90)

从业务层回滚单元格值（校验失败时恢复原值）。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `col`     | `number`  |
| `row`     | `number`  |
| `value`   | `unknown` |

#### Returns

`void`

#### Implementation of

`QueryTableHandle.changeCellValue`

---

### redrawTheme() \{#redrawtheme\}

```ts
redrawTheme(): void;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L94)

用当前暗色模式与 CSS 变量重绘主题。

#### Returns

`void`

#### Implementation of

`QueryTableHandle.redrawTheme`

---

### restoreRecords() \{#restorerecords\}

```ts
restoreRecords(): void;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L99)

把行恢复成最近一次交给表格的顺序（委托给内部实体表格）

#### Returns

`void`

#### Implementation of

`QueryTableHandle.restoreRecords`

---

### restoreRowFocus() \{#restorerowfocus\}

```ts
restoreRowFocus(options?): void;
```

Defined in: [rx-model-angular/src/entity-table/query-table/query-table.component.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/query-table/query-table.component.ts#L104)

关闭由行级键盘入口打开的对话框后把焦点放回原来那一行（委托给内部实体表格）

#### Parameters

| Parameter  | Type                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- |
| `options?` | [`RestoreRowFocusOptions`](/api/rx-model-angular/interfaces/RestoreRowFocusOptions.md) |

#### Returns

`void`

#### Implementation of

`QueryTableHandle.restoreRowFocus`
