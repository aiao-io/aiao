# ~~Class: IconListEditor~~

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L28)

支持图标 + 文字的单选列表编辑器

## Deprecated

请改用 `EnumEditor`，传入包含 `icon` / `color` 字段的 `EnumItem` 数组。
`IconListEditor` 将在未来版本移除。

每项包含 lucide SVG 图标和本地化标签。
↑ ↓ 移动焦点，Enter / 点击选中并关闭，Esc 取消。

## Extends

- [`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md)

## Constructors

### Constructor

```ts
new IconListEditor(config): IconListEditor;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L48)

创建图标列表编辑器

#### Parameters

| Parameter       | Type                                                                                | Description                     |
| --------------- | ----------------------------------------------------------------------------------- | ------------------------------- |
| `config`        | \{ `values`: [`IconLabeledItem`](/api/rx-model/interfaces/IconLabeledItem.md)[]; \} | 编辑器配置（values 为条目列表） |
| `config.values` | [`IconLabeledItem`](/api/rx-model/interfaces/IconLabeledItem.md)[]                  | -                               |

#### Returns

`IconListEditor`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`constructor`](/api/rx-model/classes/GlobalOverlayEditor.md#constructor)

## Properties

### ~~container~~ \{#container\}

```ts
protected container: HTMLElement | null = null;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L102)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`container`](/api/rx-model/classes/GlobalOverlayEditor.md#container)

---

### ~~editCol~~ \{#editcol\}

```ts
protected editCol: number = 0;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L104)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`editCol`](/api/rx-model/classes/GlobalOverlayEditor.md#editcol)

---

### ~~editorType~~ \{#editortype\}

```ts
readonly editorType: "icon-list" = 'icon-list';
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L41)

VTable 编辑器类型标识（注册到 VTable 的编辑器名）

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`editorType`](/api/rx-model/classes/GlobalOverlayEditor.md#editortype)

---

### ~~editRow~~ \{#editrow\}

```ts
protected editRow: number = 0;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L105)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`editRow`](/api/rx-model/classes/GlobalOverlayEditor.md#editrow)

---

### ~~messages~~ \{#messages\}

```ts
protected readonly messages: ModelEditorI18n;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L100)

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`messages`](/api/rx-model/classes/GlobalOverlayEditor.md#messages)

---

### ~~table~~ \{#table\}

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

### ~~focusedIndex~~ \{#focusedindex\}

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

### ~~initialFocusIndex~~ \{#initialfocusindex\}

#### Get Signature

```ts
get protected initialFocusIndex(): number;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L32)

##### Returns

`number`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`initialFocusIndex`](/api/rx-model/classes/GlobalOverlayEditor.md#initialfocusindex)

---

### ~~itemCount~~ \{#itemcount\}

#### Get Signature

```ts
get protected itemCount(): number;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L36)

##### Returns

`number`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`itemCount`](/api/rx-model/classes/GlobalOverlayEditor.md#itemcount)

## Methods

### ~~adjustPosition()~~ \{#adjustposition\}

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

### ~~buildRows()~~ \{#buildrows\}

```ts
protected buildRows(panel): void;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L77)

#### Parameters

| Parameter | Type             |
| --------- | ---------------- |
| `panel`   | `HTMLDivElement` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`buildRows`](/api/rx-model/classes/GlobalOverlayEditor.md#buildrows)

---

### ~~close()~~ \{#close\}

```ts
protected close(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:235](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L235)

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`close`](/api/rx-model/classes/GlobalOverlayEditor.md#close)

---

### ~~getValue()~~ \{#getvalue\}

```ts
getValue(): string;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L68)

返回当前选中的条目值

#### Returns

`string`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`getValue`](/api/rx-model/classes/GlobalOverlayEditor.md#getvalue)

---

### ~~isEditorElement()~~ \{#iseditorelement\}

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

### ~~onDeleteKey()~~ \{#ondeletekey\}

```ts
protected onDeleteKey(): void;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L72)

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onDeleteKey`](/api/rx-model/classes/GlobalOverlayEditor.md#ondeletekey)

---

### ~~onEnd()~~ \{#onend\}

```ts
onEnd(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L192)

关闭浮层：移除面板并注销全局鼠标/键盘监听

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onEnd`](/api/rx-model/classes/GlobalOverlayEditor.md#onend)

---

### ~~onFocusChange()~~ \{#onfocuschange\}

```ts
protected onFocusChange(idx, prev): void;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L121)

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

### ~~onRowClick()~~ \{#onrowclick\}

```ts
protected onRowClick(idx): void;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L114)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onRowClick`](/api/rx-model/classes/GlobalOverlayEditor.md#onrowclick)

---

### ~~onStart()~~ \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: [rx-model/src/entity-table/editors/icon-list-editor.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/icon-list-editor.ts#L54)

初始化编辑：解析当前值；不在候选列表中时回退到单元格原始值

#### Parameters

| Parameter | Type                                 |
| --------- | ------------------------------------ |
| `ctx`     | `EditContext`&lt;`string`, `any`&gt; |

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onStart`](/api/rx-model/classes/GlobalOverlayEditor.md#onstart)

---

### ~~refocusTable()~~ \{#refocustable\}

```ts
protected refocusTable(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L240)

#### Returns

`void`

#### Inherited from

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`refocusTable`](/api/rx-model/classes/GlobalOverlayEditor.md#refocustable)

---

### ~~rowAt()~~ \{#rowat\}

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

### ~~setFocused()~~ \{#setfocused\}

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
