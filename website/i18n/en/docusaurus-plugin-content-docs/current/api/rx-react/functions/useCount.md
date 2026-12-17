# useCount()

```ts
function useCount<T>(EntityType, options): AiaoRxResource<number>;
```

Defined in: [rx-react/src/hooks.ts:266](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/hooks.ts#L266)

统计匹配实体数量。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                        | Description                      |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `EntityType` | `T`                                                                                                                                                         | 实体类型。                       |
| `options`    | [`UseOptions`](/api/rx-react/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"countOptions"`&gt;&gt; | `count` 查询选项或幂等 factory。 |

## Returns

[`AiaoRxResource`](/api/rx-react/interfaces/AiaoRxResource.md)&lt;`number`&gt;

以 `0` 为初值的数量资源。
