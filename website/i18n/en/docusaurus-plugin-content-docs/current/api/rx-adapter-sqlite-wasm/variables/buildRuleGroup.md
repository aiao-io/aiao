# buildRuleGroup

```ts
const buildRuleGroup: <RG>(ruleGroup, fieldAliasMap?, entityMetadata?, adapter?, params?, scope?) => string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/query/query\_sql.d.ts:47

生成 ruleGroup sql 查询条件

## Type Parameters

| Type Parameter                                                                                       |
| ---------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-__typerg"></a> `RG` _extends_ [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md) |

## Parameters

| Parameter         | Type                                                                                           | Description                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ruleGroup`       | `RG`                                                                                           | 规则组对象                                                                            |
| `fieldAliasMap?`  | `Map`&lt;`string`, `string`&gt;                                                                | 字段别名映射                                                                          |
| `entityMetadata?` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                     | 实体元数据（可选）                                                                    |
| `adapter?`        | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md) | SQLite 适配器实例（可选，用于 EXISTS 查询）                                           |
| `params?`         | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[]   | bigint/binary 查询参数收集器                                                          |
| `scope?`          | [`RuleScope`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md)                             | 规则所在的查询层，缺省是顶层主表 `_`（树查询的递归成员、EXISTS 子查询各传自己的别名） |

## Returns

`string`

SQL 条件字符串
