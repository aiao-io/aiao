# useGraphNeighbors()

```ts
function useGraphNeighbors<T>(EntityType, options): AiaoRxResource<GraphQueryResult<NeighborResult<T, EdgeInfo>>>;
```

Defined in: [rx-angular/src/hooks.ts:259](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/hooks.ts#L259)

查找图结构中的邻接实体

## Type Parameters

| Type Parameter                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`GraphEntityType`](/api/rx-plugin-graph/type-aliases/GraphEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                                  | Description                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `EntityType` | `T`                                                                                                                                                                   | 实体类                               |
| `options`    | [`UseOptions`](/api/rx-angular/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findNeighborsOptions"`&gt;&gt; | 图查询参数（entityId、方向、层级等） |

## Returns

[`AiaoRxResource`](/api/rx-angular/interfaces/AiaoRxResource.md)&lt;[`GraphQueryResult`](/api/rx-angular/type-aliases/GraphQueryResult.md)&lt;[`NeighborResult`](/api/rx-angular/interfaces/NeighborResult.md)&lt;`T`, [`EdgeInfo`](/api/rx-plugin-graph/interfaces/EdgeInfo.md)&gt;&gt;&gt;

返回包含邻居实体的资源 signal

## Example

```typescript
const friends = useGraphNeighbors(User, {
  entityId: 'user-1',
  direction: 'out',
  level: 1
});
```
