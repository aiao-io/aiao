# useGraphNeighbors()

```ts
function useGraphNeighbors<T>(EntityType, options): AiaoRxResource<GraphQueryResult<NeighborResult<T, EdgeInfo>>>;
```

Defined in: [rx-vue/src/hooks.ts:397](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/hooks.ts#L397)

查找图结构中的邻居实体

## Type Parameters

| Type Parameter                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`GraphEntityType`](/api/rx-plugin-graph/type-aliases/GraphEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                              | Description                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `EntityType` | `T`                                                                                                                                                               | 实体类                                      |
| `options`    | [`UseOptions`](/api/rx-vue/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findNeighborsOptions"`&gt;&gt; | 图查询选项（entityId、direction、level 等） |

## Returns

[`AiaoRxResource`](/api/rx-vue/interfaces/AiaoRxResource.md)&lt;[`GraphQueryResult`](/api/rx-vue/type-aliases/GraphQueryResult.md)&lt;[`NeighborResult`](/api/rx-vue/interfaces/NeighborResult.md)&lt;`T`, [`EdgeInfo`](/api/rx-plugin-graph/interfaces/EdgeInfo.md)&gt;&gt;&gt;

包含邻居实体的响应式资源对象

## Example

```typescript
// 整体持有：resource 是 reactive 对象，解构会拿到一次性快照（见 AiaoRxResource）
const friends = useGraphNeighbors(User, {
  entityId: 'user-1',
  direction: 'out',
  level: 1
});
// 模板里用 friends.value / friends.isLoading
```
