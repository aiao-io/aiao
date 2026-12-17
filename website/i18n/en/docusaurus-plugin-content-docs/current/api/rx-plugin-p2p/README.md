# @aiao/rx-plugin-p2p

局域网 P2P 的框架无关服务层：一对设备只建一条已认证的会话（WebRTC DataChannel 或 TLS TCP），
多个协议在这条会话上复用。内置 files 协议做大文件共享：持有声明可由 AiaoRX 同步，文件字节经会话直传，
按 SHA-256 分块校验，支持断点续传、多源调度、坏 peer 隔离和服务器回退。

```ts
import {
  createAuthenticatedP2PFileManifest,
  createP2PFilesProtocol,
  createP2PFilesSource,
  createWebRTCTransport,
  downloadP2PFile,
  openP2PSession,
  aiaoRxPluginP2PFiles
} from '@aiao/rx-plugin-p2p';
```

插件只登记 `P2PFileManifestEntity`，不会在 `use()` 或 `connect()` 时自行建立网络连接。
实体在 `init()` 时绑定、建表，所以必须在 `connect()` 之前 `use()`，晚了直接抛错。
应用负责把信令、mDNS 和桌面 socket 接到 `P2PByteTransport`，并把认证宿主验证过的用户与设备
（`P2PPrincipal`）传给 `createAuthenticatedP2PFileManifest`。

## 会话

在应用接好的字节通道上打开会话，files 协议作为会话上的一个协议：

```ts
const session = openP2PSession({
  transport: createWebRTCTransport(dataChannel),
  role: 'initiator',
  connectionId,
  local: { principal, instanceId },
  credential, // 认证宿主签发、绑定到 connectionId
  authenticate: verifyPeerCredential, // 返回对端的 P2PPrincipal，或 null 拒绝
  protocols: [createP2PFilesProtocol({ contents: findLocalFile, authorize: authorizeRead })]
});
await downloadP2PFile({ manifest, sources: [createP2PFilesSource(session, holderId)], writeChunk });
```

- **hello 与认证**：双方先交换 hello，凭据绑定到 `connectionId`，未通过认证即以通用的 `unauthorized` 关闭，
  不泄露本端持有的任何内容。
- **协议协商**：两端都声明、版本相同的协议才可用；对端请求未协商的协议得到 `unsupported`，会话不断；
  未知帧类型被忽略，较新版本的对端不会因此断连。
- **逐请求授权**：files 协议先 `authorize` 再查内容表，本端没有该内容以 `not_holder` 拒绝；
  请求方取消后，供块端不再读盘。
- **调度与限流**：每个协议的入站并发缺省 8，全会话未完成请求超过 32 个即视为对端违反协议；
  控制帧（hello、心跳、取消、不带负载的应答）先于带负载的批量帧发送。
- **生命周期**：心跳超时以 `peer_lost` 结束会话；`P2PSessionRegistry` 按对端身份去重，
  双方同时拨号时两端保留同一条连接。

## 文件传输

- **持有声明不过期**：声明只在获得或删除文件时变更；设备是否在线由信令 presence、mDNS 或连接探测回答，
  不写进同步实体，也不拿本机时钟比较远端时间戳。同步来的行先过 `isP2PManifestRecord` 结构校验再用于选源。
- **按字节区间取块**：请求带请求方清单的 `offset` / `size`，持有方用 `readRange` 读本地文件，
  块大小不同的持有者也能互相供块。
- **有界缓冲**：传输并发、流式接收窗口与 files 协议的入站并发都不超过 8 个块；TCP 等 `drain`，
  WebRTC 等 `bufferedamountlow`，超过 DataChannel 消息上限（不小于 1 KiB）的帧自动分片，
  短于该下限的非末片按对端违反协议处理。
- **服务器回退流式落盘**：`P2PServerFallback.download` 返回响应字节流（如 `fetch()` 的 `body`），
  按清单逐块校验通过才落盘，不整体载入文件；坏块不落盘，响应长度或整文件哈希不符都报错。
- **存储故障不回退**：写盘、读回复核失败或清单自相矛盾抛不可重试的 `P2PTransferError`；
  只有可重试的 P2P 失败才回退服务器，回退时跳过已校验落盘的块。

局域网 P2P 会话（一对设备一条会话、多协议复用）与大文件共享的清单、分块和直传原语。

## Classes

| Class                                                                        | Description                                                               |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [AiaoRxPluginP2PFiles](/api/rx-plugin-p2p/classes/AiaoRxPluginP2PFiles.md)   | P2P 插件壳：在 `use()` 时把清单实体登记进本实例配置。                     |
| [P2PFileManifestEntity](/api/rx-plugin-p2p/classes/P2PFileManifestEntity.md) | 经同步复制的 P2P 持有声明；文件字节仍由 P2P 通道传输。                    |
| [P2PManifestStore](/api/rx-plugin-p2p/classes/P2PManifestStore.md)           | 本地清单仓库；同步适配器可把 upsert/revoke 调用映射到 AiaoRx repository。 |
| [P2PRequestError](/api/rx-plugin-p2p/classes/P2PRequestError.md)             | 对端拒绝了一次请求。                                                      |
| [P2PSessionClosedError](/api/rx-plugin-p2p/classes/P2PSessionClosedError.md) | 会话已结束；`code` 说明原因，跨 realm 也能识别。                          |
| [P2PSessionRegistry](/api/rx-plugin-p2p/classes/P2PSessionRegistry.md)       | 已就绪会话的登记处：一个对端（用户 + 设备 + 实例）只留一条会话。          |
| [P2PTransferError](/api/rx-plugin-p2p/classes/P2PTransferError.md)           | P2P 传输失败。                                                            |

## Interfaces

| Interface                                                                               | Description                                                                               |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [P2PByteTransport](/api/rx-plugin-p2p/interfaces/P2PByteTransport.md)                   | 承载已编码帧的双向字节通道。                                                              |
| [P2PCall](/api/rx-plugin-p2p/interfaces/P2PCall.md)                                     | 一次请求的调用内容。                                                                      |
| [P2PChunkDescriptor](/api/rx-plugin-p2p/interfaces/P2PChunkDescriptor.md)               | 单个文件块的字节区间。                                                                    |
| [P2PChunkRequest](/api/rx-plugin-p2p/interfaces/P2PChunkRequest.md)                     | 一次块请求：按请求方清单的字节区间取数，持有方不必与请求方使用同一块大小。                |
| [P2PChunkSource](/api/rx-plugin-p2p/interfaces/P2PChunkSource.md)                       | 能从一个已认证 peer 请求文件块的最小通道。                                                |
| [P2PDataChannelLike](/api/rx-plugin-p2p/interfaces/P2PDataChannelLike.md)               | 浏览器 `RTCDataChannel` 的最小接口。                                                      |
| [P2PDownloadOptions](/api/rx-plugin-p2p/interfaces/P2PDownloadOptions.md)               | P2P 选路的输入。服务器只在没有可用 peer 或 P2P 可重试地失败时被调用。                     |
| [P2PFileManifest](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md)                     | 文件清单；清单一旦发布，`chunkSize` 与 `chunkHashes` 不得再改写。                         |
| [P2PFilesAuthorizeContext](/api/rx-plugin-p2p/interfaces/P2PFilesAuthorizeContext.md)   | 逐请求授权的上下文。                                                                      |
| [P2PFilesProtocolOptions](/api/rx-plugin-p2p/interfaces/P2PFilesProtocolOptions.md)     | files 协议的供块选项；两项都提供时本端才供块。                                            |
| [P2PHandlerResult](/api/rx-plugin-p2p/interfaces/P2PHandlerResult.md)                   | 协议处理函数的返回值；缺省的结果为 `null`、负载为空。                                     |
| [P2PInboundRequest](/api/rx-plugin-p2p/interfaces/P2PInboundRequest.md)                 | 传给协议处理函数的入站请求。                                                              |
| [P2PJsonObject](/api/rx-plugin-p2p/interfaces/P2PJsonObject.md)                         | 帧元数据里可以携带的 JSON 对象。                                                          |
| [P2PLocalContent](/api/rx-plugin-p2p/interfaces/P2PLocalContent.md)                     | 本端持有的一个文件。                                                                      |
| [P2PManifestRecord](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md)                 | 持有声明：认证宿主验证过的某台设备持有某个内容。                                          |
| [P2PManifestRepository](/api/rx-plugin-p2p/interfaces/P2PManifestRepository.md)         | 供同步层适配的清单仓库接口。                                                              |
| [P2PPeerDiscovery](/api/rx-plugin-p2p/interfaces/P2PPeerDiscovery.md)                   | mDNS/TCP 运行时可调用的发现接缝；浏览器实现改用 signaling。                               |
| [P2PPeerIdentity](/api/rx-plugin-p2p/interfaces/P2PPeerIdentity.md)                     | 会话一端的身份：认证主体加运行实例。                                                      |
| [P2PPeerSession](/api/rx-plugin-p2p/interfaces/P2PPeerSession.md)                       | 一对设备之间的会话。                                                                      |
| [P2PPrincipal](/api/rx-plugin-p2p/interfaces/P2PPrincipal.md)                           | 认证宿主验证过的用户与设备。                                                              |
| [P2PProtocol](/api/rx-plugin-p2p/interfaces/P2PProtocol.md)                             | 本端支持的一个协议。                                                                      |
| [P2PReply](/api/rx-plugin-p2p/interfaces/P2PReply.md)                                   | 一次请求的应答。                                                                          |
| [P2PServerFallback](/api/rx-plugin-p2p/interfaces/P2PServerFallback.md)                 | 服务器回退下载器；实现方负责复用现有 HTTP 适配器的认证配置。                              |
| [P2PSessionOptions](/api/rx-plugin-p2p/interfaces/P2PSessionOptions.md)                 | 打开会话的选项。                                                                          |
| [P2PSignalingChannel](/api/rx-plugin-p2p/interfaces/P2PSignalingChannel.md)             | 服务器信令只转发已认证的 SDP/ICE，不参与字节传输。                                        |
| [P2PTcpSocketLike](/api/rx-plugin-p2p/interfaces/P2PTcpSocketLike.md)                   | 桌面端 TCP/TLS socket 的最小事件接口，Electron（Node `tls.TLSSocket`）与 Tauri 均可适配。 |
| [P2PTransferOptions](/api/rx-plugin-p2p/interfaces/P2PTransferOptions.md)               | 传输落盘与进度回调。                                                                      |
| [P2PTransferProgress](/api/rx-plugin-p2p/interfaces/P2PTransferProgress.md)             | 本地进度事件；不写入同步实体。                                                            |
| [P2PTransferResult](/api/rx-plugin-p2p/interfaces/P2PTransferResult.md)                 | 传输完成后的汇总。                                                                        |
| [P2PWebRTCTransportOptions](/api/rx-plugin-p2p/interfaces/P2PWebRTCTransportOptions.md) | WebRTC 适配器选项。                                                                       |

## Type Aliases

| Type Alias                                                                                    | Description                                                          |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [AiaoRxPluginP2PFilesOptions](/api/rx-plugin-p2p/type-aliases/AiaoRxPluginP2PFilesOptions.md) | P2P 文件插件没有选项：它只登记清单实体，不建立任何网络连接。         |
| [P2PContentLookup](/api/rx-plugin-p2p/type-aliases/P2PContentLookup.md)                       | 按内容哈希查本端持有的文件；没有时返回 undefined。                   |
| [P2PDataChannelEvent](/api/rx-plugin-p2p/type-aliases/P2PDataChannelEvent.md)                 | DataChannel 事件名。                                                 |
| [P2PFrame](/api/rx-plugin-p2p/type-aliases/P2PFrame.md)                                       | 会话帧：JSON 元数据加二进制负载；只有请求与应答带负载。              |
| [P2PJsonValue](/api/rx-plugin-p2p/type-aliases/P2PJsonValue.md)                               | 帧元数据里可以携带的 JSON 值。                                       |
| [P2PSessionCloseCode](/api/rx-plugin-p2p/type-aliases/P2PSessionCloseCode.md)                 | 会话结束的原因。                                                     |
| [P2PSessionRole](/api/rx-plugin-p2p/type-aliases/P2PSessionRole.md)                           | 本端在会话里的角色：发起连接的一方是 `initiator`，双向拨号去重时用。 |
| [P2PSessionState](/api/rx-plugin-p2p/type-aliases/P2PSessionState.md)                         | 会话状态。                                                           |
| [P2PSignalingMessage](/api/rx-plugin-p2p/type-aliases/P2PSignalingMessage.md)                 | 经服务器专用信令路由转发的消息。                                     |

## Variables

| Variable                                                                                    | Description                                                                                     |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [aiaoRxPluginP2PFiles](/api/rx-plugin-p2p/variables/aiaoRxPluginP2PFiles.md)                | 安装 P2P 文件插件；必须在 `connect()` 之前调用 `rx.use()`。                                     |
| [DEFAULT\_P2P\_CHUNK\_SIZE](/api/rx-plugin-p2p/variables/DEFAULT_P2P_CHUNK_SIZE.md)         | 默认 48 KiB：一块加帧元数据放得进一条 64 KiB 的 DataChannel 消息，不必分片。                    |
| [MAX\_P2P\_CHUNK\_SIZE](/api/rx-plugin-p2p/variables/MAX_P2P_CHUNK_SIZE.md)                 | 清单允许的最大块大小，等于会话帧的负载上限；超过 DataChannel 单条消息上限的块由传输层分片发送。 |
| [P2P\_FILE\_MANIFEST\_ENTITY](/api/rx-plugin-p2p/variables/P2P_FILE_MANIFEST_ENTITY.md)     | 同步层使用的文件清单实体名。                                                                    |
| [P2P\_FILES\_PROTOCOL](/api/rx-plugin-p2p/variables/P2P_FILES_PROTOCOL.md)                  | files 协议在 hello 里声明的名字。                                                               |
| [P2P\_FILES\_PROTOCOL\_VERSION](/api/rx-plugin-p2p/variables/P2P_FILES_PROTOCOL_VERSION.md) | files 协议的版本。                                                                              |
| [P2P\_SESSION\_VERSION](/api/rx-plugin-p2p/variables/P2P_SESSION_VERSION.md)                | 会话协议版本：hello 里两端不一致即判不兼容。                                                    |

## Functions

| Function                                                                                                 | Description                                                                                 |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [createAuthenticatedP2PFileManifest](/api/rx-plugin-p2p/functions/createAuthenticatedP2PFileManifest.md) | 从已经认证的主体创建带持有声明的文件清单。                                                  |
| [createChunkRequestHandler](/api/rx-plugin-p2p/functions/createChunkRequestHandler.md)                   | 建立只服务本清单内容的块请求处理器。                                                        |
| [createLocalManifestDiscovery](/api/rx-plugin-p2p/functions/createLocalManifestDiscovery.md)             | 由本地清单仓库创建离线可用的发现实现。                                                      |
| [createManifestRecord](/api/rx-plugin-p2p/functions/createManifestRecord.md)                             | 由认证身份生成持有声明，调用方不能自报其它 holderId。                                       |
| [createP2PFileManifest](/api/rx-plugin-p2p/functions/createP2PFileManifest.md)                           | 从可随机读取的字节源构建不可变清单。                                                        |
| [createP2PFilesProtocol](/api/rx-plugin-p2p/functions/createP2PFilesProtocol.md)                         | files 协议：对端按请求方清单的字节区间取块，一条会话上可以拉取任意多个文件。                |
| [createP2PFilesSource](/api/rx-plugin-p2p/functions/createP2PFilesSource.md)                             | 把会话适配成 `transferP2PFile` 用的块来源。                                                 |
| [createTcpTransport](/api/rx-plugin-p2p/functions/createTcpTransport.md)                                 | 桌面 TCP/TLS 适配器：4 字节无符号大端长度前缀 + 帧，防止粘包/拆包。                         |
| [createWebRTCTransport](/api/rx-plugin-p2p/functions/createWebRTCTransport.md)                           | 浏览器 WebRTC DataChannel 适配器；DataChannel 自带 DTLS 加密。                              |
| [decodeP2PFrame](/api/rx-plugin-p2p/functions/decodeP2PFrame.md)                                         | 解码并严格校验一帧。                                                                        |
| [deriveHolderId](/api/rx-plugin-p2p/functions/deriveHolderId.md)                                         | 由认证身份派生稳定的持有者 ID；不把凭据本身写入清单。                                       |
| [describeChunk](/api/rx-plugin-p2p/functions/describeChunk.md)                                           | 根据清单返回一个块的描述。                                                                  |
| [describeChunks](/api/rx-plugin-p2p/functions/describeChunks.md)                                         | 枚举清单中的所有块。                                                                        |
| [digestSha256Hex](/api/rx-plugin-p2p/functions/digestSha256Hex.md)                                       | 计算一段字节的 SHA-256，返回 64 位小写 hex。                                                |
| [downloadFromServer](/api/rx-plugin-p2p/functions/downloadFromServer.md)                                 | 按清单逐块校验服务器响应流并落盘：坏块不落盘，响应长度不符即报错，整个文件不进内存。        |
| [downloadP2PFile](/api/rx-plugin-p2p/functions/downloadP2PFile.md)                                       | 先尝试 peer；没有 peer 或 P2P 可重试地失败时显式走服务器回退。                              |
| [encodeP2PFrame](/api/rx-plugin-p2p/functions/encodeP2PFrame.md)                                         | 编码一帧：4 字节无符号大端元数据长度 + JSON 元数据 + 负载；错误文本截断到协议上限。         |
| [findP2PFileHolders](/api/rx-plugin-p2p/functions/findP2PFileHolders.md)                                 | 从同步结果中取出某内容的持有声明。                                                          |
| [isManifestOwnedBy](/api/rx-plugin-p2p/functions/isManifestOwnedBy.md)                                   | 判断清单是否由指定认证主体在指定设备上持有。                                                |
| [isP2PManifestRecord](/api/rx-plugin-p2p/functions/isP2PManifestRecord.md)                               | 判断一条同步行是否符合清单的内容寻址规则。                                                  |
| [manifestId](/api/rx-plugin-p2p/functions/manifestId.md)                                                 | 创建清单主键，保证同一内容和持有者的写入幂等。                                              |
| [openP2PSession](/api/rx-plugin-p2p/functions/openP2PSession.md)                                         | 在已建立的字节通道上打开会话：双方先交换 hello 并认证对端，之后多个协议在同一条通道上复用。 |
| [peerIdentityKey](/api/rx-plugin-p2p/functions/peerIdentityKey.md)                                       | 身份的稳定键，用于按对端登记与去重；用户、设备或实例任一不同，键就不同。                    |
| [toAiaoRxManifestDocument](/api/rx-plugin-p2p/functions/toAiaoRxManifestDocument.md)                     | 将 wire 清单映射成 AiaoRx 实体行。                                                          |
| [toSyncManifestDocument](/api/rx-plugin-p2p/functions/toSyncManifestDocument.md)                         | 把持有声明转成同步文档，明确声明它走同步而不是本地 storage。                                |
| [transferP2PFile](/api/rx-plugin-p2p/functions/transferP2PFile.md)                                       | 从多个 peer 拉取清单块。                                                                    |
| [verifyChunk](/api/rx-plugin-p2p/functions/verifyChunk.md)                                               | 校验一个块的长度与哈希。                                                                    |
| [verifyContentHash](/api/rx-plugin-p2p/functions/verifyContentHash.md)                                   | 校验完整文件的内容哈希。                                                                    |
