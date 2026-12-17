# peerIdentityKey()

```ts
function peerIdentityKey(identity): string;
```

Defined in: [rx-plugin-p2p/src/session/identity.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/identity.ts#L20)

身份的稳定键，用于按对端登记与去重；用户、设备或实例任一不同，键就不同。

## Parameters

| Parameter  | Type                                                                  |
| ---------- | --------------------------------------------------------------------- |
| `identity` | [`P2PPeerIdentity`](/api/rx-plugin-p2p/interfaces/P2PPeerIdentity.md) |

## Returns

`string`
