# useGraphPaths()

```ts
function useGraphPaths<T>(EntityType, options): AiaoRxResource<GraphQueryResult<GraphPath<T>>>;
```

Defined in: [rx-react/src/hooks.ts:310](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/hooks.ts#L310)

查找图实体之间的路径。

## Type Parameters

| Type Parameter                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`GraphEntityType`](/api/rx-plugin-graph/type-aliases/GraphEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                            | Description                  |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `EntityType` | `T`                                                                                                                                                             | 图实体类型。                 |
| `options`    | [`UseOptions`](/api/rx-react/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findPathsOptions"`&gt;&gt; | 路径查询选项或幂等 factory。 |

## Returns

[`AiaoRxResource`](/api/rx-react/interfaces/AiaoRxResource.md)&lt;[`GraphQueryResult`](/api/rx-react/type-aliases/GraphQueryResult.md)&lt;[`GraphPath`](/api/rx-react/interfaces/GraphPath.md)&lt;`T`&gt;&gt;&gt;

路径结果数组的查询资源。
