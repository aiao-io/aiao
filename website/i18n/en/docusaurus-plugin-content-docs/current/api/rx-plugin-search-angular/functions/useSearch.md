# useSearch()

```ts
function useSearch(source, options?): UseSearchReturn;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L110)

将 `SearchHandle` 的响应式输出适配为 Angular signal。

必须在注入上下文中调用（内部 `inject(DestroyRef)`）。

## Parameters

| Parameter  | Type                                                                                                                                                                                           | Description                                                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`   | \| [`SearchSourceLike`](/api/rx-plugin-search-angular/interfaces/SearchSourceLike.md) \| `Signal`&lt;[`SearchSourceLike`](/api/rx-plugin-search-angular/interfaces/SearchSourceLike.md)&gt;    | 暴露 `search()` 方法的数据源（`AiaoRx` / `RxCollection`）； 接受普通值或 `Signal`，解析值变化时重建 handle                                                                                        |
| `options?` | \| [`SearchOptions`](/api/rx-plugin-search-angular/interfaces/SearchOptions.md) \| `Signal`&lt;[`SearchOptions`](/api/rx-plugin-search-angular/interfaces/SearchOptions.md) \| `undefined`&gt; | 单次调用级 [SearchOptions](/api/rx-plugin-search-angular/interfaces/SearchOptions.md)；接受普通值或 `Signal`， 语义变化（`collections` / `debounce` / `pageSize` / `snippetLength`）时重建 handle |

## Returns

[`UseSearchReturn`](/api/rx-plugin-search-angular/interfaces/UseSearchReturn.md)

## Example

```ts
readonly search = useSearch(this.db, { debounce: 200 });
readonly results = this.search.results;
onInput(e: Event) `{ this.search.query.set((e.target as HTMLInputElement).value); }`
```
