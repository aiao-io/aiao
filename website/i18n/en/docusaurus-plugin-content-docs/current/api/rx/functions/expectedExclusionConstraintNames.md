# expectedExclusionConstraintNames()

```ts
function expectedExclusionConstraintNames(metadata): string[];
```

Defined in: [rx/src/system/constraint-drift.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L59)

元数据确定性生成的全部区间排他约束名（`ex_`，阶段 C）。

## Parameters

| Parameter  | Type                                                       |
| ---------- | ---------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) |

## Returns

`string`[]

## Remarks

这是**约束**名：PG 上就是 `EXCLUDE` 约束本身；SQLite 上每条约束落成两个触发器，
适配器用 `exclusionTriggerNames` 展开后再比对。
