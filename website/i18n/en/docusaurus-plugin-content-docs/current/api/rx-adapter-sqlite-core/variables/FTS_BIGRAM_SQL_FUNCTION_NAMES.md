# FTS_BIGRAM_SQL_FUNCTION_NAMES

```ts
const FTS_BIGRAM_SQL_FUNCTION_NAMES: readonly string[];
```

Defined in: [rx-adapter-sqlite-core/src/fts5/cjk-bigram.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/fts5/cjk-bigram.ts#L124)

客户端要以同一份实现注册的全部函数名：现名，以及改名之前的旧名。

## Remarks

新生成的 trigger 与 backfill 只用 [FTS\_BIGRAM\_SQL\_FUNCTION](/api/rx-adapter-sqlite-core/variables/FTS_BIGRAM_SQL_FUNCTION.md)。旧名是给升级过来的库用的：那些库里已经落盘的
FTS trigger 按名调用旧函数，升级不改写它们，只注册现名的话之后每次业务写入都报 `no such function`。
搜索插件的漂移检测会把这些 trigger 按现名重建，所有旧库都重建过之后旧名可以从这里去掉。
