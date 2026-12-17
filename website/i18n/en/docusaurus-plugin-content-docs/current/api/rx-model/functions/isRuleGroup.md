# isRuleGroup()

```ts
function isRuleGroup<T>(item): item is QueryBuilderRuleGroup<T>;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L205)

类型守卫：判断是否为规则组

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                                                                                                                          | Description          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `item`    | \| [`QueryBuilderRule`](/api/rx-model/type-aliases/QueryBuilderRule.md)&lt;`T`&gt; \| [`QueryBuilderRuleGroup`](/api/rx-model/interfaces/QueryBuilderRuleGroup.md)&lt;`T`&gt; | 待判断的规则或规则组 |

## Returns

`item is QueryBuilderRuleGroup<T>`

若为规则组则返回 true，否则返回 false
