# useQueryBuilderHeadless

```ts
const useQueryBuilderHeadless: <T>(options) => UseQueryBuilderResult<T> = useQueryBuilder;
```

Defined in: [rx-model-react/src/headless.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/headless.ts#L60)

useQueryBuilderHeadless 的等价命名别名。

React 查询构建器绑定；控制器随组件 state 保留，卸载后随组件回收。

## Type Parameters

| Type Parameter                          | Default type                        |
| --------------------------------------- | ----------------------------------- |
| <a id="type-parameter-__typet"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Parameters

| Parameter  | Type                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `options?` | [`QueryBuilderControllerOptions`](/api/rx-model-react/interfaces/QueryBuilderControllerOptions.md)&lt;`T`&gt; |

## Returns

[`UseQueryBuilderResult`](/api/rx-model-react/interfaces/UseQueryBuilderResult.md)&lt;`T`&gt;
