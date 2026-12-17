# MultiSelectEditor

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:20

VTable 自定义多选编辑器

弹出浮层显示 checkbox 列表，支持 toggle 多选；禁用的选项不可勾选。
结束编辑时以选中 id 列表（逗号分隔）写回单元格，并通过 onCommit 回调给出 id 数组。
未显式传入初始选中时，从单元格 origin 值读取。

## Extends

- [`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md)

## Constructors

### Constructor

```ts
new MultiSelectEditor(
   options,
   selectedIds?,
   onCommit?
): MultiSelectEditor;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:33

创建多选编辑器

#### Parameters

| Parameter      | Type                                                                           | Description                                                         |
| -------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `options`      | [`MultiSelectOption`](/api/rx-model-angular/interfaces/MultiSelectOption.md)[] | 全部可选项                                                          |
| `selectedIds?` | `string`[] \| `null`                                                           | 初始选中的选项 ID；不传（null / undefined）时从单元格 origin 值读取 |
| `onCommit?`    | (`ids`) => `void`                                                              | 结束编辑时的提交回调，收到当前选中的 ID 列表                        |

#### Returns

`MultiSelectEditor`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`constructor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#constructor)

## Properties

### container \{#container\}

```ts
protected container: HTMLElement | null;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:67

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`container`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#container)

---

### editCol \{#editcol\}

```ts
protected editCol: number;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:71

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`editCol`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#editcol)

---

### editorType \{#editortype\}

```ts
readonly editorType: "multiselect-editor" = "multiselect-editor";
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:25

VTable 编辑器类型标识（注册到 VTable 的编辑器名）

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`editorType`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#editortype)

---

### editRow \{#editrow\}

```ts
protected editRow: number;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:72

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`editRow`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#editrow)

---

### messages \{#messages\}

```ts
protected readonly messages: ModelEditorI18n;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:66

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`messages`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#messages)

---

### table \{#table\}

```ts
protected table:
  | {
  getCellOriginValue(col, row): unknown;
}
  | null;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:68

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`table`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#table)

## Accessors

### focusedIndex \{#focusedindex\}

#### Get Signature

```ts
get protected focusedIndex(): number;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:75

##### Returns

`number`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`focusedIndex`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#focusedindex)

---

### initialFocusIndex \{#initialfocusindex\}

#### Get Signature

```ts
get protected initialFocusIndex(): number;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:22

##### Returns

`number`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`initialFocusIndex`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#initialfocusindex)

---

### itemCount \{#itemcount\}

#### Get Signature

```ts
get protected itemCount(): number;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:23

##### Returns

`number`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`itemCount`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#itemcount)

## Methods

### adjustPosition() \{#adjustposition\}

```ts
adjustPosition(rect): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:89

根据新的单元格矩形重新定位浮层面板

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `rect`    | `RectProps` |

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`adjustPosition`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#adjustposition)

---

### buildRows() \{#buildrows\}

```ts
protected buildRows(panel): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:40

#### Parameters

| Parameter | Type             |
| --------- | ---------------- |
| `panel`   | `HTMLDivElement` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`buildRows`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#buildrows)

---

### close() \{#close\}

```ts
protected close(): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:96

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`close`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#close)

---

### getValue() \{#getvalue\}

```ts
getValue(): string;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:39

返回当前选中选项的 id，以逗号加空格拼接（存储值口径，非显示名）

#### Returns

`string`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`getValue`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#getvalue)

---

### isEditorElement() \{#iseditorelement\}

```ts
isEditorElement(target): boolean;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:87

判断目标元素是否属于浮层面板

#### Parameters

| Parameter | Type          |
| --------- | ------------- |
| `target`  | `HTMLElement` |

#### Returns

`boolean`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`isEditorElement`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#iseditorelement)

---

### onDeleteKey() \{#ondeletekey\}

```ts
protected onDeleteKey(): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:95

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onDeleteKey`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#ondeletekey)

---

### onEnd() \{#onend\}

```ts
onEnd(): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:37

结束编辑时以当前选中的 ID 列表触发提交回调

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onEnd`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#onend)

---

### onFocusChange() \{#onfocuschange\}

```ts
protected onFocusChange(idx, prev): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:42

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |
| `prev`    | `number` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onFocusChange`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#onfocuschange)

---

### onRowClick() \{#onrowclick\}

```ts
protected onRowClick(idx): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:41

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onRowClick`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#onrowclick)

---

### onStart() \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/multiselect-editor.d.ts:35

打开浮层：无显式初始选中时从单元格 origin 值解析已选 id

#### Parameters

| Parameter | Type                                 |
| --------- | ------------------------------------ |
| `ctx`     | `EditContext`&lt;`string`, `any`&gt; |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onStart`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#onstart)

---

### refocusTable() \{#refocustable\}

```ts
protected refocusTable(): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:97

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`refocusTable`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#refocustable)

---

### rowAt() \{#rowat\}

```ts
protected rowAt(idx): HTMLElement | null;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:93

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`HTMLElement` \| `null`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`rowAt`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#rowat)

---

### setFocused() \{#setfocused\}

```ts
protected setFocused(idx): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:94

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`setFocused`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#setfocused)
