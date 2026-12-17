# PreferenceItem

Defined in: [rx-admin/src/preferences/schema/types.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L49)

一条偏好：对应偏好树里的一个叶子（专用控件对应其所属子树）。

## Properties

### control \{#control\}

```ts
readonly control: PreferenceControl;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L71)

控件。

---

### enabledWhen? \{#enabledwhen\}

```ts
readonly enabledWhen?: (prefs) => boolean;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L73)

返回 `false` 时控件禁用。

#### Parameters

| Parameter | Type                                                               |
| --------- | ------------------------------------------------------------------ |
| `prefs`   | [`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md) |

#### Returns

`boolean`

---

### hint? \{#hint\}

```ts
readonly hint?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L69)

字面量说明。

---

### hintKey? \{#hintkey\}

```ts
readonly hintKey?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L67)

说明翻译键。

---

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L51)

唯一标识，内置项等于 `path`。

---

### label? \{#label\}

```ts
readonly label?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L65)

字面量标题，无 `labelKey` 时使用。

---

### labelKey? \{#labelkey\}

```ts
readonly labelKey?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L63)

翻译键，缺省为 `prefs.item.<path>`。

---

### path \{#path\}

```ts
readonly path: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L53)

偏好树点分路径。

---

### section \{#section\}

```ts
readonly section: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L57)

分组标识；翻译键为 `prefs.section.<section>`，扩展可改用 `sectionLabel`。

---

### sectionKey? \{#sectionkey\}

```ts
readonly sectionKey?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L61)

分组标题翻译键，优先于字面量标题。

---

### sectionLabel? \{#sectionlabel\}

```ts
readonly sectionLabel?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L59)

分组字面量标题（扩展用）。

---

### tab \{#tab\}

```ts
readonly tab: PreferenceTab;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L55)

所在页签。
