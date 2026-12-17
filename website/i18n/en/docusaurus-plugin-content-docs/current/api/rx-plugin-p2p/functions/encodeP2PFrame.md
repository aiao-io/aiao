# encodeP2PFrame()

```ts
function encodeP2PFrame(frame): Uint8Array;
```

Defined in: [rx-plugin-p2p/src/session/frame.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/frame.ts#L124)

编码一帧：4 字节无符号大端元数据长度 + JSON 元数据 + 负载；错误文本截断到协议上限。

## Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `frame`   | [`P2PFrame`](/api/rx-plugin-p2p/type-aliases/P2PFrame.md) |

## Returns

`Uint8Array`

## Throws

RangeError 负载超过 1 MiB，或元数据超过 8 KiB
