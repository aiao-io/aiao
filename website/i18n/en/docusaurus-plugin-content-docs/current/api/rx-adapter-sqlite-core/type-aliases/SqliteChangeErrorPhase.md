# SqliteChangeErrorPhase

```ts
type SqliteChangeErrorPhase = 'query' | 'process';
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.interface.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.interface.ts#L65)

变更处理失败的阶段

- `query`：回读变更行失败，这条变更的内容完全未知
- `process`：行已读到，转换或派发实体事件时失败
