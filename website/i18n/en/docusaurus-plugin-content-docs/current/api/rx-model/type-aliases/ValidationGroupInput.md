# ValidationGroupInput

```ts
type ValidationGroupInput = object;
```

Defined in: [rx-model/src/query-builder/services/validation.service.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/validation.service.ts#L26)

校验规则组输入（宽松递归结构）

## Properties

| Property                                      | Type                                                | Description            | Defined in                                                            |
| --------------------------------------------- | --------------------------------------------------- | ---------------------- | --------------------------------------------------------------------- |
| <a id="property-combinator"></a> `combinator` | `"and"` \| `"or"`                                   | 逻辑组合符             | packages/rx-model/src/query-builder/services/validation.service.ts:35 |
| <a id="property-id"></a> `id`                 | `string`                                            | 规则组唯一标识符       | packages/rx-model/src/query-builder/services/validation.service.ts:30 |
| <a id="property-rules"></a> `rules`           | (`ValidationRuleInput` \| `ValidationGroupInput`)[] | 子规则列表（支持嵌套） | packages/rx-model/src/query-builder/services/validation.service.ts:40 |
