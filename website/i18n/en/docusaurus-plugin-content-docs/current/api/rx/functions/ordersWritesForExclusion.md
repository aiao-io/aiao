# ordersWritesForExclusion()

```ts
function ordersWritesForExclusion(metadata): boolean;
```

Defined in: [rx/src/system/exclusion-write-order.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-write-order.ts#L32)

实体的写入是否按「删除 → 更新 → 插入」排（声明了区间排他即是）。

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |

## Returns

`boolean`
