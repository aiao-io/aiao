# OperatorSelectorProps

Defined in: [rx-model-react/src/query-builder/operator-selector/operator-selector.tsx:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/operator-selector/operator-selector.tsx#L16)

[OperatorSelector](/api/rx-model-react/functions/OperatorSelector.md) 的 props。

## Properties

### fieldMetadata? \{#fieldmetadata\}

```ts
fieldMetadata?: FieldMetadata;
```

Defined in: [rx-model-react/src/query-builder/operator-selector/operator-selector.tsx:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/operator-selector/operator-selector.tsx#L18)

字段元数据（优先于 fieldType 推导操作符）。

---

### fieldType? \{#fieldtype\}

```ts
fieldType?: string;
```

Defined in: [rx-model-react/src/query-builder/operator-selector/operator-selector.tsx:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/operator-selector/operator-selector.tsx#L20)

字段类型（无元数据时按类型推导操作符），缺省 `'string'`。

---

### onOperatorChange? \{#onoperatorchange\}

```ts
onOperatorChange?: (operator) => void;
```

Defined in: [rx-model-react/src/query-builder/operator-selector/operator-selector.tsx:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/operator-selector/operator-selector.tsx#L24)

选中回调。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `operator` | `string` |

#### Returns

`void`

---

### selectedOperator? \{#selectedoperator\}

```ts
selectedOperator?: string;
```

Defined in: [rx-model-react/src/query-builder/operator-selector/operator-selector.tsx:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/operator-selector/operator-selector.tsx#L22)

当前选中操作符，缺省 `'='`。
