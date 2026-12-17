# ShortcutDefinition

Defined in: [rx-admin/src/shortcuts/registry.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L40)

一条快捷键的声明。

## Properties

### allowInInput? \{#allowininput\}

```ts
readonly allowInInput?: boolean;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L54)

在输入框里是否响应；缺省为含 Ctrl / Meta / Alt 的组合响应，纯字符键不响应。

---

### combo \{#combo\}

```ts
readonly combo: string;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L44)

组合键文本，如 `Mod+K`。

---

### handler \{#handler\}

```ts
readonly handler: (event) => void;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L50)

命中时执行。

#### Parameters

| Parameter | Type                                                       |
| --------- | ---------------------------------------------------------- |
| `event`   | [`KeyEventLike`](/api/rx-admin/interfaces/KeyEventLike.md) |

#### Returns

`void`

---

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L42)

唯一标识，用于启停和在界面中列出。

---

### label? \{#label\}

```ts
readonly label?: string;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L48)

说明的字面量，无 `labelKey` 时使用。

---

### labelKey? \{#labelkey\}

```ts
readonly labelKey?: string;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L46)

说明的翻译键。

---

### when? \{#when\}

```ts
readonly when?: () => boolean;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L52)

返回 `false` 时本次不响应（例如锁屏时）。

#### Returns

`boolean`
