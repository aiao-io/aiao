# exclusionRangeExpressionPG()

```ts
function exclusionRangeExpressionPG(range): string;
```

Defined in: [rx/src/entity/exclusion-constraint.ts:230](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L230)

PG 侧一维区间的 `EXCLUDE` 元素表达式。

## Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `range`   | [`CompiledExclusionRange`](/api/rx/interfaces/CompiledExclusionRange.md) |

## Returns

`string`

## Remarks

倒置区间以 `CASE` 映射成 `'empty'`：范围构造函数遇 `from > to` 抛 `22000`，
而 SQLite 触发器把它当空区间放行——两后端都按空区间处理，错误类才不分叉。

bigint 的 `[]` 维多一个分支：PG 把离散闭区间规范化成 `[from, to + 1)`，`to` 取 int8 最大值时
抛 `22003`，合法的一行没有任何竞争行也写不进去。离散值域里「≤ 最大值」与「上方无界」是同一组取值，
这一行按 `int8range(from, NULL, '[)')` 构造，相交判定与 SQLite 触发器一致；冲突键里这一端于是与无界
同形，PG 上违约归一后的 `ranges` 报 `null`（SQLite 报原值）。表达式进约束名的哈希，这一分支让
bigint `[]` 维的排他换了名，既有库须按迁移说明重建；其余值域与 `[)` 维的表达式逐字不变。
