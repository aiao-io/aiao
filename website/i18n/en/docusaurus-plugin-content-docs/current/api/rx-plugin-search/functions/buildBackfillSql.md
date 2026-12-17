# buildBackfillSql()

```ts
function buildBackfillSql(plan): string;
```

Defined in: [rx-plugin-search/src/core/fts5-runtime.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-runtime.ts#L192)

回填 SQL：外部内容 FTS5 表用 rowid 绑定主键；stringArray 字段走 json_each 子查询。

## Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `plan`    | [`FtsInstallPlan`](/api/rx-plugin-search/interfaces/FtsInstallPlan.md) |

## Returns

`string`
