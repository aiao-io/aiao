# useRepositoryQuery()

```ts
function useRepositoryQuery<T, TOptions, RT>(EntityType, method, defaultValue, options): AiaoRxResource<RT>;
```

Defined in: [rx-angular/src/hooks.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/hooks.ts#L45)

将实体仓库的 Observable 查询转换为惰性 Angular Signal 资源。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |
| <a id="type-parameter-toptions"></a> `TOptions`                                                |
| <a id="type-parameter-rt"></a> `RT`                                                            |

## Parameters

| Parameter      | Type                                                                         | Description                        |
| -------------- | ---------------------------------------------------------------------------- | ---------------------------------- |
| `EntityType`   | `T`                                                                          | 实体类型                           |
| `method`       | `string`                                                                     | 仓库静态查询方法名                 |
| `defaultValue` | `RT`                                                                         | 首次订阅前的默认值                 |
| `options`      | [`UseOptions`](/api/rx-angular/type-aliases/UseOptions.md)&lt;`TOptions`&gt; | 查询参数或返回查询参数的响应式函数 |

## Returns

[`AiaoRxResource`](/api/rx-angular/interfaces/AiaoRxResource.md)&lt;`RT`&gt;

查询值、错误与加载状态 signals
