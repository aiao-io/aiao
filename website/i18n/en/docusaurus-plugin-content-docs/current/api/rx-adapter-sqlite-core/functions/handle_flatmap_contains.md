# handle_flatmap_contains()

```ts
function handle_flatmap_contains(entityMetadata, originalField, rule, tableAlias?): string | null;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.utils.ts:491](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.utils.ts#L491)

处理 keyValue 字段的 contains/notContains 查询

## Parameters

| Parameter        | Type                                                       | Default value      | Description                                                   |
| ---------------- | ---------------------------------------------------------- | ------------------ | ------------------------------------------------------------- |
| `entityMetadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | `undefined`        | -                                                             |
| `originalField`  | `string`                                                   | `undefined`        | -                                                             |
| `rule`           | `QueryRuleValue`                                           | `undefined`        | -                                                             |
| `tableAlias?`    | `string`                                                   | `MAIN_TABLE_ALIAS` | 列所在表的别名：EXISTS 子查询里是子查询根表，不是顶层主表 `_` |

## Returns

`string` \| `null`

## Remarks

**已知限制**：当前实现假定点号仅用于嵌套路径分隔。
如果 keyValue 对象内部的键本身包含点号，此方法将无法正确工作。
详见 query_sql.ts 中 `_try_process_top_level_flatmap` 的文档说明。

返回 `null` 表示「这条规则不归本函数管」（交回通用子串路径），与「匹配空集」是两回事 ——
后者必须返回恒真/恒假常量。曾经在条目全为空时返回 `''`：`build_substring_rule` 只把 `null`
当作「不归我管」，于是空串被原样带出，再被 `buildRuleGroup` 的 `.filter(Boolean)` 删掉，
一条本该收窄结果的 `contains` 过滤器换到了整张表。
