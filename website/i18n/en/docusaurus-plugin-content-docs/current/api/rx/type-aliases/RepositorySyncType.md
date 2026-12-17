# RepositorySyncType

```ts
type RepositorySyncType = 'full' | 'filter' | 'querycache' | 'remote' | 'local' | 'none';
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L21)

Repository 同步类型

- `full`: 双向同步，本地和远程数据完全同步
- `filter`: 条件同步，根据过滤条件同步部分数据
- `querycache`: 查询缓存同步，按需拉取并缓存远程数据
- `remote`: 只读远程，数据仅存在于远程
- `local`: 只本地，数据仅存在于本地
- `none`: 不同步
