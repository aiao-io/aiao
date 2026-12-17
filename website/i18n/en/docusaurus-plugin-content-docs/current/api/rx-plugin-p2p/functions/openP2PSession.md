# openP2PSession()

```ts
function openP2PSession(options): P2PPeerSession;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:749](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L749)

在已建立的字节通道上打开会话：双方先交换 hello 并认证对端，之后多个协议在同一条通道上复用。

## Parameters

| Parameter | Type                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `options` | [`P2PSessionOptions`](/api/rx-plugin-p2p/interfaces/P2PSessionOptions.md) |

## Returns

[`P2PPeerSession`](/api/rx-plugin-p2p/interfaces/P2PPeerSession.md)

## Remarks

一对设备只需一条会话：任意协议的请求都按协议名分派，同一协议的入站请求按 `maxConcurrentRequests`
限并发，全会话未完成请求（含协议未协商、只需应答错误的）超过 32 个即视为对端违反协议。
控制帧（hello、心跳、取消、不带负载的应答）先于带负载的批量帧发送，大文件传输不会把小消息压在后面；
ping / pong 各至多排一帧，对端的 ping 洪泛撑不大发送队列。

对端凭据未通过认证、或没能在握手时限内验完时只回通用的 `unauthorized`，不泄露本端持有的任何内容；
未知的帧类型被忽略，较新版本的对端不会因此断连；畸形帧、超限、乱序 hello 即结束会话。
心跳超时以 `peer_lost` 结束会话，不依赖下一次请求失败才发现对端失联。

## Throws

RangeError 选项越界、协议名重复或不合法、本端实例标识不合法，或凭据让 hello 超出元数据上限
