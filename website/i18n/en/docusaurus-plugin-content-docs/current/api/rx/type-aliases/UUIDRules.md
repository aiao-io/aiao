---
sidebar_label: 'UUIDRules⟨T, K, VT⟩'
---

# UUIDRules`<T, K, VT>`

```ts
type UUIDRules<T, K, VT> = RuleOperatorNullable<T, K> | RuleEqualNullable<T, K, VT> | RuleIn<T, K, VT>;
```

Defined in: [rx/src/repository/query.interface.ts:186](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query.interface.ts#L186)

UUID

## Type Parameters

| Type Parameter                                                     | Default type           |
| ------------------------------------------------------------------ | ---------------------- |
| <a id="type-parameter-t"></a> `T`                                  | -                      |
| <a id="type-parameter-k"></a> `K` _extends_ `StringKey`&lt;`T`&gt; | `StringKey`&lt;`T`&gt; |
| <a id="type-parameter-vt"></a> `VT`                                | `T`\[`K`\]             |
