# useSearch()

```ts
function useSearch(source, options?): UseSearchReturn;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L90)

将 `SearchHandle` 的响应式输出适配为 React hook。

## Parameters

| Parameter  | Type                                                                             | Description                                                                         |
| ---------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `source`   | [`SearchSourceLike`](/api/rx-plugin-search-react/interfaces/SearchSourceLike.md) | 暴露 `search()` 方法的数据源（`AiaoRx` / `RxCollection`）                           |
| `options?` | [`SearchOptions`](/api/rx-plugin-search-react/interfaces/SearchOptions.md)       | 单次调用级 [SearchOptions](/api/rx-plugin-search-react/interfaces/SearchOptions.md) |

## Returns

[`UseSearchReturn`](/api/rx-plugin-search-react/interfaces/UseSearchReturn.md)

## Example

```tsx
const { query, setQuery, results, state } = useSearch(db, { debounce: 200 });
return <input value={query} onChange={e => setQuery(e.target.value)} />;
```
