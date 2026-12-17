# PreferenceExtension

Defined in: [rx-admin/src/preferences/schema/types.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L77)

业务自定义偏好：值存放在 `extension.<key>`。

## Properties

### defaultValue \{#defaultvalue\}

```ts
readonly defaultValue: string | number | boolean;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L83)

默认值，类型必须与 `type` 匹配。

---

### hint? \{#hint\}

```ts
readonly hint?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L89)

字面量说明。

---

### hintKey? \{#hintkey\}

```ts
readonly hintKey?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L91)

说明翻译键。

---

### key \{#key\}

```ts
readonly key: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L79)

扩展键，唯一。

---

### label? \{#label\}

```ts
readonly label?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L85)

字面量标题。

---

### labelKey? \{#labelkey\}

```ts
readonly labelKey?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L87)

标题翻译键。

---

### max? \{#max\}

```ts
readonly max?: number;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L101)

`number` 的上限。

---

### min? \{#min\}

```ts
readonly min?: number;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L99)

`number` 的下限。

---

### options? \{#options\}

```ts
readonly options?: readonly PreferenceOption[];
```

Defined in: [rx-admin/src/preferences/schema/types.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L97)

`select` 的选项。

---

### section? \{#section\}

```ts
readonly section?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L93)

分组标题，缺省归入「通用」分组。

---

### sectionKey? \{#sectionkey\}

```ts
readonly sectionKey?: string;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L95)

分组标题翻译键，优先于字面量标题。

---

### step? \{#step\}

```ts
readonly step?: number;
```

Defined in: [rx-admin/src/preferences/schema/types.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L103)

`number` 的步长。

---

### type \{#type\}

```ts
readonly type: "number" | "select" | "switch" | "text";
```

Defined in: [rx-admin/src/preferences/schema/types.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L81)

控件类型。
