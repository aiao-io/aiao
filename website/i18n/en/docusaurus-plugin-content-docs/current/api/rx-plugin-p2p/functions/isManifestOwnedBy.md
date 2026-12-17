# isManifestOwnedBy()

```ts
function isManifestOwnedBy(manifest, principal): boolean;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L139)

判断清单是否由指定认证主体在指定设备上持有。

## Parameters

| Parameter   | Type                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `manifest`  | `Pick`&lt;[`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md), `"holderId"`&gt; |
| `principal` | [`P2PPrincipal`](/api/rx-plugin-p2p/interfaces/P2PPrincipal.md)                                       |

## Returns

`boolean`
