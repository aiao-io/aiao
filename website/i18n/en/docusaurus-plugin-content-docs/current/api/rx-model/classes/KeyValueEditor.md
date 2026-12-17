# KeyValueEditor

Defined in: [rx-model/src/entity-table/editors/key-value-editor.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/key-value-editor.ts#L31)

KeyValue（`Record<string, unknown>`）editor — Schema mode only

- Key is always a dropdown derived from schema definition
- Value input type adapts to the key's schema type
- Per-row inline error hints; global summary shown at bottom
- Ctrl+Enter / confirm button: validate & commit
- Escape / cancel button: revert to original value

## Implements

- `IEditor`&lt;`unknown`&gt;

## Constructors

### Constructor

```ts
new KeyValueEditor(schema?): KeyValueEditor;
```

Defined in: [rx-model/src/entity-table/editors/key-value-editor.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/key-value-editor.ts#L53)

创建 KeyValue 编辑器

#### Parameters

| Parameter | Type                                                                                                | Description                                    |
| --------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `schema?` | \| `Record`&lt;`string`, [`KVSchemaEntry`](/api/rx-model/interfaces/KVSchemaEntry.md)&gt; \| `null` | 可选的键 Schema 定义；不传或为空时进入自由模式 |

#### Returns

`KeyValueEditor`

## Properties

### editorType \{#editortype\}

```ts
readonly editorType: "key-value-editor" = 'key-value-editor';
```

Defined in: [rx-model/src/entity-table/editors/key-value-editor.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/key-value-editor.ts#L46)

VTable 编辑器类型标识（注册到 VTable 的编辑器名）

## Methods

### getValue() \{#getvalue\}

```ts
getValue(): Record<string, unknown>;
```

Defined in: [rx-model/src/entity-table/editors/key-value-editor.ts:222](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/key-value-editor.ts#L222)

返回当前编辑的键值对象

#### Returns

`Record`&lt;`string`, `unknown`&gt;

#### Implementation of

`IEditor.getValue`

---

### isEditorElement() \{#iseditorelement\}

```ts
isEditorElement(el): boolean;
```

Defined in: [rx-model/src/entity-table/editors/key-value-editor.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/key-value-editor.ts#L233)

判断目标元素是否属于编辑器浮层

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

Defined in: [rx-model/src/entity-table/editors/key-value-editor.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/key-value-editor.ts#L227)

结束编辑：中止未决监听并清理浮层

#### Returns

`void`

#### Implementation of

`IEditor.onEnd`

---

### onStart() \{#onstart\}

```ts
onStart(ctx): void;
```

Defined in: [rx-model/src/entity-table/editors/key-value-editor.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/key-value-editor.ts#L58)

打开编辑器：构建键值对编辑浮层并按初始值 / Schema 填充行

#### Parameters

| Parameter | Type                           |
| --------- | ------------------------------ |
| `ctx`     | `EditContext`&lt;`unknown`&gt; |

#### Returns

`void`

#### Implementation of

`IEditor.onStart`
