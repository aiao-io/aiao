# getSyncType()

```ts
function getSyncType(metadata, globalSync?): RepositorySyncType;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L84)

从 EntityMetadata 获取同步类型

## Parameters

| Parameter     | Type                                                                                                                        | Description                                                                         |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `metadata`    | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                                  | 实体元数据                                                                          |
| `globalSync?` | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) | 全局同步配置（可选，作为回退）；传实例解析器 `rx.entitySync` 时连同实例覆盖一起解析 |

## Returns

[`RepositorySyncType`](/api/rx/type-aliases/RepositorySyncType.md)

同步类型

## Example

```ts
// Full sync (双向同步)
const metadata = {
  sync: {
    type: SyncType.Full,
    local: { adapter: 'sqlite' },
    remote: `{ adapter: 'supabase' }`
  }
};
getSyncType(metadata); // 'full'

// Remote only (只读远程)
const metadata = {
  sync: {
    type: SyncType.None,
    remote: `{ adapter: 'supabase' }`
  }
};
getSyncType(metadata); // 'remote'

// Local only (只本地)
const metadata = {
  sync: {
    type: SyncType.None,
    local: `{ adapter: 'sqlite' }`
  }
};
getSyncType(metadata); // 'local'

// No sync (系统表)
const metadata = { sync: undefined };
getSyncType(metadata); // 'none'

// 使用全局配置回退
const metadata = { sync: undefined };
const globalSync = { type: SyncType.Full, local: {...}, remote: {...} };
getSyncType(metadata, globalSync); // 'full'
```
