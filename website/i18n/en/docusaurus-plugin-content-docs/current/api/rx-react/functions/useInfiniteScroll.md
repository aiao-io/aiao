# useInfiniteScroll()

```ts
function useInfiniteScroll<T>(EntityType, options): InfiniteScrollResource<InstanceType<T>>;
```

Defined in: [rx-react/src/useInfiniteScroll.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/useInfiniteScroll.ts#L106)

使用 AiaoRx 游标查询提供无限滚动状态。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `EntityType` | `T`                                                                                                                                                                |
| `options`    | [`UseOptions`](/api/rx-react/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findByCursorOptions"`&gt;&gt; |

## Returns

[`InfiniteScrollResource`](/api/rx-react/interfaces/InfiniteScrollResource.md)&lt;`InstanceType`&lt;`T`&gt;&gt;
