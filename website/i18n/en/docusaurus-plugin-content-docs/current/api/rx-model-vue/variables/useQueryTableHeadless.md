# useQueryTableHeadless

```ts
const useQueryTableHeadless: <T>(options) => UseQueryTableResult<T> = useQueryTable;
```

Defined in: [rx-model-vue/src/headless.ts:195](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/headless.ts#L195)

useQueryTableHeadless 的等价命名别名。

Vue 查询表格状态绑定；输入同步规则与 `useEntityList` 相同。

## Type Parameters

| Type Parameter                                                                                                         | Default type                                                         |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| <a id="type-parameter-__typet"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-vue/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-vue/type-aliases/EntityInstance.md) |

## Parameters

| Parameter  | Type                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| `options?` | [`QueryTableControllerOptions`](/api/rx-model-vue/interfaces/QueryTableControllerOptions.md)&lt;`T`&gt; |

## Returns

[`UseQueryTableResult`](/api/rx-model-vue/interfaces/UseQueryTableResult.md)&lt;`T`&gt;
