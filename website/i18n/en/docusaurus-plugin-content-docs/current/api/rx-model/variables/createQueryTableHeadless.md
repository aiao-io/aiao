# createQueryTableHeadless

```ts
const createQueryTableHeadless: <T>(options) => QueryTableController<T> = createQueryTableController;
```

Defined in: [rx-model/src/entity-table/headless.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/headless.ts#L40)

查询表格控制器工厂的 headless 别名。

创建不装配 VTable 的查询表格控制器。

## Type Parameters

| Type Parameter                                                                                                     | Default type                                                     |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| <a id="type-parameter-__typet"></a> `T` _extends_ [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) |

## Parameters

| Parameter  | Type                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `options?` | [`QueryTableControllerOptions`](/api/rx-model/interfaces/QueryTableControllerOptions.md)&lt;`T`&gt; |

## Returns

[`QueryTableController`](/api/rx-model/classes/QueryTableController.md)&lt;`T`&gt;
