# FilterQuery

```ts
type FilterQuery = object;
```

Defined in: packages/rx-model/dist/entity-list/types.d.ts:21

筛选查询结构（与用户筛选条件做 AND 合并）。

## Properties

| Property                                      | Type              | Defined in                                       |
| --------------------------------------------- | ----------------- | ------------------------------------------------ |
| <a id="property-combinator"></a> `combinator` | `"and"` \| `"or"` | packages/rx-model/dist/entity-list/types.d.ts:22 |
| <a id="property-rules"></a> `rules`           | `unknown`[]       | packages/rx-model/dist/entity-list/types.d.ts:23 |
