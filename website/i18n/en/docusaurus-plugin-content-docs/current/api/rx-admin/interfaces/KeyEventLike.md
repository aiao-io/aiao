# KeyEventLike

Defined in: [rx-admin/src/shortcuts/combo.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L7)

键盘事件的最小契约，`KeyboardEvent` 天然满足。

## Extended by

- [`ShortcutKeyboardEvent`](/api/rx-admin/interfaces/ShortcutKeyboardEvent.md)

## Properties

### altKey \{#altkey\}

```ts
readonly altKey: boolean;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L17)

Alt（Option）是否按下。

---

### code \{#code\}

```ts
readonly code: string;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L11)

物理键位。

---

### ctrlKey \{#ctrlkey\}

```ts
readonly ctrlKey: boolean;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L13)

Ctrl 是否按下。

---

### key \{#key\}

```ts
readonly key: string;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L9)

产生的字符值。

---

### metaKey \{#metakey\}

```ts
readonly metaKey: boolean;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L15)

Meta（Command / Windows）是否按下。

---

### shiftKey \{#shiftkey\}

```ts
readonly shiftKey: boolean;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L19)

Shift 是否按下。
