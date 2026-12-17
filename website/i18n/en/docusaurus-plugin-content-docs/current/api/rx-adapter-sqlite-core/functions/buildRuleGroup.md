# buildRuleGroup()

```ts
function buildRuleGroup<RG>(ruleGroup, fieldAliasMap?, entityMetadata?, adapter?, params?, scope?): string;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.ts#L102)

生成 ruleGroup sql 查询条件

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-rg"></a> `RG` _extends_ [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md) |

## Parameters

| Parameter         | Type                                                                                         | Default value     | Description                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------- |
| `ruleGroup`       | `RG`                                                                                         | `undefined`       | 规则组对象                                                                            |
| `fieldAliasMap?`  | `Map`&lt;`string`, `string`&gt;                                                              | `...`             | 字段别名映射                                                                          |
| `entityMetadata?` | `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;           | `undefined`       | 实体元数据（可选）                                                                    |
| `adapter?`        | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md)  | `undefined`       | SQLite 适配器实例（可选，用于 EXISTS 查询）                                           |
| `params?`         | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] | `undefined`       | bigint/binary 查询参数收集器                                                          |
| `scope?`          | [`RuleScope`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md)                           | `MAIN_RULE_SCOPE` | 规则所在的查询层，缺省是顶层主表 `_`（树查询的递归成员、EXISTS 子查询各传自己的别名） |

## Returns

`string`

SQL 条件字符串
