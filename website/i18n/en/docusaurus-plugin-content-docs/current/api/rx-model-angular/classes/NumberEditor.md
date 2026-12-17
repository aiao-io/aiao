# NumberEditor

Defined in: packages/rx-model/dist/entity-table/editors/number-editor.d.ts:21

数字输入编辑器

小数与整数用 `@ui-sdk/web` 的数字输入覆盖在单元格上：键盘上下键、步进按钮按步长加减，按页面语言格式化显示；
提交时超出上下限的值拉回边界，整数与有显式步长的列对齐到步长，没有显式步长的小数保留输入的精度。
bigint 模式（值是 64 位整数，放不进 JS number）仍是带校验提示的文本输入。
Enter / Tab 提交；Escape 恢复原值；点击外部提交。

## Implements

- `IEditor`&lt;`unknown`&gt;

## Constructors

### Constructor

```ts
new NumberEditor(isInteger?, options?): NumberEditor;
```

Defined in: packages/rx-model/dist/entity-table/editors/number-editor.d.ts:31

创建数字编辑器

#### Parameters

| Parameter    | Type                                                                             | Description                              |
| ------------ | -------------------------------------------------------------------------------- | ---------------------------------------- |
| `isInteger?` | `boolean`                                                                        | true 为整数模式，false（默认）为小数模式 |
| `options?`   | [`NumberEditorOptions`](/api/rx-model-angular/interfaces/NumberEditorOptions.md) | 可选行为配置（bigint 模式与值域约束）    |

#### Returns

`NumberEditor`

## Properties

### editorType \{#editortype\}

```ts
readonly editorType: string;
```

Defined in: packages/rx-model/dist/entity-table/editors/number-editor.d.ts:24

VTable 编辑器类型标识（注册到 VTable 的编辑器名）

## Methods

### adjustPosition() \{#adjustposition\}

```ts
adjustPosition(rect): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/number-editor.d.ts:41

按新的单元格矩形重新定位编辑器

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `rect`    | `RectProps` |

#### Returns

`void`

#### Implementation of

`IEditor.adjustPosition`

---

### getValue() \{#getvalue\}

```ts
getValue(): number | bigint | null;
```

Defined in: packages/rx-model/dist/entity-table/editors/number-editor.d.ts:35

返回当前数值（bigint 模式下为 bigint），空值为 null

#### Returns

`number` \| `bigint` \| `null`

#### Implementation of

`IEditor.getValue`

---

### isEditorElement() \{#iseditorelement\}

```ts
isEditorElement(el): boolean;
```

Defined in: packages/rx-model/dist/entity-table/editors/number-editor.d.ts:39

判断目标元素是否属于本编辑器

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

Defined in: packages/rx-model/dist/entity-table/editors/number-editor.d.ts:37

结束编辑：移除浮层并解绑全局点击事件

#### Returns

`void`

#### Implementation of

`IEditor.onEnd`

---

### onStart() \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/number-editor.d.ts:33

打开编辑器

#### Parameters

| Parameter | Type                           |
| --------- | ------------------------------ |
| `ctx`     | `EditContext`&lt;`unknown`&gt; |

#### Returns

`void`

#### Implementation of

`IEditor.onStart`
