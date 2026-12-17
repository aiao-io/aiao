---
sidebar_label: 'Rule⟨T, K, VT⟩'
---

# Rule`<T, K, VT>`

```ts
type Rule<T, K, VT> = DistributedRule<T, K, VT> | GenericRule<T, K, VT> | DynamicRuleForKey<K>;
```

Defined in: [rx/src/repository/query.interface.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query.interface.ts#L116)

查询规则

## Type Parameters

| Type Parameter                                                     | Default type                                       |
| ------------------------------------------------------------------ | -------------------------------------------------- |
| <a id="type-parameter-t"></a> `T`                                  | [`EntityData`](/api/rx/type-aliases/EntityData.md) |
| <a id="type-parameter-k"></a> `K` _extends_ `StringKey`&lt;`T`&gt; | `StringKey`&lt;`T`&gt;                             |
| <a id="type-parameter-vt"></a> `VT`                                | `RuleValueDefault`                                 |
