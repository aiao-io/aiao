# useFindByCursor()

```ts
function useFindByCursor<T>(EntityType, options): AiaoRxResource<InstanceType<T>[]>;
```

Defined in: [rx-angular/src/hooks.ts:203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/hooks.ts#L203)

使用游标分页查找实体

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                                 | Description |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `EntityType` | `T`                                                                                                                                                                  | 实体类      |
| `options`    | [`UseOptions`](/api/rx-angular/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findByCursorOptions"`&gt;&gt; | 游标参数    |

## Returns

[`AiaoRxResource`](/api/rx-angular/interfaces/AiaoRxResource.md)&lt;`InstanceType`&lt;`T`&gt;[]&gt;

返回包含实体数组的资源 signal
