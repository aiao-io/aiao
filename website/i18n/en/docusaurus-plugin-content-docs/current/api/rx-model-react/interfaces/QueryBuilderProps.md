---
sidebar_label: 'QueryBuilderProps⟨T⟩'
---

# QueryBuilderProps`<T>`

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L40)

[QueryBuilder](/api/rx-model-react/functions/QueryBuilder.md) 的 props。

## Type Parameters

| Type Parameter                                       | Default type                        |
| ---------------------------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ `object` | `Record`&lt;`string`, `unknown`&gt; |

## Properties

### enableCollapse? \{#enablecollapse\}

```ts
enableCollapse?: boolean;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L54)

是否开启分组展开/收起功能，缺省 `true`。

---

### enableDrag? \{#enabledrag\}

```ts
enableDrag?: boolean;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L52)

是否开启拖拽排序功能，缺省 `true`。

---

### fields? \{#fields\}

```ts
fields?: FieldMetadata[];
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L44)

字段列表（直接传入，优先于 schema）。

---

### height? \{#height\}

```ts
height?: string;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L50)

内容区域最大高度（超出后滚动），支持任意 CSS 长度值，如 `'400px'`、`'50vh'`，缺省 `'80vh'`。

---

### initialQuery? \{#initialquery\}

```ts
initialQuery?: AiaoRxQueryOutput<T>;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L46)

初始查询条件（可选）。

---

### maxDepth? \{#maxdepth\}

```ts
maxDepth?: number;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L48)

最大嵌套层级，缺省 `5`。

---

### onQueryChange? \{#onquerychange\}

```ts
onQueryChange?: (query) => void;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L56)

查询条件变更事件。

#### Parameters

| Parameter | Type                                                                                  |
| --------- | ------------------------------------------------------------------------------------- |
| `query`   | [`AiaoRxQueryOutput`](/api/rx-model-react/interfaces/AiaoRxQueryOutput.md)&lt;`T`&gt; |

#### Returns

`void`

---

### onValidationChange? \{#onvalidationchange\}

```ts
onValidationChange?: (result) => void;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L58)

验证状态变更事件。

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `result`  | [`ValidationResult`](/api/rx-model-react/interfaces/ValidationResult.md) |

#### Returns

`void`

---

### schema? \{#schema\}

```ts
schema?: SchemaInfo;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L42)

Schema 信息，包含字段定义。
