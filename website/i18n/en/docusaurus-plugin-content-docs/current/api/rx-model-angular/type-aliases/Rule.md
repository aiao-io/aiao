---
sidebar_label: 'Rule⟨T, K, VT⟩'
---

# Rule`<T, K, VT>`

```ts
type Rule<T, K, VT> = DistributedRule<T, K, VT> | GenericRule<T, K, VT> | DynamicRuleForKey<K>;
```

Defined in: packages/rx/dist/repository/query.interface.d.ts:76

查询规则

## Type Parameters

| Type Parameter                                                     | Default type                                       |
| ------------------------------------------------------------------ | -------------------------------------------------- |
| <a id="type-parameter-t"></a> `T`                                  | [`EntityData`](/api/rx/type-aliases/EntityData.md) |
| <a id="type-parameter-k"></a> `K` _extends_ `StringKey`&lt;`T`&gt; | `StringKey`&lt;`T`&gt;                             |
| <a id="type-parameter-vt"></a> `VT`                                | `RuleValueDefault`                                 |
