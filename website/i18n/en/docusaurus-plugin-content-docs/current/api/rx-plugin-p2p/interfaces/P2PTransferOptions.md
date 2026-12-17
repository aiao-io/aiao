# P2PTransferOptions

Defined in: [rx-plugin-p2p/src/transfer.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L28)

传输落盘与进度回调。

## Properties

### completedChunks? \{#completedchunks\}

```ts
readonly completedChunks?: Iterable<number, any, any>;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L42)

上次已完成的块；要求提供 `readChunk`，读不出或校验不过的块会重新拉取。

---

### concurrency? \{#concurrency\}

```ts
readonly concurrency?: number;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L44)

同时在途的块请求数，1～8；默认取 2 与持有 peer 数中的较大者。

---

### manifest \{#manifest\}

```ts
readonly manifest: P2PFileManifest;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L30)

请求方信任的清单：块划分与校验都以它为准。

---

### maxAttemptsPerChunk? \{#maxattemptsperchunk\}

```ts
readonly maxAttemptsPerChunk?: number;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L46)

单个块最多尝试次数；默认为 peer 数的两倍且不少于 2。

---

### maxPeerFailures? \{#maxpeerfailures\}

```ts
readonly maxPeerFailures?: number;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L48)

peer 连续失败多少次后被隔离，默认 3；送达一个有效块即清零。

---

### onProgress? \{#onprogress\}

```ts
readonly onProgress?: (progress) => void;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L54)

每落盘一个块回调一次；回调抛错会中止传输。

#### Parameters

| Parameter  | Type                                                                          |
| ---------- | ----------------------------------------------------------------------------- |
| `progress` | [`P2PTransferProgress`](/api/rx-plugin-p2p/interfaces/P2PTransferProgress.md) |

#### Returns

`void`

---

### readChunk? \{#readchunk\}

```ts
readonly readChunk?: (index) => Promise<Uint8Array<ArrayBufferLike>>;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L40)

读回已落盘的块：续传前校验已完成块，传完后逐块复核落盘结果并核对整文件哈希。

省略时按块序流式写入，接收端至多缓冲 8 个块。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `index`   | `number` |

#### Returns

`Promise`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;

---

### requestTimeoutMs? \{#requesttimeoutms\}

```ts
readonly requestTimeoutMs?: number;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L50)

单次块请求超时（毫秒），1～2147483647，默认 30000；不理会取消信号的 source 也会按时放弃。

---

### signal? \{#signal\}

```ts
readonly signal?: AbortSignal;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L52)

取消整个传输；原因原样透传给调用方。

---

### sources \{#sources\}

```ts
readonly sources: readonly P2PChunkSource[];
```

Defined in: [rx-plugin-p2p/src/transfer.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L32)

已认证的持有 peer；按负载分配块，连续失败的 peer 被隔离。

---

### writeChunk \{#writechunk\}

```ts
readonly writeChunk: (index, bytes) => Promise<void>;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L34)

落盘一个已校验的块；写入失败按存储故障处理，不可重试。

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `index`   | `number`     |
| `bytes`   | `Uint8Array` |

#### Returns

`Promise`&lt;`void`&gt;
