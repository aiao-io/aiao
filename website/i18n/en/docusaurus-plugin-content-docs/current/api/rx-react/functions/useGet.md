# useGet()

```ts
function useGet<T>(EntityType, options): AiaoRxResource<InstanceType<T> | undefined>;
```

Defined in: [rx-react/src/hooks.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/hooks.ts#L168)

通过 ID 获取单个实体。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                      | Description                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `EntityType` | `T`                                                                                                                                                       | 实体类型。                     |
| `options`    | [`UseOptions`](/api/rx-react/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"getOptions"`&gt;&gt; | `get` 查询选项或幂等 factory。 |

## Returns

[`AiaoRxResource`](/api/rx-react/interfaces/AiaoRxResource.md)&lt;`InstanceType`&lt;`T`&gt; \| `undefined`&gt;

未找到时 `value` 为 `undefined` 的查询资源。
