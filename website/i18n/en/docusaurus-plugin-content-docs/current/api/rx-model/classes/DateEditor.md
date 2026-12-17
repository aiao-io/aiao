# DateEditor

Defined in: [rx-model/src/entity-table/editors/date-editor.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/date-editor.ts#L26)

日期 / 时间单元格编辑器

在单元格上方弹出浮层：日期用 `@ui-sdk/web` 的日期选择器（可输入、可从日历选），时刻用 24 小时制分段时间输入，
按列的显示方式只给需要的控件。值按 `@aiao/rx-model` 的日期值约定读写（纯日期存 UTC 零点）。

- Enter / Tab：确认（键入还没提交的日期先按键入的提交）
- Escape：日历打开时只关日历；否则取消（恢复原始值）
- 点击外部：确认并关闭；日历弹层渲染在浮层里，在弹层里点击不算外部
- 「清除」按钮：将值设为 null

## Implements

- `IEditor`&lt;`unknown`&gt;

## Constructors

### Constructor

```ts
new DateEditor(display?): DateEditor;
```

Defined in: [rx-model/src/entity-table/editors/date-editor.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/date-editor.ts#L50)

创建日期编辑器

#### Parameters

| Parameter  | Type                                                                 | Default value | Description                                    |
| ---------- | -------------------------------------------------------------------- | ------------- | ---------------------------------------------- |
| `display?` | [`DateFieldDisplay`](/api/rx-model/type-aliases/DateFieldDisplay.md) | `'datetime'`  | 列的显示方式：纯日期、纯时间或日期时间（缺省） |

#### Returns

`DateEditor`

## Properties

### editorType \{#editortype\}

```ts
readonly editorType: "date-editor" = 'date-editor';
```

Defined in: [rx-model/src/entity-table/editors/date-editor.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/date-editor.ts#L38)

VTable 编辑器类型标识（注册到 VTable 的编辑器名）

## Accessors

### display \{#display\}

#### Get Signature

```ts
get display(): DateFieldDisplay;
```

Defined in: [rx-model/src/entity-table/editors/date-editor.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/date-editor.ts#L41)

列的显示方式：纯日期、纯时间或日期时间

##### Returns

[`DateFieldDisplay`](/api/rx-model/type-aliases/DateFieldDisplay.md)

## Methods

### getValue() \{#getvalue\}

```ts
getValue(): Date | null;
```

Defined in: [rx-model/src/entity-table/editors/date-editor.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/date-editor.ts#L134)

返回当前选择的日期值

#### Returns

`Date` \| `null`

#### Implementation of

`IEditor.getValue`

---

### isEditorElement() \{#iseditorelement\}

```ts
isEditorElement(el): boolean;
```

Defined in: [rx-model/src/entity-table/editors/date-editor.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/date-editor.ts#L145)

判断目标元素是否属于编辑器浮层（日历弹层渲染在浮层里）

#### Parameters

| Parameter | Type                           |
| --------- | ------------------------------ |
| `el`      | `HTMLElement` \| `EventTarget` |

#### Returns

`boolean`

#### Implementation of

`IEditor.isEditorElement`

---

### onEnd() \{#onend\}

```ts
onEnd(): void;
```

Defined in: [rx-model/src/entity-table/editors/date-editor.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/date-editor.ts#L139)

结束编辑：清理浮层面板与事件监听

#### Returns

`void`

#### Implementation of

`IEditor.onEnd`

---

### onStart() \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: [rx-model/src/entity-table/editors/date-editor.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/date-editor.ts#L55)

打开编辑器：构建浮层面板并按原值初始化控件

#### Parameters

| Parameter | Type                           |
| --------- | ------------------------------ |
| `ctx`     | `EditContext`&lt;`unknown`&gt; |

#### Returns

`void`

#### Implementation of

`IEditor.onStart`
