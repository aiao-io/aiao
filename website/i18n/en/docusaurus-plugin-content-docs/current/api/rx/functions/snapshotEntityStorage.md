# snapshotEntityStorage()

```ts
function snapshotEntityStorage(declarations, entities, isSystemEntity): readonly EntityStorageOverride[];
```

Defined in: [rx/src/entity/storage-override.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/storage-override.ts#L89)

校验并冻结实例级存储声明，拒绝系统表、未注册目标与逻辑约束覆盖。

## Parameters

| Parameter        | Type                                                                              |
| ---------------- | --------------------------------------------------------------------------------- |
| `declarations`   | readonly [`EntityStorageOverride`](/api/rx/interfaces/EntityStorageOverride.md)[] |
| `entities`       | readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[]                     |
| `isSystemEntity` | (`entity`) => `boolean`                                                           |

## Returns

readonly [`EntityStorageOverride`](/api/rx/interfaces/EntityStorageOverride.md)[]
