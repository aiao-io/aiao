# createEntityListHeadless

```ts
const createEntityListHeadless: <T>(options) => EntityListController<T> = createEntityListController;
```

Defined in: [rx-model/src/entity-list/headless.ts:486](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L486)

实体列表控制器工厂的 headless 别名。

创建不依赖展示层的实体列表控制器。

## Type Parameters

| Type Parameter                                                                                                     | Default type                                                     |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| <a id="type-parameter-__typet"></a> `T` _extends_ [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) |

## Parameters

| Parameter  | Type                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `options?` | [`EntityListControllerOptions`](/api/rx-model/interfaces/EntityListControllerOptions.md)&lt;`T`&gt; |

## Returns

[`EntityListController`](/api/rx-model/classes/EntityListController.md)&lt;`T`&gt;
