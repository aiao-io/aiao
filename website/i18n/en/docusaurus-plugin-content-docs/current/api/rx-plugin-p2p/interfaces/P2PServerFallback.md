# P2PServerFallback

Defined in: [rx-plugin-p2p/src/fallback.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L7)

服务器回退下载器；实现方负责复用现有 HTTP 适配器的认证配置。

## Properties

### download \{#download\}

```ts
readonly download: (options) => Promise<ReadableStream<Uint8Array<ArrayBufferLike>>>;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L15)

打开整个文件的字节流，例如 `fetch()` 响应的 `body`。

#### Parameters

| Parameter          | Type                                                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `options`          | \{ `manifest`: [`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md); `signal?`: `AbortSignal`; `token?`: `string`; \} |
| `options.manifest` | [`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md)                                                                  |
| `options.signal?`  | `AbortSignal`                                                                                                                          |
| `options.token?`   | `string`                                                                                                                               |

#### Returns

`Promise`&lt;`ReadableStream`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;&gt;

#### Remarks

字节按清单切块、逐块校验通过才落盘，读流时只缓冲凑满当前块所需的字节，整个文件不进内存；
下载失败或取消时流会被取消，以释放底层连接。
