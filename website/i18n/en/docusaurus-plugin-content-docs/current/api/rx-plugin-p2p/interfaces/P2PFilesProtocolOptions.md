# P2PFilesProtocolOptions

Defined in: [rx-plugin-p2p/src/files-protocol.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/files-protocol.ts#L38)

files 协议的供块选项；两项都提供时本端才供块。

## Properties

### authorize? \{#authorize\}

```ts
readonly authorize?: (context) => void | Promise<void>;
```

Defined in: [rx-plugin-p2p/src/files-protocol.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/files-protocol.ts#L42)

在查找、读取本地文件之前校验这次请求；抛错即以 `unauthorized` 拒绝，错误文本原样告诉对端。

#### Parameters

| Parameter | Type                                                                                    |
| --------- | --------------------------------------------------------------------------------------- |
| `context` | [`P2PFilesAuthorizeContext`](/api/rx-plugin-p2p/interfaces/P2PFilesAuthorizeContext.md) |

#### Returns

`void` \| `Promise`&lt;`void`&gt;

---

### contents? \{#contents\}

```ts
readonly contents?: P2PContentLookup;
```

Defined in: [rx-plugin-p2p/src/files-protocol.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/files-protocol.ts#L40)

本端持有的内容表。

---

### maxConcurrentRequests? \{#maxconcurrentrequests\}

```ts
readonly maxConcurrentRequests?: number;
```

Defined in: [rx-plugin-p2p/src/files-protocol.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/files-protocol.ts#L44)

同时读盘并发送的入站请求数，1～32，缺省 8。
