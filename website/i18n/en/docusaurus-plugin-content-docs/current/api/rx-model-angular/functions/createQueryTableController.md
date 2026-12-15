# createQueryTableController()

```ts
function createQueryTableController<T>(options?): QueryTableController<T>;
```

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:19

创建不装配 VTable 的查询表格控制器。

## Type Parameters

| Type Parameter                                                                                                       | Default type                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) |

## Parameters

| Parameter  | Type                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| `options?` | [`QueryTableControllerOptions`](/api/rx-model-angular/interfaces/QueryTableControllerOptions.md)&lt;`T`&gt; |

## Returns

[`QueryTableController`](/api/rx-model-angular/classes/QueryTableController.md)&lt;`T`&gt;
