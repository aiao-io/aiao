# createQueryTableController()

```ts
function createQueryTableController<T>(options?): QueryTableController<T>;
```

Defined in: [rx-model/src/entity-table/headless.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/headless.ts#L34)

创建不装配 VTable 的查询表格控制器。

## Type Parameters

| Type Parameter                                                                                               | Default type                                                     |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) |

## Parameters

| Parameter  | Type                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `options?` | [`QueryTableControllerOptions`](/api/rx-model/interfaces/QueryTableControllerOptions.md)&lt;`T`&gt; |

## Returns

[`QueryTableController`](/api/rx-model/classes/QueryTableController.md)&lt;`T`&gt;
