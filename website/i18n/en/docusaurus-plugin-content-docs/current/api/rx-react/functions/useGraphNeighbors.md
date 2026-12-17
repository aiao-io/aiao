# useGraphNeighbors()

```ts
function useGraphNeighbors<T>(EntityType, options): AiaoRxResource<GraphQueryResult<NeighborResult<T, EdgeInfo>>>;
```

Defined in: [rx-react/src/hooks.ts:279](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/hooks.ts#L279)

查找图实体的邻居。

## Type Parameters

| Type Parameter                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`GraphEntityType`](/api/rx-plugin-graph/type-aliases/GraphEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                                | Description                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `EntityType` | `T`                                                                                                                                                                 | 图实体类型。                 |
| `options`    | [`UseOptions`](/api/rx-react/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findNeighborsOptions"`&gt;&gt; | 邻居查询选项或幂等 factory。 |

## Returns

[`AiaoRxResource`](/api/rx-react/interfaces/AiaoRxResource.md)&lt;[`GraphQueryResult`](/api/rx-react/type-aliases/GraphQueryResult.md)&lt;[`NeighborResult`](/api/rx-react/interfaces/NeighborResult.md)&lt;`T`, [`EdgeInfo`](/api/rx-plugin-graph/interfaces/EdgeInfo.md)&gt;&gt;&gt;

邻居实体数组的查询资源。
