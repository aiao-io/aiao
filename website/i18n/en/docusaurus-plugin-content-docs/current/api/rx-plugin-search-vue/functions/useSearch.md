# useSearch()

```ts
function useSearch(source, options?): UseSearchReturn;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L115)

将 `SearchHandle` 的响应式输出适配为 Vue composable。

## Parameters

| Parameter  | Type                                                                                                              | Description                                                                                                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`   | `MaybeRefOrGetter`&lt;[`SearchSourceLike`](/api/rx-plugin-search-vue/interfaces/SearchSourceLike.md)&gt;          | 暴露 `search()` 方法的数据源（`AiaoRx` / `RxCollection`）； 接受值 / `Ref` / getter，解析值变化时重建 handle                                                                                    |
| `options?` | `MaybeRefOrGetter`&lt;[`SearchOptions`](/api/rx-plugin-search-vue/interfaces/SearchOptions.md) \| `undefined`&gt; | 单次调用级 [SearchOptions](/api/rx-plugin-search-vue/interfaces/SearchOptions.md)；接受值 / `Ref` / getter， 语义变化（`collections` / `debounce` / `pageSize` / `snippetLength`）时重建 handle |

## Returns

[`UseSearchReturn`](/api/rx-plugin-search-vue/interfaces/UseSearchReturn.md)

## Example

```vue
<script setup>
const { query, results, state } = useSearch(db, { debounce: 200 });
</script>
<template><input v-model="query" /></template>
```
