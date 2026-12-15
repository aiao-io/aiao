# createQueryBuilderService()

```ts
function createQueryBuilderService<T>(options?): QueryBuilderService<T>;
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:176

创建 QueryBuilderService 实例的工厂函数

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Parameters

| Parameter  | Type                                                                                                      | Description |
| ---------- | --------------------------------------------------------------------------------------------------------- | ----------- |
| `options?` | [`QueryBuilderServiceOptions`](/api/rx-model-angular/interfaces/QueryBuilderServiceOptions.md)&lt;`T`&gt; | 服务选项    |

## Returns

[`QueryBuilderService`](/api/rx-model-angular/classes/QueryBuilderService.md)&lt;`T`&gt;

新的 QueryBuilderService 实例
