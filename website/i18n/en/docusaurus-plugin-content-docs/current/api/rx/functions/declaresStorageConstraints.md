# declaresStorageConstraints()

```ts
function declaresStorageConstraints(metadata): boolean;
```

Defined in: [rx/src/system/constraint-drift.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L88)

实体是否声明了任何声明式存储约束（CHECK / 条件唯一索引 / 区间排他 / 生成列 / 高级索引，含继承与存储覆盖来的）。

## Parameters

| Parameter  | Type                                                       |
| ---------- | ---------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) |

## Returns

`boolean`

## Remarks

能力判定（AC#6：适配器没有漂移检查即报不支持）与 SQLite 宿主版本门槛（AC#7）都以它为准：
一项都没声明的应用不受这两道门影响。
