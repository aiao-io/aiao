# getEntitySync()

```ts
function getEntitySync(EntityType, source): SyncOptions | undefined;
```

Defined in: [rx/src/entity/primary-adapter.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/primary-adapter.ts#L66)

取实体生效的同步配置。

## Parameters

| Parameter    | Type                                                                                                                                       | Description                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md)                                                                                         | 实体类                                                                                                                        |
| `source`     | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) \| `undefined` | 实例的解析器 `rx.entitySync`（含实例覆盖）；传数据库级 `sync` 时 只按「实体元数据优先于数据库级配置」解析，不认识任何实例覆盖 |

## Returns

[`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| `undefined`
