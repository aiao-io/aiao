# handle_exists()

```ts
function handle_exists(rule, entityMetadata, adapter, buildWhere?, scope?): string | null;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.utils.ts:916](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.utils.ts#L916)

处理 EXISTS/NOT EXISTS 操作符

## Parameters

| Parameter        | Type                                                                                                                             | Default value     | Description                                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rule`           | `QueryRule`                                                                                                                      | `undefined`       | 规则对象                                                                                                                                           |
| `entityMetadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                                       | `undefined`       | 外层实体元数据                                                                                                                                     |
| `adapter`        | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md)                                      | `undefined`       | SQLite 适配器实例                                                                                                                                  |
| `buildWhere?`    | (`ruleGroup`, `relationMetadata`, `existsScope`) => [`ExistsSubquery`](/api/rx-adapter-sqlite-core/interfaces/ExistsSubquery.md) | `undefined`       | 子查询 where 编译器，返回条件与子查询内部需要的 JOIN（SQLC-010）；第三个参数是这一层 子查询分到的别名，where 里的字段要挂在 `existsScope.alias` 上 |
| `scope?`         | [`RuleScope`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md)                                                               | `MAIN_RULE_SCOPE` | 这条规则所在的查询层，缺省是顶层主表 `_`；关联条件里「当前实体」那一侧用它的别名                                                                   |

## Returns

`string` \| `null`

EXISTS 条件 SQL；规则不是 exists/notExists 或字段不是关系时返回 null
