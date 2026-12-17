# createQueryBuilderService()

```ts
function createQueryBuilderService<T>(options?): QueryBuilderService<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:573](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L573)

创建 QueryBuilderService 实例的工厂函数

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Parameters

| Parameter  | Type                                                                                              | Description |
| ---------- | ------------------------------------------------------------------------------------------------- | ----------- |
| `options?` | [`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md)&lt;`T`&gt; | 服务选项    |

## Returns

[`QueryBuilderService`](/api/rx-model/classes/QueryBuilderService.md)&lt;`T`&gt;

新的 QueryBuilderService 实例
