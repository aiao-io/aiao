# P2PDownloadOptions

Defined in: [rx-plugin-p2p/src/fallback.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L23)

P2P 选路的输入。服务器只在没有可用 peer 或 P2P 可重试地失败时被调用。

## Properties

### completedChunks? \{#completedchunks\}

```ts
readonly completedChunks?: Iterable<number, any, any>;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L39)

上次已完成的块；要求提供 `readChunk`。

---

### concurrency? \{#concurrency\}

```ts
readonly concurrency?: number;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L43)

同时在途的块请求数，1～8。

---

### fallback? \{#fallback\}

```ts
readonly fallback?: P2PServerFallback;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L29)

服务器回退下载器；不配置时 P2P 失败直接报错。

---

### manifest \{#manifest\}

```ts
readonly manifest: P2PFileManifest;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L25)

请求方信任的清单。

---

### onProgress? \{#onprogress\}

```ts
readonly onProgress?: (progress) => void;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L45)

本地进度事件，`route` 标明当前走 P2P 还是服务器。

#### Parameters

| Parameter                   | Type                                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `progress`                  | \{ `bytesTransferred`: `number`; `completedChunks`: `number`; `route`: `"p2p"` \| `"server"`; `totalBytes`: `number`; `totalChunks`: `number`; \} |
| `progress.bytesTransferred` | `number`                                                                                                                                          |
| `progress.completedChunks`  | `number`                                                                                                                                          |
| `progress.route`            | `"p2p"` \| `"server"`                                                                                                                             |
| `progress.totalBytes`       | `number`                                                                                                                                          |
| `progress.totalChunks`      | `number`                                                                                                                                          |

#### Returns

`void`

---

### readChunk? \{#readchunk\}

```ts
readonly readChunk?: (index) => Promise<Uint8Array<ArrayBufferLike>>;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L37)

读回已落盘的块：续传、回退时跳过已校验的块，并复核落盘结果。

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

Defined in: [rx-plugin-p2p/src/fallback.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L41)

单次块请求超时（毫秒）。

---

### signal? \{#signal\}

```ts
readonly signal?: AbortSignal;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L33)

取消整个下载。

---

### sources \{#sources\}

```ts
readonly sources: readonly P2PChunkSource[];
```

Defined in: [rx-plugin-p2p/src/fallback.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L27)

已认证的持有 peer；为空时直接走服务器。

---

### token? \{#token\}

```ts
readonly token?: string;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L31)

服务器下载使用的认证凭据。

---

### writeChunk \{#writechunk\}

```ts
readonly writeChunk: (index, bytes) => Promise<void>;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L35)

落盘一个已校验的块。

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `index`   | `number`     |
| `bytes`   | `Uint8Array` |

#### Returns

`Promise`&lt;`void`&gt;
