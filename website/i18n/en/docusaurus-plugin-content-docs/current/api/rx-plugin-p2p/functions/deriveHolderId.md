# deriveHolderId()

```ts
function deriveHolderId(principal): string;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L44)

由认证身份派生稳定的持有者 ID；不把凭据本身写入清单。

## Parameters

| Parameter   | Type                                                            |
| ----------- | --------------------------------------------------------------- |
| `principal` | [`P2PPrincipal`](/api/rx-plugin-p2p/interfaces/P2PPrincipal.md) |

## Returns

`string`

## Throws

TypeError 主体或设备标识为空
