# ModelEditorI18n

Defined in: [rx-model/src/i18n.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/i18n.ts#L39)

管理已打开 DOM 编辑器的翻译与订阅。

## Constructors

### Constructor

```ts
new ModelEditorI18n(): ModelEditorI18n;
```

#### Returns

`ModelEditorI18n`

## Methods

### bind() \{#bind\}

```ts
bind(
   element,
   property,
   render
): void;
```

Defined in: [rx-model/src/i18n.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/i18n.ts#L65)

绑定需要随语言立即更新的 DOM 属性。

#### Parameters

| Parameter  | Type           |
| ---------- | -------------- |
| `element`  | `HTMLElement`  |
| `property` | `string`       |
| `render`   | () => `string` |

#### Returns

`void`

---

### bindValue() \{#bindvalue\}

```ts
bindValue(
   element,
   property,
   value
): void;
```

Defined in: [rx-model/src/i18n.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/i18n.ts#L73)

将已格式化的文案绑定回消息键，保留当前错误的语义。

#### Parameters

| Parameter  | Type          |
| ---------- | ------------- |
| `element`  | `HTMLElement` |
| `property` | `string`      |
| `value`    | `string`      |

#### Returns

`void`

---

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-model/src/i18n.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/i18n.ts#L79)

关闭编辑器时解除订阅与 DOM 引用。

#### Returns

`void`

---

### start() \{#start\}

```ts
start(table): void;
```

Defined in: [rx-model/src/i18n.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/i18n.ts#L46)

打开编辑器时订阅所属表格运行时。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `table`   | `unknown` |

#### Returns

`void`

---

### t() \{#t\}

```ts
t(key, params?): string;
```

Defined in: [rx-model/src/i18n.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/i18n.ts#L58)

读取当前编辑器语言的文案。

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `key`     | `string`                            |
| `params?` | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`string`
