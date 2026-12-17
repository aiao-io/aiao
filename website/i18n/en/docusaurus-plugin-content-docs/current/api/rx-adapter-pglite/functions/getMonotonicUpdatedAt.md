# getMonotonicUpdatedAt()

```ts
function getMonotonicUpdatedAt<T>(entity, preferred?): Date;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L77)

保证 updatedAt 单调递增：
同一毫秒内多次 update 时递增 1ms，避免同步端按 updatedAt 比较失效。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                      |
| ------------ | ------------------------- |
| `entity`     | `InstanceType`&lt;`T`&gt; |
| `preferred?` | `Date`                    |

## Returns

`Date`
