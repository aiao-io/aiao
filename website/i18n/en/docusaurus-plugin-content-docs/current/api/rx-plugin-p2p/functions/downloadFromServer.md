# downloadFromServer()

```ts
function downloadFromServer(options): Promise<P2PTransferResult>;
```

Defined in: [rx-plugin-p2p/src/fallback.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/fallback.ts#L157)

按清单逐块校验服务器响应流并落盘：坏块不落盘，响应长度不符即报错，整个文件不进内存。

## Parameters

| Parameter             | Type                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options`             | \{ `fallback`: [`P2PServerFallback`](/api/rx-plugin-p2p/interfaces/P2PServerFallback.md); `manifest`: [`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md); `onProgress?`: (`progress`) => `void`; `readChunk?`: (`index`) => `Promise`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;; `signal?`: `AbortSignal`; `token?`: `string`; `writeChunk`: (`index`, `bytes`) => `Promise`&lt;`void`&gt;; \} |
| `options.fallback`    | [`P2PServerFallback`](/api/rx-plugin-p2p/interfaces/P2PServerFallback.md)                                                                                                                                                                                                                                                                                                                                            |
| `options.manifest`    | [`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md)                                                                                                                                                                                                                                                                                                                                                |
| `options.onProgress?` | (`progress`) => `void`                                                                                                                                                                                                                                                                                                                                                                                               |
| `options.readChunk?`  | (`index`) => `Promise`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;                                                                                                                                                                                                                                                                                                                                                  |
| `options.signal?`     | `AbortSignal`                                                                                                                                                                                                                                                                                                                                                                                                        |
| `options.token?`      | `string`                                                                                                                                                                                                                                                                                                                                                                                                             |
| `options.writeChunk`  | (`index`, `bytes`) => `Promise`&lt;`void`&gt;                                                                                                                                                                                                                                                                                                                                                                        |

## Returns

`Promise`&lt;[`P2PTransferResult`](/api/rx-plugin-p2p/interfaces/P2PTransferResult.md)&gt;

## Remarks

校验通过的块随读随写，后面的块出错时已写的块留给续传。提供 `readChunk` 时，已校验落盘的块
（例如 P2P 中途失败前写好的块）不再重写，新写入的块逐块读回复核。落盘结果与清单不符、
逐块都对而整文件哈希不符（清单自相矛盾）抛不可重试的 [P2PTransferError](/api/rx-plugin-p2p/classes/P2PTransferError.md)。
失败或取消时取消响应流；取消原因原样抛给调用方。
