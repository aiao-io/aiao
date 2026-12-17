# PerformSearch

```ts
type PerformSearch = (query, page, signal?) => Promise<SearchPage>;
```

Defined in: [rx-plugin-search/src/core/search-handle.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L45)

由 plugin.ts 注入的"真正干活"函数：给定查询词与页号，返回该页结果。

页号从 0 开始；空查询由 handle 在调用前过滤，此函数不会收到空串。

## Parameters

| Parameter | Type          |
| --------- | ------------- |
| `query`   | `string`      |
| `page`    | `number`      |
| `signal?` | `AbortSignal` |

## Returns

`Promise`&lt;[`SearchPage`](/api/rx-plugin-search/interfaces/SearchPage.md)&gt;
