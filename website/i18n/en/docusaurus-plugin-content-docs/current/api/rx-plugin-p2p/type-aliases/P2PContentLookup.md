# P2PContentLookup

```ts
type P2PContentLookup = (contentHash) => P2PLocalContent | undefined | Promise<P2PLocalContent | undefined>;
```

Defined in: [rx-plugin-p2p/src/files-protocol.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/files-protocol.ts#L25)

按内容哈希查本端持有的文件；没有时返回 undefined。

## Parameters

| Parameter     | Type     |
| ------------- | -------- |
| `contentHash` | `string` |

## Returns

\| [`P2PLocalContent`](/api/rx-plugin-p2p/interfaces/P2PLocalContent.md)
\| `undefined`
\| `Promise`&lt;[`P2PLocalContent`](/api/rx-plugin-p2p/interfaces/P2PLocalContent.md) \| `undefined`&gt;
