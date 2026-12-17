# useFindOneOrFail()

```ts
function useFindOneOrFail<T>(EntityType, options): AiaoRxResource<InstanceType<T> | undefined>;
```

Defined in: [rx-react/src/hooks.ts:204](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/hooks.ts#L204)

查找第一个匹配实体，仓库未找到时把错误写入资源。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                                | Description                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `EntityType` | `T`                                                                                                                                                                 | 实体类型。                               |
| `options`    | [`UseOptions`](/api/rx-react/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findOneOrFailOptions"`&gt;&gt; | `findOneOrFail` 查询选项或幂等 factory。 |

## Returns

[`AiaoRxResource`](/api/rx-react/interfaces/AiaoRxResource.md)&lt;`InstanceType`&lt;`T`&gt; \| `undefined`&gt;

未匹配时 `error` 有值且 `hasValue` 为 `false` 的查询资源。
