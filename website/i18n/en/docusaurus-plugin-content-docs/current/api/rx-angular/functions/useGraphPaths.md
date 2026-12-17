# useGraphPaths()

```ts
function useGraphPaths<T>(EntityType, options): AiaoRxResource<GraphQueryResult<GraphPath<T>>>;
```

Defined in: [rx-angular/src/hooks.ts:299](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/hooks.ts#L299)

查找图结构中两个实体之间的路径

## Type Parameters

| Type Parameter                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`GraphEntityType`](/api/rx-plugin-graph/type-aliases/GraphEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                              | Description                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `EntityType` | `T`                                                                                                                                                               | 实体类                                   |
| `options`    | [`UseOptions`](/api/rx-angular/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findPathsOptions"`&gt;&gt; | 路径查询参数（fromId、toId、最大深度等） |

## Returns

[`AiaoRxResource`](/api/rx-angular/interfaces/AiaoRxResource.md)&lt;[`GraphQueryResult`](/api/rx-angular/type-aliases/GraphQueryResult.md)&lt;[`GraphPath`](/api/rx-angular/interfaces/GraphPath.md)&lt;`T`&gt;&gt;&gt;

返回包含路径的资源 signal

## Example

```typescript
const paths = useGraphPaths(User, {
  fromId: 'user-1',
  toId: 'user-2',
  maxDepth: 5
});
```
