# findP2PFileHolders()

```ts
function findP2PFileHolders(records, contentHash): readonly P2PManifestRecord[];
```

Defined in: [rx-plugin-p2p/src/manifest.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L149)

从同步结果中取出某内容的持有声明。

## Parameters

| Parameter     | Type                                                                                 |
| ------------- | ------------------------------------------------------------------------------------ |
| `records`     | readonly [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md)[] |
| `contentHash` | `string`                                                                             |

## Returns

readonly [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md)[]

## Remarks

跳过结构畸形的行；每个持有者只留 `updatedAt` 最新的一行，结果按 `updatedAt` 倒序。
声明不按时间过期，也不拿本机时钟比较远端时间戳——是否在线由连接探测回答。
