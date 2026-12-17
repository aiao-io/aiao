# EntityTableComponent

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L82)

通用实体数据表格组件

基于 VTable 提供高性能表格渲染，支持：

- 单元格编辑（文本、开关、复选框、下拉）
- 剪贴板操作（Ctrl+C/V，TSV 格式）
- 拖拽排序
- 键盘导航（Enter 切换开关，Delete 清空单元格）
- 行级键盘入口（画布之外的无障碍行：逐行定位、Enter 查看、删除按钮，US-546）
- 主题系统（daisyUI CSS 变量）
- 校验错误 tooltip

## Implements

- `OnDestroy`
- [`EntityTableHandle`](/api/rx-model-angular/interfaces/EntityTableHandle.md)

## Constructors

### Constructor

```ts
new EntityTableComponent(): EntityTableComponent;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L157)

#### Returns

`EntityTableComponent`

## Properties

### batchUpdated \{#batchupdated\}

```ts
readonly batchUpdated: OutputEmitterRef<BatchChangeItem[]>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L135)

---

### cellChanged \{#cellchanged\}

```ts
readonly cellChanged: OutputEmitterRef<CellChangeEvent>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L130)

---

### cellClearable \{#cellclearable\}

```ts
readonly cellClearable: InputSignal<((record, field) => boolean) | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L121)

业务层回调判断单元格是否可清空（返回 false 跳过），替代领域特定的硬编码逻辑

---

### cellErrorDetector \{#cellerrordetector\}

```ts
readonly cellErrorDetector: InputSignal<((record, field) => string | null) | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L118)

---

### cellTooltip \{#celltooltip\}

```ts
readonly cellTooltip: WritableSignal<
  | {
  content: string;
  x: number;
  y: number;
}
  | null>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:143](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L143)

---

### columns \{#columns\}

```ts
readonly columns: InputSignal<ColumnsDefine | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L113)

---

### headerHeight \{#headerheight\}

```ts
readonly headerHeight: WritableSignal<number>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L144)

---

### iconClicked \{#iconclicked\}

```ts
readonly iconClicked: OutputEmitterRef<{
  name: string;
  record: EntityTableRecord;
}>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L134)

非删除类图标点击（行级键盘入口的 Enter 与查看按钮交出 `view-action`）。

---

### idField \{#idfield\}

```ts
readonly idField: InputSignal<string>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L115)

---

### isDarkMode \{#isdarkmode\}

```ts
readonly isDarkMode: InputSignal<boolean | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L114)

---

### loading \{#loading\}

```ts
readonly loading: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L119)

---

### loadingMore \{#loadingmore\}

```ts
readonly loadingMore: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L125)

加载更多中状态（已有数据，底部小 spinner，不拦截滚动）

---

### loadMore \{#loadmore\}

```ts
readonly loadMore: InputSignal<(() => void) | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L123)

触底时加载更多数据的回调，由表格内部在滚动到底部时调用

---

### nonClearableFields \{#nonclearablefields\}

```ts
readonly nonClearableFields: InputSignal<ReadonlySet<string>>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L116)

---

### readonlyEditToast \{#readonlyedittoast\}

```ts
protected readonly readonlyEditToast: Toaster<ToastContent>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L105)

---

### records \{#records\}

```ts
readonly records: InputSignal<EntityTableRecord[]>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L112)

---

### rowDeleted \{#rowdeleted\}

```ts
readonly rowDeleted: OutputEmitterRef<EntityTableRecord>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L132)

行删除（delete-action 图标，或行级键盘入口的删除按钮）。

---

### rowDragEnabled \{#rowdragenabled\}

```ts
readonly rowDragEnabled: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L127)

是否显示行拖动手柄，缺省 `true`；运行时切换即时生效（建表需开启 `rowSeriesNumber.dragOrder`）

---

### rowMoved \{#rowmoved\}

```ts
readonly rowMoved: OutputEmitterRef<RowMoveEvent>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L138)

单行拖放：被拖行与落点前后邻居（US-028）

---

### rowNavHost \{#rownavhost\}

```ts
readonly rowNavHost: Signal<ElementRef<HTMLDivElement> | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L109)

行级键盘入口的宿主：在画布挂载容器之外，键盘事件不进画布的 keydown 处理（US-546）。

---

### rowReordered \{#rowreordered\}

```ts
readonly rowReordered: OutputEmitterRef<string[]>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L136)

---

### scrollNearBottom \{#scrollnearbottom\}

```ts
readonly scrollNearBottom: OutputEmitterRef<void>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L139)

---

### sortClicked \{#sortclicked\}

```ts
readonly sortClicked: OutputEmitterRef<{
  field: unknown;
  order: unknown;
}>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L141)

列头排序点击；业务层接管查询排序，表格不执行客户端排序

---

### tableContainer \{#tablecontainer\}

```ts
readonly tableContainer: Signal<ElementRef<HTMLDivElement> | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L107)

---

### tableOptions \{#tableoptions\}

```ts
readonly tableOptions: InputSignal<Partial<ListTableConstructorOptions> | undefined>;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L117)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L153)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L150)

##### Returns

(`key`, `params?`) => `string`

---

### tableInstance \{#tableinstance\}

#### Get Signature

```ts
get tableInstance(): ListTableAll | null;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L146)

当前 VTable 表格实例；未初始化时为 `null`。

##### Returns

`ListTableAll` \| `null`

当前 VTable 表格实例；未初始化时为 `null`。

#### Implementation of

[`EntityTableHandle`](/api/rx-model-angular/interfaces/EntityTableHandle.md).[`tableInstance`](/api/rx-model-angular/interfaces/EntityTableHandle.md#tableinstance)

## Methods

### changeCellValue() \{#changecellvalue\}

```ts
changeCellValue(
   col,
   row,
   value
): void;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:223](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L223)

从业务层回滚单元格值（校验失败时恢复原值）。
避免外部直接访问 tableInstance。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `col`     | `number`  |
| `row`     | `number`  |
| `value`   | `unknown` |

#### Returns

`void`

#### Implementation of

[`EntityTableHandle`](/api/rx-model-angular/interfaces/EntityTableHandle.md).[`changeCellValue`](/api/rx-model-angular/interfaces/EntityTableHandle.md#changecellvalue)

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L249)

A callback method that performs custom clean-up, invoked immediately
before a directive, pipe, or service instance is destroyed.

#### Returns

`void`

#### Implementation of

`OnDestroy.ngOnDestroy`

---

### redrawTheme() \{#redrawtheme\}

```ts
redrawTheme(): void;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L227)

用当前暗色模式与 CSS 变量重绘主题。

#### Returns

`void`

#### Implementation of

[`EntityTableHandle`](/api/rx-model-angular/interfaces/EntityTableHandle.md).[`redrawTheme`](/api/rx-model-angular/interfaces/EntityTableHandle.md#redrawtheme)

---

### restoreRecords() \{#restorerecords\}

```ts
restoreRecords(): void;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:234](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L234)

把行恢复成最近一次交给表格的顺序（拖放被拒或落库失败时调用）。

#### Returns

`void`

#### Implementation of

[`EntityTableHandle`](/api/rx-model-angular/interfaces/EntityTableHandle.md).[`restoreRecords`](/api/rx-model-angular/interfaces/EntityTableHandle.md#restorerecords)

---

### restoreRowFocus() \{#restorerowfocus\}

```ts
restoreRowFocus(options?): void;
```

Defined in: [rx-model-angular/src/entity-table/entity-table/entity-table.component.ts:245](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-table/entity-table/entity-table.component.ts#L245)

关闭由行级键盘入口打开的详情或删除确认之后，把焦点放回原来那一行（按记录标识）。

#### Parameters

| Parameter  | Type                                                                                   | Description                                                      |
| ---------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `options?` | [`RestoreRowFocusOptions`](/api/rx-model-angular/interfaces/RestoreRowFocusOptions.md) | 回位选项；`removed: true` 表示这条记录已确认删除，焦点落到相邻行 |

#### Returns

`void`

#### Implementation of

[`EntityTableHandle`](/api/rx-model-angular/interfaces/EntityTableHandle.md).[`restoreRowFocus`](/api/rx-model-angular/interfaces/EntityTableHandle.md#restorerowfocus)
