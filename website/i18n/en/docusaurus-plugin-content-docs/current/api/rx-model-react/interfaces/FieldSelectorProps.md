# FieldSelectorProps

Defined in: [rx-model-react/src/query-builder/field-selector/field-selector.tsx:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/field-selector/field-selector.tsx#L16)

[FieldSelector](/api/rx-model-react/functions/FieldSelector.md) 的 props。

## Properties

### fields \{#fields\}

```ts
fields: FieldMetadata[];
```

Defined in: [rx-model-react/src/query-builder/field-selector/field-selector.tsx:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/field-selector/field-selector.tsx#L18)

可用字段列表。

---

### onFieldChange? \{#onfieldchange\}

```ts
onFieldChange?: (field) => void;
```

Defined in: [rx-model-react/src/query-builder/field-selector/field-selector.tsx:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/field-selector/field-selector.tsx#L24)

选中回调。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `field`   | `string` |

#### Returns

`void`

---

### placeholder? \{#placeholder\}

```ts
placeholder?: string;
```

Defined in: [rx-model-react/src/query-builder/field-selector/field-selector.tsx:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/field-selector/field-selector.tsx#L22)

占位文案，缺省 `'选择字段'`。

---

### selectedField? \{#selectedfield\}

```ts
selectedField?: string;
```

Defined in: [rx-model-react/src/query-builder/field-selector/field-selector.tsx:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/field-selector/field-selector.tsx#L20)

当前选中字段。
