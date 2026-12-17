# SearchBackendId

```ts
type SearchBackendId = 'fts5' | 'pg-tsvector';
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L27)

已实现的搜索后端标识。

- `fts5` —— SQLite FTS5 外部内容虚拟表（`@aiao/rx-adapter-sqlite-core` 家族）
- `pg-tsvector` —— PostgreSQL 物化 `tsvector` 列 + GIN 索引（`@aiao/rx-adapter-pglite`）
