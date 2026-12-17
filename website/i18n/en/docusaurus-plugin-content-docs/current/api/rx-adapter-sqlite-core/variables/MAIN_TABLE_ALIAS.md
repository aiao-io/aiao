# MAIN_TABLE_ALIAS

```ts
const MAIN_TABLE_ALIAS: '_';
```

Defined in: [rx-adapter-sqlite-core/src/query/sql\_alias.utils.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/sql_alias.utils.ts#L14)

表别名相关的**叶子**工具模块

## Remarks

这些常量与格式化函数同时被 `join_sql`（JOIN 规划）和 `query_sql.utils`（条件编译）使用。
自 SQLC-010 起 `query_sql.utils` 需要为 EXISTS 子查询重跑 JOIN 规划，
若把它们继续留在 `query_sql.utils` 里，就会形成 `join_sql ⇄ query_sql.utils` 的循环依赖。
因此单独抽成一个不依赖任何查询模块的叶子模块。
