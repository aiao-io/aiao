# ValueInputProps

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L37)

[ValueInput](/api/rx-model-react/functions/ValueInput.md) 的 props。

## Properties

### enumOptions? \{#enumoptions\}

```ts
enumOptions?: unknown[];
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L45)

枚举选项列表。

---

### errorMessage? \{#errormessage\}

```ts
errorMessage?: string;
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L51)

校验错误提示（显示为 tooltip 与错误样式）。

---

### fieldType? \{#fieldtype\}

```ts
fieldType?: string;
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L39)

字段类型，缺省 `'string'`。

---

### onValueChange? \{#onvaluechange\}

```ts
onValueChange?: (value) => void;
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L53)

值变更回调。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `unknown` |

#### Returns

`void`

---

### onWhereChange? \{#onwherechange\}

```ts
onWhereChange?: (where) => void;
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L55)

子查询变更回调。

#### Parameters

| Parameter | Type                                                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `where`   | \| [`QueryBuilderRuleGroup`](/api/rx-model-react/interfaces/QueryBuilderRuleGroup.md)&lt;`Record`&lt;`string`, `unknown`&gt;&gt; \| `undefined` |

#### Returns

`void`

---

### operator? \{#operator\}

```ts
operator?: string;
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L41)

操作符，缺省 `'='`。

---

### relationFields? \{#relationfields\}

```ts
relationFields?: FieldMetadata[];
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L47)

关系字段的目标字段列表（exists 子查询用）。

---

### value? \{#value\}

```ts
value?: unknown;
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L43)

当前值，缺省 `''`。

---

### where? \{#where\}

```ts
where?: QueryBuilderRuleGroup<Record<string, unknown>>;
```

Defined in: [rx-model-react/src/query-builder/value-input/value-input.tsx:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/value-input/value-input.tsx#L49)

exists 规则的 where 子查询。
