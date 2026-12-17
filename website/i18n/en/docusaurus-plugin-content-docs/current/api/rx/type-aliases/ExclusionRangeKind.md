# ExclusionRangeKind

```ts
type ExclusionRangeKind = 'timestamp' | 'integer' | 'bigint';
```

Defined in: [rx/src/entity/exclusion-constraint.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L77)

区间维的值域：决定 PG 侧的范围类型（`tstzrange` / `int8range`）与端点值的 JS 形态。
