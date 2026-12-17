# build_rule()

```ts
function build_rule(rule, fieldAliasMap, entityMetadata?, adapter?, buildRuleGroupFn?, params?, scope?): string;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.utils.ts:640](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.utils.ts#L640)

生成 rule sql 查询条件

## Parameters

| Parameter           | Type                                                                                         | Default value     | Description                                         |
| ------------------- | -------------------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------- |
| `rule`              | `QueryRule`                                                                                  | `undefined`       | 规则对象                                            |
| `fieldAliasMap`     | `Map`&lt;`string`, `string`&gt;                                                              | `undefined`       | 字段别名映射                                        |
| `entityMetadata?`   | `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;           | `undefined`       | 实体元数据                                          |
| `adapter?`          | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md)  | `undefined`       | SQLite 适配器实例（可选，用于 EXISTS 查询）         |
| `buildRuleGroupFn?` | [`BuildRuleGroupFn`](/api/rx-adapter-sqlite-core/type-aliases/BuildRuleGroupFn.md)           | `undefined`       | buildRuleGroup 函数引用（可选，用于 EXISTS 子查询） |
| `params?`           | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] | `undefined`       | bigint/binary 查询参数收集器                        |
| `scope?`            | [`RuleScope`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md)                           | `MAIN_RULE_SCOPE` | 规则所在的查询层，缺省是顶层主表 `_`                |

## Returns

`string`

SQL 条件字符串
