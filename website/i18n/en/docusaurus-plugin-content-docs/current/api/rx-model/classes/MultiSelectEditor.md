# MultiSelectEditor

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L37)

VTable 自定义多选编辑器

弹出浮层显示 checkbox 列表，支持 toggle 多选；禁用的选项不可勾选。
结束编辑时以选中 id 列表（逗号分隔）写回单元格，并通过 onCommit 回调给出 id 数组。
未显式传入初始选中时，从单元格 origin 值读取。

## Extends

- [`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md)

## Constructors

### Constructor

```ts
new MultiSelectEditor(
   options,
   selectedIds?,
   onCommit?
): MultiSelectEditor;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L61)

创建多选编辑器

#### Parameters

| Parameter      | Type                                                                   | Description                                                         |
| -------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `options`      | [`MultiSelectOption`](/api/rx-model/interfaces/MultiSelectOption.md)[] | 全部可选项                                                          |
| `selectedIds?` | `string`[] \| `null`                                                   | 初始选中的选项 ID；不传（null / undefined）时从单元格 origin 值读取 |
| `onCommit?`    | (`ids`) => `void`                                                      | 结束编辑时的提交回调，收到当前选中的 ID 列表                        |

#### Returns

`MultiSelectEditor`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`constructor`](/api/rx-model/classes/GlobalOverlayEditor.md#constructor)

## Properties

### container \{#container\}

```ts
protected container: HTMLElement | null = null;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L102)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`container`](/api/rx-model/classes/GlobalOverlayEditor.md#container)

---

### editCol \{#editcol\}

```ts
protected editCol: number = 0;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L104)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`editCol`](/api/rx-model/classes/GlobalOverlayEditor.md#editcol)

---

### editorType \{#editortype\}

```ts
readonly editorType: "multiselect-editor" = 'multiselect-editor';
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L52)

VTable 编辑器类型标识（注册到 VTable 的编辑器名）

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`editorType`](/api/rx-model/classes/GlobalOverlayEditor.md#editortype)

---

### editRow \{#editrow\}

```ts
protected editRow: number = 0;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L105)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`editRow`](/api/rx-model/classes/GlobalOverlayEditor.md#editrow)

---

### messages \{#messages\}

```ts
protected readonly messages: ModelEditorI18n;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L100)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`messages`](/api/rx-model/classes/GlobalOverlayEditor.md#messages)

---

### table \{#table\}

```ts
protected table:
  | {
  getCellOriginValue(col, row): unknown;
}
  | null = null;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L103)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`table`](/api/rx-model/classes/GlobalOverlayEditor.md#table)

## Accessors

### focusedIndex \{#focusedindex\}

#### Get Signature

```ts
get protected focusedIndex(): number;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L110)

##### Returns

`number`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`focusedIndex`](/api/rx-model/classes/GlobalOverlayEditor.md#focusedindex)

---

### initialFocusIndex \{#initialfocusindex\}

#### Get Signature

```ts
get protected initialFocusIndex(): number;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L43)

##### Returns

`number`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`initialFocusIndex`](/api/rx-model/classes/GlobalOverlayEditor.md#initialfocusindex)

---

### itemCount \{#itemcount\}

#### Get Signature

```ts
get protected itemCount(): number;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L47)

##### Returns

`number`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`itemCount`](/api/rx-model/classes/GlobalOverlayEditor.md#itemcount)

## Methods

### adjustPosition() \{#adjustposition\}

```ts
adjustPosition(rect): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L212)

根据新的单元格矩形重新定位浮层面板

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `rect`    | `RectProps` |

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`adjustPosition`](/api/rx-model/classes/GlobalOverlayEditor.md#adjustposition)

---

### buildRows() \{#buildrows\}

```ts
protected buildRows(panel): void;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L89)

#### Parameters

| Parameter | Type             |
| --------- | ---------------- |
| `panel`   | `HTMLDivElement` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`buildRows`](/api/rx-model/classes/GlobalOverlayEditor.md#buildrows)

---

### close() \{#close\}

```ts
protected close(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:235](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L235)

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`close`](/api/rx-model/classes/GlobalOverlayEditor.md#close)

---

### getValue() \{#getvalue\}

```ts
getValue(): string;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L85)

返回当前选中选项的 id，以逗号加空格拼接（存储值口径，非显示名）

#### Returns

`string`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`getValue`](/api/rx-model/classes/GlobalOverlayEditor.md#getvalue)

---

### isEditorElement() \{#iseditorelement\}

```ts
isEditorElement(target): boolean;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L207)

判断目标元素是否属于浮层面板

#### Parameters

| Parameter | Type          |
| --------- | ------------- |
| `target`  | `HTMLElement` |

#### Returns

`boolean`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`isEditorElement`](/api/rx-model/classes/GlobalOverlayEditor.md#iseditorelement)

---

### onDeleteKey() \{#ondeletekey\}

```ts
protected onDeleteKey(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:231](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L231)

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onDeleteKey`](/api/rx-model/classes/GlobalOverlayEditor.md#ondeletekey)

---

### onEnd() \{#onend\}

```ts
onEnd(): void;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L79)

结束编辑时以当前选中的 ID 列表触发提交回调

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onEnd`](/api/rx-model/classes/GlobalOverlayEditor.md#onend)

---

### onFocusChange() \{#onfocuschange\}

```ts
protected onFocusChange(idx, prev): void;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L164)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |
| `prev`    | `number` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onFocusChange`](/api/rx-model/classes/GlobalOverlayEditor.md#onfocuschange)

---

### onRowClick() \{#onrowclick\}

```ts
protected onRowClick(idx): void;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L151)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onRowClick`](/api/rx-model/classes/GlobalOverlayEditor.md#onrowclick)

---

### onStart() \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: [rx-model/src/entity-table/editors/multiselect-editor.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/multiselect-editor.ts#L70)

打开浮层：无显式初始选中时从单元格 origin 值解析已选 id

#### Parameters

| Parameter | Type                                 |
| --------- | ------------------------------------ |
| `ctx`     | `EditContext`&lt;`string`, `any`&gt; |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onStart`](/api/rx-model/classes/GlobalOverlayEditor.md#onstart)

---

### refocusTable() \{#refocustable\}

```ts
protected refocusTable(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L240)

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`refocusTable`](/api/rx-model/classes/GlobalOverlayEditor.md#refocustable)

---

### rowAt() \{#rowat\}

```ts
protected rowAt(idx): HTMLElement | null;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:220](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L220)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`HTMLElement` \| `null`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`rowAt`](/api/rx-model/classes/GlobalOverlayEditor.md#rowat)

---

### setFocused() \{#setfocused\}

```ts
protected setFocused(idx): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L224)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`setFocused`](/api/rx-model/classes/GlobalOverlayEditor.md#setfocused)
