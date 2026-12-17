# getEntityMutations()

```ts
function getEntityMutations<T>(options): AiaoRxMutationsMap<T>;
```

Defined in: [rx/src/entity/entity.utils.ts:469](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity.utils.ts#L469)

获取实体变更映射

## Type Parameters

| Type Parameter                                                                                 | Default type                                       |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter | Type                                                                                |
| --------- | ----------------------------------------------------------------------------------- |
| `options` | [`EntityMutationsOptions`](/api/rx/interfaces/EntityMutationsOptions.md)&lt;`T`&gt; |

## Returns

[`AiaoRxMutationsMap`](/api/rx/interfaces/AiaoRxMutationsMap.md)&lt;`T`&gt;
