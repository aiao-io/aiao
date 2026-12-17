# ShellTheme

Defined in: [rx-admin/src/shell/types.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L91)

主题控制。

## Properties

### darkName \{#darkname\}

```ts
readonly darkName: string | undefined;
```

Defined in: [rx-admin/src/shell/types.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L99)

半深色侧栏 / 顶栏使用的深色主题名；可选主题里没有深色主题时为 `undefined`。

---

### isDark \{#isdark\}

```ts
readonly isDark: ReadableStore<boolean>;
```

Defined in: [rx-admin/src/shell/types.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L97)

当前是否深色。

---

### options \{#options\}

```ts
readonly options: readonly ThemeOption[];
```

Defined in: [rx-admin/src/shell/types.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L93)

可选主题。

---

### resolved \{#resolved\}

```ts
readonly resolved: ReadableStore<string>;
```

Defined in: [rx-admin/src/shell/types.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L95)

已解析的具体主题名（`system` 已按系统明暗解析）。

## Methods

### cycle() \{#cycle\}

```ts
cycle(): void;
```

Defined in: [rx-admin/src/shell/types.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L106)

在 system → 浅色 → 深色 之间循环。

#### Returns

`void`

---

### label() \{#label\}

```ts
label(name): string;
```

Defined in: [rx-admin/src/shell/types.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L111)

主题的显示名。

#### Parameters

| Parameter | Type     | Description         |
| --------- | -------- | ------------------- |
| `name`    | `string` | 主题名或 `system`。 |

#### Returns

`string`

---

### set() \{#set\}

```ts
set(name): void;
```

Defined in: [rx-admin/src/shell/types.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L104)

选择主题。

#### Parameters

| Parameter | Type     | Description         |
| --------- | -------- | ------------------- |
| `name`    | `string` | 主题名或 `system`。 |

#### Returns

`void`
