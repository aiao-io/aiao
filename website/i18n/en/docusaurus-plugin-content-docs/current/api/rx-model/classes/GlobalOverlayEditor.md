# GlobalOverlayEditor

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L92)

全局浮层列表编辑器抽象基类

提供通用基础设施，子类只需关注内容渲染与选择逻辑：

- `document.body` 固定浮层 + 智能上下翻转定位
- 点击外部关闭、Escape 关闭
- 键盘导航（↑ ↓ Enter）
- 鼠标悬停高亮（通过 `data-idx` 自动委托）
- `refocusTable` 焦点还原

### 子类实现要求

1. 声明 `readonly editorType: string`
2. 实现 `buildRows(panel)` — 将行渲染到面板，行必须设置 `data-idx`
3. 实现 `get itemCount()` — 总行数
4. 实现 `onRowClick(idx)` — 点击/Enter 触发
5. 实现 `onFocusChange(idx, prev)` — 更新行视觉高亮
6. 实现 `getValue()` — 返回最终值

## Extended by

- [`EnumEditor`](/api/rx-model/classes/EnumEditor.md)
- [`IconListEditor`](/api/rx-model/classes/IconListEditor.md)
- [`MultiSelectEditor`](/api/rx-model/classes/MultiSelectEditor.md)

## Implements

- `IEditor`&lt;`string`&gt;

## Constructors

### Constructor

```ts
new GlobalOverlayEditor(): GlobalOverlayEditor;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L118)

构造浮层编辑器基类（子类在 onStart 中构建面板）

#### Returns

`GlobalOverlayEditor`

## Properties

### container \{#container\}

```ts
protected container: HTMLElement | null = null;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L102)

---

### editCol \{#editcol\}

```ts
protected editCol: number = 0;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L104)

---

### editorType \{#editortype\}

```ts
abstract readonly editorType: string;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L115)

VTable 编辑器类型标识（注册到 VTable 的编辑器名，子类赋值）

---

### editRow \{#editrow\}

```ts
protected editRow: number = 0;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L105)

---

### messages \{#messages\}

```ts
protected readonly messages: ModelEditorI18n;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L100)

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

## Accessors

### focusedIndex \{#focusedindex\}

#### Get Signature

```ts
get protected focusedIndex(): number;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L110)

##### Returns

`number`

---

### initialFocusIndex \{#initialfocusindex\}

#### Get Signature

```ts
get abstract protected initialFocusIndex(): number;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L107)

##### Returns

`number`

---

### itemCount \{#itemcount\}

#### Get Signature

```ts
get abstract protected itemCount(): number;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L108)

##### Returns

`number`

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

#### Implementation of

`IEditor.adjustPosition`

---

### buildRows() \{#buildrows\}

```ts
abstract protected buildRows(panel): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:216](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L216)

#### Parameters

| Parameter | Type             |
| --------- | ---------------- |
| `panel`   | `HTMLDivElement` |

#### Returns

`void`

---

### close() \{#close\}

```ts
protected close(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:235](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L235)

#### Returns

`void`

---

### getValue() \{#getvalue\}

```ts
abstract getValue(): string;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:204](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L204)

返回编辑结果值

#### Returns

`string`

#### Implementation of

`IEditor.getValue`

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

#### Implementation of

`IEditor.isEditorElement`

---

### onDeleteKey() \{#ondeletekey\}

```ts
protected onDeleteKey(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:231](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L231)

#### Returns

`void`

---

### onEnd() \{#onend\}

```ts
onEnd(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L192)

关闭浮层：移除面板并注销全局鼠标/键盘监听

#### Returns

`void`

#### Implementation of

`IEditor.onEnd`

---

### onFocusChange() \{#onfocuschange\}

```ts
abstract protected onFocusChange(idx, prev): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:218](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L218)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |
| `prev`    | `number` |

#### Returns

`void`

---

### onRowClick() \{#onrowclick\}

```ts
abstract protected onRowClick(idx): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:217](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L217)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `idx`     | `number` |

#### Returns

`void`

---

### onStart() \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L156)

打开浮层：渲染行、定位面板并注册全局鼠标/键盘监听

#### Parameters

| Parameter | Type                          |
| --------- | ----------------------------- |
| `ctx`     | `EditContext`&lt;`string`&gt; |

#### Returns

`void`

#### Implementation of

`IEditor.onStart`

---

### refocusTable() \{#refocustable\}

```ts
protected refocusTable(): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L240)

#### Returns

`void`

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
