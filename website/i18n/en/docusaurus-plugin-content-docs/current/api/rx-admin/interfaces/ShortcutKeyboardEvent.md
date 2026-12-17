# ShortcutKeyboardEvent

Defined in: [rx-admin/src/shortcuts/registry.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L20)

键盘事件，除按键信息外还需要能阻止默认行为。

## Extends

- [`KeyEventLike`](/api/rx-admin/interfaces/KeyEventLike.md)

## Properties

### altKey \{#altkey\}

```ts
readonly altKey: boolean;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L17)

Alt（Option）是否按下。

#### Inherited from

[`KeyEventLike`](/api/rx-admin/interfaces/KeyEventLike.md).[`altKey`](/api/rx-admin/interfaces/KeyEventLike.md#altkey)

---

### code \{#code\}

```ts
readonly code: string;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L11)

物理键位。

#### Inherited from

[`KeyEventLike`](/api/rx-admin/interfaces/KeyEventLike.md).[`code`](/api/rx-admin/interfaces/KeyEventLike.md#code)

---

### ctrlKey \{#ctrlkey\}

```ts
readonly ctrlKey: boolean;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L13)

Ctrl 是否按下。

#### Inherited from

[`KeyEventLike`](/api/rx-admin/interfaces/KeyEventLike.md).[`ctrlKey`](/api/rx-admin/interfaces/KeyEventLike.md#ctrlkey)

---

### isComposing? \{#iscomposing\}

```ts
readonly isComposing?: boolean;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L24)

输入法组合中。

---

### key \{#key\}

```ts
readonly key: string;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L9)

产生的字符值。

#### Inherited from

[`KeyEventLike`](/api/rx-admin/interfaces/KeyEventLike.md).[`key`](/api/rx-admin/interfaces/KeyEventLike.md#key)

---

### metaKey \{#metakey\}

```ts
readonly metaKey: boolean;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L15)

Meta（Command / Windows）是否按下。

#### Inherited from

[`KeyEventLike`](/api/rx-admin/interfaces/KeyEventLike.md).[`metaKey`](/api/rx-admin/interfaces/KeyEventLike.md#metakey)

---

### repeat? \{#repeat\}

```ts
readonly repeat?: boolean;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L26)

长按重复触发。

---

### shiftKey \{#shiftkey\}

```ts
readonly shiftKey: boolean;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L19)

Shift 是否按下。

#### Inherited from

[`KeyEventLike`](/api/rx-admin/interfaces/KeyEventLike.md).[`shiftKey`](/api/rx-admin/interfaces/KeyEventLike.md#shiftkey)

---

### target? \{#target\}

```ts
readonly target?: unknown;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L22)

事件目标，用于判断是否正在输入。

## Methods

### preventDefault() \{#preventdefault\}

```ts
preventDefault(): void;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L28)

阻止浏览器默认行为。

#### Returns

`void`
