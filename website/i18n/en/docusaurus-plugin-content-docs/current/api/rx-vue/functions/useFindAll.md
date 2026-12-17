# useFindAll()

```ts
function useFindAll<T>(EntityType, options): AiaoRxResource<InstanceType<T>[]>;
```

Defined in: [rx-vue/src/hooks.ts:356](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/hooks.ts#L356)

查找所有实体

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                        | Description |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `EntityType` | `T`                                                                                                                                                         | 实体类      |
| `options`    | [`UseOptions`](/api/rx-vue/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findAllOptions"`&gt;&gt; | 查询选项    |

## Returns

[`AiaoRxResource`](/api/rx-vue/interfaces/AiaoRxResource.md)&lt;`InstanceType`&lt;`T`&gt;[]&gt;

包含所有实体的响应式资源对象
