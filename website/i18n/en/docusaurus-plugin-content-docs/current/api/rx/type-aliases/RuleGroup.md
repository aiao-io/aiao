---
sidebar_label: 'RuleGroup⟨T, K, RT⟩'
---

# RuleGroup`<T, K, RT>`

```ts
type RuleGroup<T, K, RT> = RuleGroupBase<T, K, RT>;
```

Defined in: [rx/src/repository/query.interface.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query.interface.ts#L131)

查询规则组（自动计算类型）

## Type Parameters

| Type Parameter                                                     | Default type                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T`                                  | [`EntityData`](/api/rx/type-aliases/EntityData.md)     |
| <a id="type-parameter-k"></a> `K` _extends_ `StringKey`&lt;`T`&gt; | `StringKey`&lt;`T`&gt;                                 |
| <a id="type-parameter-rt"></a> `RT`                                | [`Rule`](/api/rx/type-aliases/Rule.md)&lt;`T`, `K`&gt; |
