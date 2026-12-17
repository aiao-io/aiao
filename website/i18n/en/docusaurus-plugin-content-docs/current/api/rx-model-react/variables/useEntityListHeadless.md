# useEntityListHeadless

```ts
const useEntityListHeadless: <T>(options) => UseEntityListResult<T> = useEntityList;
```

Defined in: [rx-model-react/src/headless.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/headless.ts#L87)

useEntityListHeadless 的等价命名别名。

React 实体列表绑定；查询、排序、分页、记录与能力输入只同步真正变化的项。

## Type Parameters

| Type Parameter                                                                                                           | Default type                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| <a id="type-parameter-__typet"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-react/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-react/type-aliases/EntityInstance.md) |

## Parameters

| Parameter  | Type                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------- |
| `options?` | [`EntityListControllerOptions`](/api/rx-model-react/interfaces/EntityListControllerOptions.md)&lt;`T`&gt; |

## Returns

[`UseEntityListResult`](/api/rx-model-react/interfaces/UseEntityListResult.md)&lt;`T`&gt;
