# getSyncCapability()

```ts
function getSyncCapability(syncType): RepositorySyncCapability;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L190)

读取某个同步类型的能力

## Parameters

| Parameter  | Type                                                               | Description |
| ---------- | ------------------------------------------------------------------ | ----------- |
| `syncType` | [`RepositorySyncType`](/api/rx/type-aliases/RepositorySyncType.md) | 同步类型    |

## Returns

[`RepositorySyncCapability`](/api/rx/interfaces/RepositorySyncCapability.md)

该类型在 pull / push 两个方向上的能力

## Example

```ts
getSyncCapability('remote'); // `{ pull: true,  push: false, offlineWrite: false }`
getSyncCapability('querycache'); // `{ pull: true,  push: false, offlineWrite: true }`
getSyncCapability('local'); // `{ pull: false, push: false, offlineWrite: false }`
```
