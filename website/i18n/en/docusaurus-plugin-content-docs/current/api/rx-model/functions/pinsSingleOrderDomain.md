# pinsSingleOrderDomain()

```ts
function pinsSingleOrderDomain(groupFields, fixedQuery): boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L70)

固定查询是否恰好钉住一条完整的排序域

## Parameters

| Parameter     | Type                                                                          | Description        |
| ------------- | ----------------------------------------------------------------------------- | ------------------ |
| `groupFields` | readonly `string`[]                                                           | 实体声明的分组字段 |
| `fixedQuery`  | [`ListFixedQuery`](/api/rx-model/interfaces/ListFixedQuery.md) \| `undefined` | 列表的固定查询     |

## Returns

`boolean`

整表排序要求没有固定条件；分组排序要求只有对全部分组字段各一条等值（或 `null`）条件
