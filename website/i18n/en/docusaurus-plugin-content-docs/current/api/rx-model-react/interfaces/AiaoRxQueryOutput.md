---
sidebar_label: 'AiaoRxQueryOutput⟨T⟩'
---

# AiaoRxQueryOutput`<T>`

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L34)

AiaoRx 查询输出格式。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Properties

### combinator \{#combinator\}

```ts
combinator: 'and' | 'or';
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L35)

---

### rules \{#rules\}

```ts
rules: (
  | AiaoRxQueryOutput<T>
  | {
  field: keyof T & string;
  operator: string;
  value: unknown;
})[];
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L36)
