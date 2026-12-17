# createWebRTCTransport()

```ts
function createWebRTCTransport(channel, options?): P2PByteTransport;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L114)

浏览器 WebRTC DataChannel 适配器；DataChannel 自带 DTLS 加密。

## Parameters

| Parameter  | Type                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------- |
| `channel`  | [`P2PDataChannelLike`](/api/rx-plugin-p2p/interfaces/P2PDataChannelLike.md)               |
| `options?` | [`P2PWebRTCTransportOptions`](/api/rx-plugin-p2p/interfaces/P2PWebRTCTransportOptions.md) |

## Returns

[`P2PByteTransport`](/api/rx-plugin-p2p/interfaces/P2PByteTransport.md)

## Remarks

帧按消息上限分片：每条消息首字节 0 表示后面还有分片、1 表示末片，大块不受 SCTP 消息上限约束。
发送串行进行；通道还在建立时等 `open`，发送缓冲超过 1 MiB 时等 `bufferedamountlow`。
任何失败（错误事件、关闭、非二进制消息、非法分片）都会关闭通道并摘掉监听，首个失败原因保留到底。

## Throws

RangeError `maxMessageSize` 小于 1024 字节或不是整数
