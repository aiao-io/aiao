# createQueryBuilderController()

```ts
function createQueryBuilderController<T>(options?): QueryBuilderController<T>;
```

Defined in: packages/rx-model/dist/query-builder/services/headless.d.ts:67

创建复用现有查询服务的 headless 控制器。

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Parameters

| Parameter  | Type                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| `options?` | [`QueryBuilderControllerOptions`](/api/rx-model-angular/interfaces/QueryBuilderControllerOptions.md)&lt;`T`&gt; |

## Returns

[`QueryBuilderController`](/api/rx-model-angular/classes/QueryBuilderController.md)&lt;`T`&gt;
