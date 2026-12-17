# TagsEditor

Defined in: [rx-model/src/entity-table/editors/tags-editor.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/tags-editor.ts#L21)

标签（数组）输入编辑器

浮层显示标签芯片 + 输入框，适合编辑 stringArray / numberArray 类型。

- Enter 或逗号：添加当前输入为新标签
- Backspace（输入框为空时）：移除最后一个标签
- 点击 × ：移除对应标签
- Escape：取消（恢复原始标签）
- 点击外部 / Tab：提交当前输入（若有内容）并关闭

数字模式下（TagsMode='number'）仅接受有效数字。

## Implements

- `IEditor`&lt;`unknown`&gt;

## Constructors

### Constructor

```ts
new TagsEditor(mode?): TagsEditor;
```

Defined in: [rx-model/src/entity-table/editors/tags-editor.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/tags-editor.ts#L40)

创建标签编辑器

#### Parameters

| Parameter | Type                                                 | Default value | Description                           |
| --------- | ---------------------------------------------------- | ------------- | ------------------------------------- |
| `mode?`   | [`TagsMode`](/api/rx-model/type-aliases/TagsMode.md) | `'string'`    | 标签模式，'string'（默认）或 'number' |

#### Returns

`TagsEditor`

## Properties

### editorType \{#editortype\}

```ts
readonly editorType: string;
```

Defined in: [rx-model/src/entity-table/editors/tags-editor.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/tags-editor.ts#L33)

VTable 编辑器类型标识（注册到 VTable 的编辑器名）

## Methods

### getValue() \{#getvalue\}

```ts
getValue(): number[] | string[];
```

Defined in: [rx-model/src/entity-table/editors/tags-editor.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/tags-editor.ts#L158)

返回标签数组；number 模式下返回数字数组

#### Returns

`number`[] \| `string`[]

#### Implementation of

`IEditor.getValue`

---

### isEditorElement() \{#iseditorelement\}

```ts
isEditorElement(el): boolean;
```

Defined in: [rx-model/src/entity-table/editors/tags-editor.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/tags-editor.ts#L172)

判断目标元素是否位于本编辑器浮层内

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

Defined in: [rx-model/src/entity-table/editors/tags-editor.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/tags-editor.ts#L166)

移除浮层并解绑全局点击事件

#### Returns

`void`

#### Implementation of

`IEditor.onEnd`

---

### onStart() \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: [rx-model/src/entity-table/editors/tags-editor.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/tags-editor.ts#L46)

弹出标签编辑浮层，从单元格值解析初始标签并绑定交互事件

#### Parameters

| Parameter | Type                           |
| --------- | ------------------------------ |
| `ctx`     | `EditContext`&lt;`unknown`&gt; |

#### Returns

`void`

#### Implementation of

`IEditor.onStart`
