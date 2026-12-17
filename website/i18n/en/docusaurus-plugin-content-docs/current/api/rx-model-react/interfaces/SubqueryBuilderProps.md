# SubqueryBuilderProps

Defined in: [rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx#L27)

[SubqueryBuilder](/api/rx-model-react/functions/SubqueryBuilder.md) 的 props。

## Properties

### fields \{#fields\}

```ts
fields: FieldMetadata[];
```

Defined in: [rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx#L29)

字段列表。

---

### initialQuery? \{#initialquery\}

```ts
initialQuery?: QueryBuilderRuleGroup<Record<string, unknown>>;
```

Defined in: [rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx#L31)

初始查询（只应用一次）。

---

### maxDepth? \{#maxdepth\}

```ts
maxDepth?: number;
```

Defined in: [rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx#L33)

最大嵌套层级，缺省 `3`。

---

### onQueryChange? \{#onquerychange\}

```ts
onQueryChange?: (query) => void;
```

Defined in: [rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx#L35)

查询变更事件（无规则时输出 undefined）。

#### Parameters

| Parameter | Type                                                                           |
| --------- | ------------------------------------------------------------------------------ |
| `query`   | \| \{ `combinator`: `"and"` \| `"or"`; `rules`: `unknown`[]; \} \| `undefined` |

#### Returns

`void`

---

### onValidationChange? \{#onvalidationchange\}

```ts
onValidationChange?: (result) => void;
```

Defined in: [rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/subquery-builder/subquery-builder.tsx#L37)

验证状态变更事件。

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `result`  | [`ValidationResult`](/api/rx-model-react/interfaces/ValidationResult.md) |

#### Returns

`void`
