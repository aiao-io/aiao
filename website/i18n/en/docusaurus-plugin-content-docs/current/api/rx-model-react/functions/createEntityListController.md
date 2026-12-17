# createEntityListController()

```ts
function createEntityListController<T>(options?): EntityListController<T>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:131

创建不依赖展示层的实体列表控制器。

## Type Parameters

| Type Parameter                                                                                                     | Default type                                                           |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-react/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-react/type-aliases/EntityInstance.md) |

## Parameters

| Parameter  | Type                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------- |
| `options?` | [`EntityListControllerOptions`](/api/rx-model-react/interfaces/EntityListControllerOptions.md)&lt;`T`&gt; |

## Returns

[`EntityListController`](/api/rx-model-react/classes/EntityListController.md)&lt;`T`&gt;
