# toSyncManifestDocument()

```ts
function toSyncManifestDocument(record): Record<string, unknown>;
```

Defined in: [rx-plugin-p2p/src/discovery.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/discovery.ts#L75)

把持有声明转成同步文档，明确声明它走同步而不是本地 storage。

## Parameters

| Parameter | Type                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `record`  | [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md) |

## Returns

`Record`&lt;`string`, `unknown`&gt;
