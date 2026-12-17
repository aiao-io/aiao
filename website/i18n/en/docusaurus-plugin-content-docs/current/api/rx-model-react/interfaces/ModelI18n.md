# ModelI18n

Defined in: packages/rx-model/dist/i18n.d.ts:4

组件消费的翻译运行时。

## Properties

### changes$? \{#changes\}

```ts
readonly changes$?: Observable<unknown>;
```

Defined in: packages/rx-model/dist/i18n.d.ts:12

目录和语言变化通知。

## Methods

### formatDate()? \{#formatdate\}

```ts
formatDate?(value, options?): string;
```

Defined in: packages/rx-model/dist/i18n.d.ts:14

使用当前语言格式化日期。

#### Parameters

| Parameter  | Type                    |
| ---------- | ----------------------- |
| `value`    | `Date`                  |
| `options?` | `DateTimeFormatOptions` |

#### Returns

`string`

---

### formatNumber()? \{#formatnumber\}

```ts
formatNumber?(value, options?): string;
```

Defined in: packages/rx-model/dist/i18n.d.ts:16

使用当前语言格式化数字。

#### Parameters

| Parameter  | Type                  |
| ---------- | --------------------- |
| `value`    | `number`              |
| `options?` | `NumberFormatOptions` |

#### Returns

`string`

---

### resolve()? \{#resolve\}

```ts
resolve?(key, namespace?): object;
```

Defined in: packages/rx-model/dist/i18n.d.ts:8

检查目录中是否存在文案，不记录缺失诊断。

#### Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `key`        | `string` |
| `namespace?` | `string` |

#### Returns

`object`

##### value?

```ts
readonly value?: string;
```

---

### t() \{#t\}

```ts
t(
   key,
   params?,
   namespace?
): string;
```

Defined in: packages/rx-model/dist/i18n.d.ts:6

解析命名空间中的消息。

#### Parameters

| Parameter    | Type                                |
| ------------ | ----------------------------------- |
| `key`        | `string`                            |
| `params?`    | `Record`&lt;`string`, `unknown`&gt; |
| `namespace?` | `string`                            |

#### Returns

`string`
