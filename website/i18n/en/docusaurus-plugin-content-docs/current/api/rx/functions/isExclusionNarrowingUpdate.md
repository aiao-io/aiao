# isExclusionNarrowingUpdate()

```ts
function isExclusionNarrowingUpdate(metadata, change): boolean;
```

Defined in: [rx/src/system/exclusion-write-order.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-write-order.ts#L103)

一条更新对实体的全部区间排他而言是否「收窄」：至少碰了一列排他列，相等列不变，
每一维新区间都落在旧区间之内（端点比较；倒置 / 空区间收窄后仍是空区间）。

## Parameters

| Parameter  | Type                                                                   | Description                |
| ---------- | ---------------------------------------------------------------------- | -------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)             | 实体元数据                 |
| `change`   | [`ExclusionUpdateChange`](/api/rx/interfaces/ExclusionUpdateChange.md) | 更新的新旧值（属性名为键） |

## Returns

`boolean`
