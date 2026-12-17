# decodeP2PFrame()

```ts
function decodeP2PFrame(bytes): P2PFrame | null;
```

Defined in: [rx-plugin-p2p/src/session/frame.ts:203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/frame.ts#L203)

解码并严格校验一帧。

## Parameters

| Parameter | Type         |
| --------- | ------------ |
| `bytes`   | `Uint8Array` |

## Returns

[`P2PFrame`](/api/rx-plugin-p2p/type-aliases/P2PFrame.md) \| `null`

解码后的帧；元数据里的帧类型未知时返回 `null`——那是较新版本对端的帧，调用方应忽略它而不是断开

## Throws

RangeError 帧头或元数据截断、超限，负载长度与元数据不符，或已知类型的字段不合法
