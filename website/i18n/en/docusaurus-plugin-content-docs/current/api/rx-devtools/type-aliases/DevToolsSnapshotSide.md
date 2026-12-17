# DevToolsSnapshotSide

```ts
type DevToolsSnapshotSide = 'meta' | 'file';
```

Defined in: [rx-devtools/src/provider/types.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/types.ts#L31)

一条快照记录来自元数据还是文件本体。

## Remarks

「两类缺失」（有元数据无文件 / 有文件无元数据）的判定完全建立在这个字段上：
同一 `logicalPath` 只出现 `meta` 或只出现 `file`，就是一类缺失。
