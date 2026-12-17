# useFindOne()

```ts
function useFindOne<T>(EntityType, options): AiaoRxResource<InstanceType<T> | undefined>;
```

Defined in: [rx-angular/src/hooks.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/hooks.ts#L157)

查找第一个匹配条件的实体

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                            | Description               |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `EntityType` | `T`                                                                                                                                                             | 实体类                    |
| `options`    | [`UseOptions`](/api/rx-angular/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findOneOptions"`&gt;&gt; | 查询参数（where、排序等） |

## Returns

[`AiaoRxResource`](/api/rx-angular/interfaces/AiaoRxResource.md)&lt;`InstanceType`&lt;`T`&gt; \| `undefined`&gt;

返回包含实体的资源 signal
