# MAX_QUERY_TOKENS

```ts
const MAX_QUERY_TOKENS: 256 = 256;
```

Defined in: [rx-plugin-search/src/core/query-compiler.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/query-compiler.ts#L23)

单次查询最多保留的 token 数，远低于 SQLite bind / expression 硬上限。
