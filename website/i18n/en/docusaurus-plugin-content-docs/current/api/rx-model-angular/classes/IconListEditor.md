# ~~Class: IconListEditor~~

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:26

支持图标 + 文字的单选列表编辑器

## Deprecated

请改用 `EnumEditor`，传入包含 `icon` / `color` 字段的 `EnumItem` 数组。
`IconListEditor` 将在未来版本移除。

每项包含 lucide SVG 图标和本地化标签。
↑ ↓ 移动焦点，Enter / 点击选中并关闭，Esc 取消。

## Extends

- [`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md)

## Constructors

### Constructor

```ts
new IconListEditor(config): IconListEditor;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:37

创建图标列表编辑器

#### Parameters

| Parameter       | Type                                                                                        | Description                     |
| --------------- | ------------------------------------------------------------------------------------------- | ------------------------------- |
| `config`        | \{ `values`: [`IconLabeledItem`](/api/rx-model-angular/interfaces/IconLabeledItem.md)[]; \} | 编辑器配置（values 为条目列表） |
| `config.values` | [`IconLabeledItem`](/api/rx-model-angular/interfaces/IconLabeledItem.md)[]                  | -                               |

#### Returns

`IconListEditor`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`constructor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#constructor)

## Properties

### ~~container~~ \{#container\}

```ts
protected container: HTMLElement | null;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:67

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`container`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#container)

---

### ~~editCol~~ \{#editcol\}

```ts
protected editCol: number;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:71

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`editCol`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#editcol)

---

### ~~editorType~~ \{#editortype\}

```ts
readonly editorType: "icon-list" = "icon-list";
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:31

VTable 编辑器类型标识（注册到 VTable 的编辑器名）

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`editorType`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#editortype)

---

### ~~editRow~~ \{#editrow\}

```ts
protected editRow: number;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:72

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`editRow`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#editrow)

---

### ~~messages~~ \{#messages\}

```ts
protected readonly messages: ModelEditorI18n;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:66

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`messages`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#messages)

---

### ~~table~~ \{#table\}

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

### ~~focusedIndex~~ \{#focusedindex\}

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

### ~~initialFocusIndex~~ \{#initialfocusindex\}

#### Get Signature

```ts
get protected initialFocusIndex(): number;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:28

##### Returns

`number`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`initialFocusIndex`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#initialfocusindex)

---

### ~~itemCount~~ \{#itemcount\}

#### Get Signature

```ts
get protected itemCount(): number;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:29

##### Returns

`number`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`itemCount`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#itemcount)

## Methods

### ~~adjustPosition()~~ \{#adjustposition\}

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

### ~~buildRows()~~ \{#buildrows\}

```ts
protected buildRows(panel): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:45

#### Parameters

| Parameter | Type             |
| --------- | ---------------- |
| `panel`   | `HTMLDivElement` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`buildRows`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#buildrows)

---

### ~~close()~~ \{#close\}

```ts
protected close(): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:96

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`close`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#close)

---

### ~~getValue()~~ \{#getvalue\}

```ts
getValue(): string;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:43

返回当前选中的条目值

#### Returns

`string`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`getValue`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#getvalue)

---

### ~~isEditorElement()~~ \{#iseditorelement\}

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

### ~~onDeleteKey()~~ \{#ondeletekey\}

```ts
protected onDeleteKey(): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:44

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onDeleteKey`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#ondeletekey)

---

### ~~onEnd()~~ \{#onend\}

```ts
onEnd(): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:83

关闭浮层：移除面板并注销全局鼠标/键盘监听

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onEnd`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#onend)

---

### ~~onFocusChange()~~ \{#onfocuschange\}

```ts
protected onFocusChange(idx, prev): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:47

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

### ~~onRowClick()~~ \{#onrowclick\}

```ts
protected onRowClick(idx): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:46

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onRowClick`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#onrowclick)

---

### ~~onStart()~~ \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/icon-list-editor.d.ts:41

初始化编辑：解析当前值；不在候选列表中时回退到单元格原始值

#### Parameters

| Parameter | Type                                 |
| --------- | ------------------------------------ |
| `ctx`     | `EditContext`&lt;`string`, `any`&gt; |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`onStart`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#onstart)

---

### ~~refocusTable()~~ \{#refocustable\}

```ts
protected refocusTable(): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:97

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model-angular/classes/GlobalOverlayEditor.md).[`refocusTable`](/api/rx-model-angular/classes/GlobalOverlayEditor.md#refocustable)

---

### ~~rowAt()~~ \{#rowat\}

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

### ~~setFocused()~~ \{#setfocused\}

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
