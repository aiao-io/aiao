# EnumEditor

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L37)

枚举下拉选择编辑器

从列定义的 `menuList` 动态读取可选项，支持键盘导航。

- ↑ ↓：移动选中项
- Enter / 点击：确认选中并关闭
- Delete / Backspace：清空值并关闭
- Escape：取消，恢复原始值

未来可扩展 icon、i18n 等字段通过 menuList 传入。

## Extends

- [`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md)

## Constructors

### Constructor

```ts
new EnumEditor(presetItems?): EnumEditor;
```

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L63)

创建枚举编辑器

#### Parameters

| Parameter      | Type                                                 | Description                                         |
| -------------- | ---------------------------------------------------- | --------------------------------------------------- |
| `presetItems?` | [`EnumItem`](/api/rx-model/interfaces/EnumItem.md)[] | 预设选项；不传时在 onStart 中从列定义 menuList 读取 |

#### Returns

`EnumEditor`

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
readonly editorType: "enum-editor" = 'enum-editor';
```

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L56)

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

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L42)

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

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L51)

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

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L98)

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

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L86)

返回当前选中的枚举值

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

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L90)

#### Returns

`void`

#### Overrides

[`GlobalOverlayEditor`](/api/rx-model/classes/GlobalOverlayEditor.md).[`onDeleteKey`](/api/rx-model/classes/GlobalOverlayEditor.md#ondeletekey)

---

### onEnd() \{#onend\}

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

### onFocusChange() \{#onfocuschange\}

```ts
protected onFocusChange(idx, prev): void;
```

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L160)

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

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L153)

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

Defined in: [rx-model/src/entity-table/editors/enum-editor.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/enum-editor.ts#L69)

初始化编辑：解析原始值并加载可选项（预设选项优先，其次列定义 menuList）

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
