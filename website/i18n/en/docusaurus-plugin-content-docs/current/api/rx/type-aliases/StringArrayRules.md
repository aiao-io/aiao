---
sidebar_label: 'StringArrayRules⟨T, K, VT⟩'
---

# StringArrayRules`<T, K, VT>`

```ts
type StringArrayRules<T, K, VT> = RuleIn<T, K, VT>;
```

Defined in: [rx/src/repository/query.interface.ts:254](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query.interface.ts#L254)

字符串数组

## Type Parameters

| Type Parameter                                                     | Default type           |
| ------------------------------------------------------------------ | ---------------------- |
| <a id="type-parameter-t"></a> `T`                                  | -                      |
| <a id="type-parameter-k"></a> `K` _extends_ `StringKey`&lt;`T`&gt; | `StringKey`&lt;`T`&gt; |
| <a id="type-parameter-vt"></a> `VT`                                | `T`\[`K`\]             |
