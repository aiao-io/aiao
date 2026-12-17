# get_rule_value()

```ts
function get_rule_value(rule): string;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.utils.ts:327](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.utils.ts#L327)

获取规则值的 SQL 表示

## Parameters

| Parameter | Type             | Description |
| --------- | ---------------- | ----------- |
| `rule`    | `QueryRuleValue` | 规则对象    |

## Returns

`string`

SQL 值字符串

## Remarks

子串类操作符不在这里拼模式串 —— 它们的值原样返回字面量，`%` `_` 由
[build\_substring\_condition](/api/rx-adapter-sqlite-core/functions/build_substring_condition.md) 当普通字符处理（SQLC-007）。
