# rx-devtools

AiaoRX 与浏览器 DevTools Extension 之间的开发期连接器。它通过当前页面的 `window.postMessage` 发送事件、数据库摘要、实体查询结果和分支操作结果。

## 只在开发环境启用

这个包暴露了数据库检查、查询、分支变更和断开能力，禁止在生产构建中初始化。

```ts
if (import.meta.env.DEV && typeof window !== 'undefined') {
  const { getDevToolsConnector } = await import('@aiao/rx-devtools');
  getDevToolsConnector().init(rx, getEntityMetadata);
}
```

调用方负责确保生产 bundle 不执行 `init()`。`enabled: false` 可用于测试或显式关闭，但不能替代构建期的开发环境门禁。

## 生命周期

- `getDevToolsConnector()` 返回页面级 connector 单例。
- `init(rx, getEntityMetadata)` 注册 AiaoRX 实例、读取实体 metadata、监听 AiaoRX 事件并发送 `HANDSHAKE`。
- DevTools 返回 `HANDSHAKE_ACK` 后，connector 发送实时事件，并刷新握手前的内存事件缓冲区。
- 对同一个 AiaoRX 对象重复 `init()` 是幂等操作，不会重复握手、读取 metadata 或注册监听。
- `init()` 第三个参数可显式补充 `i18n` 与 `mutationPolicy`；同实例只有选项改变时才清理旧会话并重新握手。
- 当前协议明确只支持一个 AiaoRX 实例。第二个不同实例会在读取其 metadata、修改映射或注册监听前抛错。
- `disconnect()` 只断开 connector 通信、清理监听和缓冲区，不调用 `rx.disconnectAll()`。
- `DISCONNECT_RX` 或 `window.__AIAO_RX_DEVTOOLS__.disconnectAiaoRx()` 会请求关闭 AiaoRX：
  - `graceful`：`disconnectAll()` 成功，随后清理实例和监听；
  - `forced`：graceful 失败，但本地 Worker 终止或 SharedWorker port 关闭成功，随后清理；
  - `failed`：关闭、超时或强制释放失败，保留实例、监听和全局 helper，允许重试；
  - `not-connected`：当前没有已注册实例。

## SSR

`init()` 和 `disconnect()` 在没有 `window` 的环境中是 no-op。仍建议把动态导入和初始化放在浏览器开发环境分支内，避免服务端无意义加载。

## 国际化检视

应用把已有的 `I18n` 实例作为结构端口传入，连接器不创建国际化单例，也不依赖 `@aiao/rx-i18n`：

```ts
getDevToolsConnector().init(rx, getEntityMetadata, {
  i18n,
  mutationPolicy: 'allow'
});
```

面板的 I18n 页显示当前语言、目录每一层的文案与来源、最高优先级版本、缺失 key 及首次观察时间。`database.inspect` 的可选 `i18n` 字段携带快照；既有 `database.events` 经 `I18N_CHANGED` 推送后续变化。未注入端口时原响应不增加字段，现有 wire 的领域、操作名和握手结构保持兼容。

清空按钮只在 `canClearMissing: true` 时出现，该值同时要求 `full` 档、`mutationPolicy: 'allow'`、可用 settings provider 与显式清空端口。请求沿既有 `settings.clear` 发送精确参数 `{ scope: 'i18n-missing' }`，只删除国际化诊断。未知 scope 拒绝；未带 scope 的旧请求继续委托原 provider，原本不支持全量清空的 provider 仍返回原拒绝结果。旧 connector 缺少 `i18n` 字段时，新面板不会发出诊断清空请求。

## 通信与威胁模型

connector 只接受：

- `event.source === window`；
- `event.origin` 为空或等于当前页面 origin；
- 完整且无额外字段的 message envelope；
- 已知消息类型、合法方向和对应命令 payload。

这些检查用于拒绝 malformed 消息，**不是身份认证**。任何能在同一页面执行 JavaScript 的脚本，都可能构造一条完全合法的 `window.postMessage` 命令。把 token 放进同一个可观察、可重放的 `postMessage` 通道只会制造安全幻觉，因此本包不实现这种 token。

真正可信的 capability 需要 Extension 在隔离边界中建立不可由页面脚本伪造的通道；这涉及包外 Extension 协议，当前未实现。在此之前，只能把本包视为开发工具，并把页面上的第三方脚本视为同等可信。

### 危险命令

- `DISCONNECT_RX`：关闭当前 AiaoRX 实例；
- `QUERY_ENTITY`：读取指定实体，`limit` 仅允许缺省或 `1..1000` 的安全整数；
- `SWITCH_BRANCH`：切换分支；
- `CREATE_BRANCH`：创建分支；
- `DELETE_BRANCH`：删除分支。

malformed envelope 或 payload 会被静默拒绝，不会进入命令 handler，也不会把非法 `limit` 回退成默认值。

## 加密字段策略

`getEntityMetadata` 返回的 `encryptedPropertyMap` 是唯一加密字段来源。connector 在初始化时建立字段映射，并执行以下规则：

- `QUERY_ENTITY` 的结果中，metadata 声明的顶层字段始终替换为 `[encrypted]`；
- 事件 `entities[].patch`、`entities[].inversePatch`、`entities[].data` 使用同一遮罩规则；
- 非敏感字段保持不变；
- 只解释顶层字段名，不解析 `profile.ssn` 一类嵌套路径；嵌套对象中的同名字段不会被递归替换；
- 不提供明文 opt-in，DevTools 永远不会通过本协议请求返回 metadata 声明字段的明文；
- serializer 仍会遮罩符合已知加密 envelope 格式的字符串。

如果 metadata 漏报字段，connector 无法猜测其敏感性。实体 metadata 的正确性属于上游安全契约。

## bigint / binary wire 表示

`QUERY_ENTITY`、`EVENT`、history/change、conflict 和分支响应共用只读 serializer。该表示只服务 DevTools 通信与展示，不用于实体写回或 change 持久化：

```ts
type DevToolsBigIntValue = { $rx: 1; type: 'bigint'; value: string };
type DevToolsBinaryValue = {
  $rx: 1;
  type: 'binary';
  encoding: 'base64url';
  value: string;
  byteLength: number;
};
```

- bigint 使用精确十进制字符串；
- binary 复制当前 `Uint8Array` 视图后编码为无 padding 的 base64url；
- serializer 不修改实体、patch 或输入字节；
- metadata 声明的加密字段先替换为 `[encrypted]`，再进入 serializer，因此不会暴露明文或 binary 长度；
- 面板只识别 `$rx: 1` 的合法已知 envelope，其他版本显示 `unsupported`，不会猜测解码。

## Fileoverview

AiaoRX DevTools 集成包 —— 页面侧连接器与 `window.postMessage` 线协议。

## Remarks

入口导出的是**协议的完整表面**：连接器 + 消息类型 + 类型守卫 + 消息工厂。
DevTools 扩展与本包共用这一套定义，任何一侧自己重写协议形状都会在版本漂移时
静默失配（一侧多一个字段，另一侧的 guard 把整条消息判非法却不报错）。
因此新增消息类型时，`types.ts` 与本文件必须一并更新。

## Classes

| Class                                                              | Description                                             |
| ------------------------------------------------------------------ | ------------------------------------------------------- |
| [DevToolsConnector](/api/rx-devtools/classes/DevToolsConnector.md) | AiaoRX DevTools 连接器。                                |
| [EventBuffer](/api/rx-devtools/classes/EventBuffer.md)             | 事件缓冲区 在 DevTools 断开连接时缓存事件，重连后 flush |
| [SequenceGenerator](/api/rx-devtools/classes/SequenceGenerator.md) | 序列号生成器类 生成单调递增的序列号，用于事件排序       |

## Interfaces

| Interface                                                                                                 | Description                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [BranchesMessage](/api/rx-devtools/interfaces/BranchesMessage.md)                                         | 分支列表响应。                                                                                                                                       |
| [ClearMessage](/api/rx-devtools/interfaces/ClearMessage.md)                                               | 清除 DevTools 事件消息。                                                                                                                             |
| [ConnectorDatabasePorts](/api/rx-devtools/interfaces/ConnectorDatabasePorts.md)                           | `database` 领域的接入口；**三项缺一不可**。                                                                                                          |
| [ConnectorProviderPorts](/api/rx-devtools/interfaces/ConnectorProviderPorts.md)                           | 装配页内 provider 接缝的输入。                                                                                                                       |
| [ConnectorProviderRegistry](/api/rx-devtools/interfaces/ConnectorProviderRegistry.md)                     | 页内装配出来的 registry。                                                                                                                            |
| [CreateBranchMessage](/api/rx-devtools/interfaces/CreateBranchMessage.md)                                 | 创建分支命令。                                                                                                                                       |
| [DbInfoEntity](/api/rx-devtools/interfaces/DbInfoEntity.md)                                               | `DB_INFO` 中单个实体的摘要。                                                                                                                         |
| [DbInfoMessage](/api/rx-devtools/interfaces/DbInfoMessage.md)                                             | 数据库信息响应。                                                                                                                                     |
| [DbInfoPayload](/api/rx-devtools/interfaces/DbInfoPayload.md)                                             | 数据库信息响应载荷。                                                                                                                                 |
| [DbModelInfoEntity](/api/rx-devtools/interfaces/DbModelInfoEntity.md)                                     | `DB_MODEL_INFO` 中单个实体的模型。                                                                                                                   |
| [DbModelInfoMessage](/api/rx-devtools/interfaces/DbModelInfoMessage.md)                                   | 数据库模型信息响应；旧面板会忽略未知消息类型。                                                                                                       |
| [DbModelInfoPayload](/api/rx-devtools/interfaces/DbModelInfoPayload.md)                                   | 数据库模型信息响应载荷。                                                                                                                             |
| [DeleteBranchMessage](/api/rx-devtools/interfaces/DeleteBranchMessage.md)                                 | 删除分支命令。                                                                                                                                       |
| [DevToolsAiaoRxDatabaseProvider](/api/rx-devtools/interfaces/DevToolsAiaoRxDatabaseProvider.md)           | `database` provider；额外暴露订阅回收入口。                                                                                                          |
| [DevToolsAiaoRxDatabaseProviderPorts](/api/rx-devtools/interfaces/DevToolsAiaoRxDatabaseProviderPorts.md) | `database` provider 的构造端口。                                                                                                                     |
| [DevToolsAuthorizationInput](/api/rx-devtools/interfaces/DevToolsAuthorizationInput.md)                   | 一次操作授权的输入；三项配置全部来自本地，`domain` / `operation` 来自 wire。                                                                         |
| [DevToolsBigIntValue](/api/rx-devtools/interfaces/DevToolsBigIntValue.md)                                 | 仅供 DevTools wire protocol 使用的精确 bigint 表示。                                                                                                 |
| [DevToolsBinaryValue](/api/rx-devtools/interfaces/DevToolsBinaryValue.md)                                 | 仅供 DevTools wire protocol 使用的二进制表示。                                                                                                       |
| [DevToolsChunkSink](/api/rx-devtools/interfaces/DevToolsChunkSink.md)                                     | 分块传输的字节下沉口。                                                                                                                               |
| [DevToolsChunkSource](/api/rx-devtools/interfaces/DevToolsChunkSource.md)                                 | 分块传输的字节来源；[DevToolsChunkSink](/api/rx-devtools/interfaces/DevToolsChunkSink.md) 的反向。                                                   |
| [DevToolsClock](/api/rx-devtools/interfaces/DevToolsClock.md)                                             | 协议时钟端口。                                                                                                                                       |
| [DevToolsConnectorEndpoint](/api/rx-devtools/interfaces/DevToolsConnectorEndpoint.md)                     | connector 侧 v2 端点。                                                                                                                               |
| [DevToolsConnectorEndpointPorts](/api/rx-devtools/interfaces/DevToolsConnectorEndpointPorts.md)           | 端点的构造端口。                                                                                                                                     |
| [DevToolsConnectorNegotiation](/api/rx-devtools/interfaces/DevToolsConnectorNegotiation.md)               | connector 协商机。                                                                                                                                   |
| [DevToolsConnectorNegotiationPorts](/api/rx-devtools/interfaces/DevToolsConnectorNegotiationPorts.md)     | connector 协商机的构造端口。                                                                                                                         |
| [DevToolsConnectorTransport](/api/rx-devtools/interfaces/DevToolsConnectorTransport.md)                   | connector 传输层的最小抽象。                                                                                                                         |
| [DevToolsEntityField](/api/rx-devtools/interfaces/DevToolsEntityField.md)                                 | 传给 DevTools 的单个模型字段；不含默认值、校验器、函数或约束。                                                                                       |
| [DevToolsEntityFieldOption](/api/rx-devtools/interfaces/DevToolsEntityFieldOption.md)                     | 枚举值的安全展示选项。                                                                                                                               |
| [DevToolsEntityMetadata](/api/rx-devtools/interfaces/DevToolsEntityMetadata.md)                           | DevTools 实际读取的实体元数据子集。                                                                                                                  |
| [DevToolsEntityModel](/api/rx-devtools/interfaces/DevToolsEntityModel.md)                                 | 传给 DevTools 的实体模型安全投影。                                                                                                                   |
| [DevToolsErrorFramePayload](/api/rx-devtools/interfaces/DevToolsErrorFramePayload.md)                     | `ERROR` 载荷；`requestId` 为 `null` 表示 session 级错误，无对应请求。                                                                                |
| [DevToolsErrorOptions](/api/rx-devtools/interfaces/DevToolsErrorOptions.md)                               | 创建错误 envelope 时的可选项。                                                                                                                       |
| [DevToolsErrorPayload](/api/rx-devtools/interfaces/DevToolsErrorPayload.md)                               | 对外错误 envelope。                                                                                                                                  |
| [DevToolsEventPayload](/api/rx-devtools/interfaces/DevToolsEventPayload.md)                               | `EVENT` 载荷。                                                                                                                                       |
| [DevToolsFilesProviderWithSource](/api/rx-devtools/interfaces/DevToolsFilesProviderWithSource.md)         | 同时具备出站字节源与入站落盘口的 `files` provider。                                                                                                  |
| [DevToolsHandshakeCapabilities](/api/rx-devtools/interfaces/DevToolsHandshakeCapabilities.md)             | connector 在 HANDSHAKE 中告知的能力面。                                                                                                              |
| [DevToolsI18nMessage](/api/rx-devtools/interfaces/DevToolsI18nMessage.md)                                 | 一条可检视的目录消息。                                                                                                                               |
| [DevToolsI18nMissingMessage](/api/rx-devtools/interfaces/DevToolsI18nMissingMessage.md)                   | 缺失文案诊断的 wire 形状。                                                                                                                           |
| [DevToolsI18nPort](/api/rx-devtools/interfaces/DevToolsI18nPort.md)                                       | 应用显式注入的结构端口，DevTools 无需依赖任何国际化实现包。                                                                                          |
| [DevToolsI18nSnapshot](/api/rx-devtools/interfaces/DevToolsI18nSnapshot.md)                               | database.inspect 的可选国际化快照。                                                                                                                  |
| [DevToolsInvalidDateValue](/api/rx-devtools/interfaces/DevToolsInvalidDateValue.md)                       | 仅供 DevTools wire protocol 使用的非法 Date 表示。                                                                                                   |
| [DevToolsMessage](/api/rx-devtools/interfaces/DevToolsMessage.md)                                         | 基础消息结构。                                                                                                                                       |
| [DevToolsNativeEntry](/api/rx-devtools/interfaces/DevToolsNativeEntry.md)                                 | 一条原生目录项。                                                                                                                                     |
| [DevToolsNativeFilesProvider](/api/rx-devtools/interfaces/DevToolsNativeFilesProvider.md)                 | 原生 `files` provider；在 [DevToolsFilesProviderWithSource](/api/rx-devtools/interfaces/DevToolsFilesProviderWithSource.md) 之上多一个快照回收入口。 |
| [DevToolsNativeFilesProviderPorts](/api/rx-devtools/interfaces/DevToolsNativeFilesProviderPorts.md)       | 原生 `files` provider 的构造端口。                                                                                                                   |
| [DevToolsNativeFilesystem](/api/rx-devtools/interfaces/DevToolsNativeFilesystem.md)                       | provider 需要宿主提供的最小文件能力。                                                                                                                |
| [DevToolsNativeSnapshotPorts](/api/rx-devtools/interfaces/DevToolsNativeSnapshotPorts.md)                 | 原生快照来源的构造端口。                                                                                                                             |
| [DevToolsOpfsFilesProvider](/api/rx-devtools/interfaces/DevToolsOpfsFilesProvider.md)                     | OPFS `files` provider；额外暴露与 transferId 绑定的 sink 工厂。                                                                                      |
| [DevToolsOpfsFilesProviderPorts](/api/rx-devtools/interfaces/DevToolsOpfsFilesProviderPorts.md)           | OPFS provider 的构造端口。                                                                                                                           |
| [DevToolsOptions](/api/rx-devtools/interfaces/DevToolsOptions.md)                                         | AiaoRX DevTools 配置选项。                                                                                                                           |
| [DevToolsPanelDownloadRequest](/api/rx-devtools/interfaces/DevToolsPanelDownloadRequest.md)               | 一次下载调用的入参。                                                                                                                                 |
| [DevToolsPanelEndpoint](/api/rx-devtools/interfaces/DevToolsPanelEndpoint.md)                             | panel 数据面客户端。                                                                                                                                 |
| [DevToolsPanelEndpointPorts](/api/rx-devtools/interfaces/DevToolsPanelEndpointPorts.md)                   | panel 数据面客户端的构造端口。                                                                                                                       |
| [DevToolsPanelNegotiation](/api/rx-devtools/interfaces/DevToolsPanelNegotiation.md)                       | panel 协商机。                                                                                                                                       |
| [DevToolsPanelNegotiationPorts](/api/rx-devtools/interfaces/DevToolsPanelNegotiationPorts.md)             | panel 协商机的构造端口。                                                                                                                             |
| [DevToolsPanelUploadRequest](/api/rx-devtools/interfaces/DevToolsPanelUploadRequest.md)                   | 一次上传调用的入参。                                                                                                                                 |
| [DevToolsPanelUploadSource](/api/rx-devtools/interfaces/DevToolsPanelUploadSource.md)                     | 上传的字节来源。                                                                                                                                     |
| [DevToolsProtocolHelloPayload](/api/rx-devtools/interfaces/DevToolsProtocolHelloPayload.md)               | `PROTOCOL_HELLO` 载荷。                                                                                                                              |
| [DevToolsProvider](/api/rx-devtools/interfaces/DevToolsProvider.md)                                       | 一个领域的 provider 实现。                                                                                                                           |
| [DevToolsProviderDescriptor](/api/rx-devtools/interfaces/DevToolsProviderDescriptor.md)                   | provider descriptor；每个领域最多一份。                                                                                                              |
| [DevToolsProviderLimits](/api/rx-devtools/interfaces/DevToolsProviderLimits.md)                           | provider 声明的资源限制。                                                                                                                            |
| [DevToolsProviderOptions](/api/rx-devtools/interfaces/DevToolsProviderOptions.md)                         | 页内 provider 装配中需要宿主显式注入的那一部分。                                                                                                     |
| [DevToolsProviderRegistry](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md)                       | 端点访问 provider 的全部接缝。                                                                                                                       |
| [DevToolsRequestPayload](/api/rx-devtools/interfaces/DevToolsRequestPayload.md)                           | `REQUEST` 载荷；`params` 的领域形状由 provider 层校验，wire 层只保证键存在。                                                                         |
| [DevToolsResponsePayload](/api/rx-devtools/interfaces/DevToolsResponsePayload.md)                         | `RESPONSE` 载荷。                                                                                                                                    |
| [DevToolsSnapshotCursor](/api/rx-devtools/interfaces/DevToolsSnapshotCursor.md)                           | 分页游标；三个绑定条件（session、snapshot、页边界）里的后两个由它承载。                                                                              |
| [DevToolsSnapshotEntry](/api/rx-devtools/interfaces/DevToolsSnapshotEntry.md)                             | 快照的一条原始条目；`side` 由读取它的端口决定，不由条目自己声明。                                                                                    |
| [DevToolsSnapshotLock](/api/rx-devtools/interfaces/DevToolsSnapshotLock.md)                               | storage 全局独占锁。                                                                                                                                 |
| [DevToolsSnapshotPage](/api/rx-devtools/interfaces/DevToolsSnapshotPage.md)                               | 一页快照记录。                                                                                                                                       |
| [DevToolsSnapshotPorts](/api/rx-devtools/interfaces/DevToolsSnapshotPorts.md)                             | 构造快照仓库所需的外部依赖。                                                                                                                         |
| [DevToolsSnapshotSource](/api/rx-devtools/interfaces/DevToolsSnapshotSource.md)                           | 快照的物化来源，由持有 storage 全局独占锁的一方实现。                                                                                                |
| [DevToolsSnapshotStore](/api/rx-devtools/interfaces/DevToolsSnapshotStore.md)                             | 一个 session 的快照仓库；**同时最多持有一份**活跃快照。                                                                                              |
| [DevToolsTransferChunkPayload](/api/rx-devtools/interfaces/DevToolsTransferChunkPayload.md)               | `TRANSFER_CHUNK` 载荷。                                                                                                                              |
| [DevToolsTransferIdPayload](/api/rx-devtools/interfaces/DevToolsTransferIdPayload.md)                     | `TRANSFER_COMPLETE` / `TRANSFER_CANCEL` 载荷。                                                                                                       |
| [DevToolsTransferStartPayload](/api/rx-devtools/interfaces/DevToolsTransferStartPayload.md)               | `TRANSFER_START` 载荷。                                                                                                                              |
| [DevToolsV2Envelope](/api/rx-devtools/interfaces/DevToolsV2Envelope.md)                                   | 单一消息类型的 v2 envelope。                                                                                                                         |
| [DevToolsV2EnvelopeShape](/api/rx-devtools/interfaces/DevToolsV2EnvelopeShape.md)                         | 外层校验通过、payload 尚未校验的 v2 消息形状。                                                                                                       |
| [DevToolsV2HandshakeAckPayload](/api/rx-devtools/interfaces/DevToolsV2HandshakeAckPayload.md)             | v2 `HANDSHAKE_ACK` 载荷。                                                                                                                            |
| [DevToolsV2HandshakePayload](/api/rx-devtools/interfaces/DevToolsV2HandshakePayload.md)                   | v2 `HANDSHAKE` 载荷。                                                                                                                                |
| [DevToolsV2MessageOptions](/api/rx-devtools/interfaces/DevToolsV2MessageOptions.md)                       | [createDevToolsV2Message](/api/rx-devtools/functions/createDevToolsV2Message.md) 的固定字段。                                                        |
| [DevToolsV2PayloadMap](/api/rx-devtools/interfaces/DevToolsV2PayloadMap.md)                               | 消息类型到载荷类型的映射。                                                                                                                           |
| [DevToolsVersionManager](/api/rx-devtools/interfaces/DevToolsVersionManager.md)                           | DevTools 实际调用的分支写操作子集。                                                                                                                  |
| [DisconnectAiaoRxMessage](/api/rx-devtools/interfaces/DisconnectAiaoRxMessage.md)                         | 请求断开 AiaoRx 实例。                                                                                                                               |
| [DisconnectAiaoRxResultMessage](/api/rx-devtools/interfaces/DisconnectAiaoRxResultMessage.md)             | 断开 AiaoRx 实例的结果。                                                                                                                             |
| [DisconnectAiaoRxResultPayload](/api/rx-devtools/interfaces/DisconnectAiaoRxResultPayload.md)             | 断开 AiaoRx 实例的结果载荷。                                                                                                                         |
| [EntityDataMessage](/api/rx-devtools/interfaces/EntityDataMessage.md)                                     | 实体查询结果。                                                                                                                                       |
| [EntityDataPayload](/api/rx-devtools/interfaces/EntityDataPayload.md)                                     | 实体查询结果载荷。                                                                                                                                   |
| [EventMessage](/api/rx-devtools/interfaces/EventMessage.md)                                               | 事件消息。                                                                                                                                           |
| [GetBranchesMessage](/api/rx-devtools/interfaces/GetBranchesMessage.md)                                   | 获取分支列表命令。                                                                                                                                   |
| [HandshakeAckMessage](/api/rx-devtools/interfaces/HandshakeAckMessage.md)                                 | 握手确认消息。                                                                                                                                       |
| [HandshakeMessage](/api/rx-devtools/interfaces/HandshakeMessage.md)                                       | 握手消息。                                                                                                                                           |
| [HandshakePayload](/api/rx-devtools/interfaces/HandshakePayload.md)                                       | 握手载荷：协议版本 + 本页授予的能力档。                                                                                                              |
| [InspectDbMessage](/api/rx-devtools/interfaces/InspectDbMessage.md)                                       | 数据库检查命令。                                                                                                                                     |
| [PingMessage](/api/rx-devtools/interfaces/PingMessage.md)                                                 | DevTools 状态探测消息。                                                                                                                              |
| [QueryEntityMessage](/api/rx-devtools/interfaces/QueryEntityMessage.md)                                   | 实体查询命令。                                                                                                                                       |
| [QueryEntityPayload](/api/rx-devtools/interfaces/QueryEntityPayload.md)                                   | 实体查询命令参数。                                                                                                                                   |
| [SerializedEvent](/api/rx-devtools/interfaces/SerializedEvent.md)                                         | 序列化后的 AiaoRx 事件。                                                                                                                             |
| [SwitchBranchMessage](/api/rx-devtools/interfaces/SwitchBranchMessage.md)                                 | 切换分支命令。                                                                                                                                       |

## Type Aliases

| Type Alias                                                                                                  | Description                                                                                              |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| [AnyDevToolsMessage](/api/rx-devtools/type-aliases/AnyDevToolsMessage.md)                                   | 所有合法 AiaoRX DevTools 消息。                                                                          |
| [DevToolsAiaoRx](/api/rx-devtools/type-aliases/DevToolsAiaoRx.md)                                           | DevTools 实际使用的 AiaoRx 能力子集。                                                                    |
| [DevToolsAuthorization](/api/rx-devtools/type-aliases/DevToolsAuthorization.md)                             | 授权结论。                                                                                               |
| [DevToolsCancelTimer](/api/rx-devtools/type-aliases/DevToolsCancelTimer.md)                                 | 取消一个已登记的定时任务。                                                                               |
| [DevToolsCapability](/api/rx-devtools/type-aliases/DevToolsCapability.md)                                   | 页面授予 DevTools 的命令能力档位。                                                                       |
| [DevToolsCommandMessage](/api/rx-devtools/type-aliases/DevToolsCommandMessage.md)                           | 所有允许进入页面命令处理器的消息。                                                                       |
| [DevToolsConnectorNegotiationMessage](/api/rx-devtools/type-aliases/DevToolsConnectorNegotiationMessage.md) | connector 协商机会发出的消息：eager legacy 握手，或 v2 帧。                                              |
| [DevToolsConnectorNegotiationState](/api/rx-devtools/type-aliases/DevToolsConnectorNegotiationState.md)     | connector 协商机的状态。                                                                                 |
| [DevToolsControlPlaneErrorCode](/api/rx-devtools/type-aliases/DevToolsControlPlaneErrorCode.md)             | 控制面错误码。                                                                                           |
| [DevToolsEntityErrorCode](/api/rx-devtools/type-aliases/DevToolsEntityErrorCode.md)                         | [DEVTOOLS\_ENTITY\_ERROR\_CODES](/api/rx-devtools/variables/DEVTOOLS_ENTITY_ERROR_CODES.md) 的联合类型。 |
| [DevToolsEntityFieldType](/api/rx-devtools/type-aliases/DevToolsEntityFieldType.md)                         | 模型字段类型；只允许表格展示所需的稳定字符串。                                                           |
| [DevToolsErrorCode](/api/rx-devtools/type-aliases/DevToolsErrorCode.md)                                     | v2 对外可见的全部错误码。                                                                                |
| [DevToolsErrorOrigin](/api/rx-devtools/type-aliases/DevToolsErrorOrigin.md)                                 | 错误的来源平台。                                                                                         |
| [DevToolsMutationPolicy](/api/rx-devtools/type-aliases/DevToolsMutationPolicy.md)                           | owner 是否为写操作单独开口。                                                                             |
| [DevToolsOpfsEntry](/api/rx-devtools/type-aliases/DevToolsOpfsEntry.md)                                     | 一条目录项；`entries` 只在目录上出现。                                                                   |
| [DevToolsPanelDownloadResult](/api/rx-devtools/type-aliases/DevToolsPanelDownloadResult.md)                 | 一次下载的结果。                                                                                         |
| [DevToolsPanelNegotiationMessage](/api/rx-devtools/type-aliases/DevToolsPanelNegotiationMessage.md)         | panel 协商机会发出的消息：v2 帧，或 v1 facade 里的 legacy ACK。                                          |
| [DevToolsPanelNegotiationState](/api/rx-devtools/type-aliases/DevToolsPanelNegotiationState.md)             | panel 协商机的状态。                                                                                     |
| [DevToolsPanelRequestResult](/api/rx-devtools/type-aliases/DevToolsPanelRequestResult.md)                   | 一次请求的结果；**永不 reject**——错误是值，调用方不需要 try/catch。                                      |
| [DevToolsPanelUploadResult](/api/rx-devtools/type-aliases/DevToolsPanelUploadResult.md)                     | 一次上传的结果。                                                                                         |
| [DevToolsProviderDomain](/api/rx-devtools/type-aliases/DevToolsProviderDomain.md)                           | provider 领域。                                                                                          |
| [DevToolsProviderErrorCode](/api/rx-devtools/type-aliases/DevToolsProviderErrorCode.md)                     | provider 数据面错误码。                                                                                  |
| [DevToolsProviderKind](/api/rx-devtools/type-aliases/DevToolsProviderKind.md)                               | 领域到语义 kind 的映射。                                                                                 |
| [DevToolsProviderOperation](/api/rx-devtools/type-aliases/DevToolsProviderOperation.md)                     | 领域到操作名的映射。                                                                                     |
| [DevToolsProviderResult](/api/rx-devtools/type-aliases/DevToolsProviderResult.md)                           | 一次 provider 调用的结果。                                                                               |
| [DevToolsProviderRuntime](/api/rx-devtools/type-aliases/DevToolsProviderRuntime.md)                         | provider 运行时。                                                                                        |
| [DevToolsSnapshotCaptureResult](/api/rx-devtools/type-aliases/DevToolsSnapshotCaptureResult.md)             | 一次快照物化的结果。                                                                                     |
| [DevToolsSnapshotLockResult](/api/rx-devtools/type-aliases/DevToolsSnapshotLockResult.md)                   | 一次锁内任务的结果。                                                                                     |
| [DevToolsSnapshotRecord](/api/rx-devtools/type-aliases/DevToolsSnapshotRecord.md)                           | 快照的规范记录：`[side, logicalPath, id, size, contentVersion]`。                                        |
| [DevToolsSnapshotResult](/api/rx-devtools/type-aliases/DevToolsSnapshotResult.md)                           | 一次快照请求的结果。                                                                                     |
| [DevToolsSnapshotSide](/api/rx-devtools/type-aliases/DevToolsSnapshotSide.md)                               | 一条快照记录来自元数据还是文件本体。                                                                     |
| [DevToolsUnavailableReason](/api/rx-devtools/type-aliases/DevToolsUnavailableReason.md)                     | provider 不可用的原因。                                                                                  |
| [DevToolsV2Direction](/api/rx-devtools/type-aliases/DevToolsV2Direction.md)                                 | v2 帧的传输方向。                                                                                        |
| [DevToolsV2Message](/api/rx-devtools/type-aliases/DevToolsV2Message.md)                                     | 全部 v2 消息的判别联合。                                                                                 |
| [DevToolsV2MessageType](/api/rx-devtools/type-aliases/DevToolsV2MessageType.md)                             | v2 消息类型。                                                                                            |
| [DevToolsWireValue](/api/rx-devtools/type-aliases/DevToolsWireValue.md)                                     | DevTools wire protocol 支持的带版本非 JSON 值。                                                          |
| [DisconnectMessage](/api/rx-devtools/type-aliases/DisconnectMessage.md)                                     | 页面或 DevTools 发起的通信断开消息。                                                                     |
| [DisconnectStatus](/api/rx-devtools/type-aliases/DisconnectStatus.md)                                       | AiaoRx 断开结果状态。                                                                                    |
| [GetEntityMetadataFn](/api/rx-devtools/type-aliases/GetEntityMetadataFn.md)                                 | 实体元数据读取函数。                                                                                     |
| [MessageDirection](/api/rx-devtools/type-aliases/MessageDirection.md)                                       | AiaoRX DevTools 消息方向。                                                                               |
| [MessageOfType](/api/rx-devtools/type-aliases/MessageOfType.md)                                             | 按消息类型取出对应的消息定义。                                                                           |
| [MessageType](/api/rx-devtools/type-aliases/MessageType.md)                                                 | AiaoRX DevTools 消息类型。                                                                               |

## Variables

| Variable                                                                                                                | Description                                                                          |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [CONNECTOR\_MUTATION\_POLICY](/api/rx-devtools/variables/CONNECTOR_MUTATION_POLICY.md)                                  | 页内 connector 的默认写入开关。                                                      |
| [DEVTOOLS\_BROWSER\_OPFS\_MAX\_TRANSFER\_BYTES](/api/rx-devtools/variables/DEVTOOLS_BROWSER_OPFS_MAX_TRANSFER_BYTES.md) | 浏览器 OPFS 固定的 `maxTransferBytes`（50 MiB）。                                    |
| [DEVTOOLS\_BROWSER\_SETTINGS\_DESCRIPTOR](/api/rx-devtools/variables/DEVTOOLS_BROWSER_SETTINGS_DESCRIPTOR.md)           | 浏览器 settings provider 的 descriptor。                                             |
| [DEVTOOLS\_CAPABILITIES](/api/rx-devtools/variables/DEVTOOLS_CAPABILITIES.md)                                           | 全部 capability 档位，按权限从窄到宽。                                               |
| [DEVTOOLS\_CONTROL\_PLANE\_ERROR\_CODES](/api/rx-devtools/variables/DEVTOOLS_CONTROL_PLANE_ERROR_CODES.md)              | 控制面错误码（恰好 12 个）。                                                         |
| [DEVTOOLS\_DEFAULT\_PAGE\_SIZE](/api/rx-devtools/variables/DEVTOOLS_DEFAULT_PAGE_SIZE.md)                               | 分页默认页大小。                                                                     |
| [DEVTOOLS\_ENTITY\_ERROR\_CODES](/api/rx-devtools/variables/DEVTOOLS_ENTITY_ERROR_CODES.md)                             | `ENTITY_DATA` 的结构化错误码。                                                       |
| [DEVTOOLS\_MAX\_CHUNK\_BYTES](/api/rx-devtools/variables/DEVTOOLS_MAX_CHUNK_BYTES.md)                                   | 单个 chunk 解码后的最大字节数（256 KiB）。按**解码后**字节数计算，不是 base64 串长。 |
| [DEVTOOLS\_MAX\_ERROR\_MESSAGE\_LENGTH](/api/rx-devtools/variables/DEVTOOLS_MAX_ERROR_MESSAGE_LENGTH.md)                | 对外错误 message 的最大字符数。                                                      |
| [DEVTOOLS\_MAX\_IDENTIFIER\_LENGTH](/api/rx-devtools/variables/DEVTOOLS_MAX_IDENTIFIER_LENGTH.md)                       | `requestId` / `transferId` 的最大字符数。                                            |
| [DEVTOOLS\_MAX\_INFLIGHT\_REQUESTS](/api/rx-devtools/variables/DEVTOOLS_MAX_INFLIGHT_REQUESTS.md)                       | 单 session 在途 request 上限。                                                       |
| [DEVTOOLS\_MAX\_INFLIGHT\_TRANSFERS](/api/rx-devtools/variables/DEVTOOLS_MAX_INFLIGHT_TRANSFERS.md)                     | 单 session 在途 transfer 上限。                                                      |
| [DEVTOOLS\_MAX\_PAGE\_SIZE](/api/rx-devtools/variables/DEVTOOLS_MAX_PAGE_SIZE.md)                                       | 分页最大页大小。                                                                     |
| [DEVTOOLS\_MAX\_PROTOCOL\_VERSION](/api/rx-devtools/variables/DEVTOOLS_MAX_PROTOCOL_VERSION.md)                         | 协议版本号上界。                                                                     |
| [DEVTOOLS\_MAX\_REQUEST\_TOMBSTONES](/api/rx-devtools/variables/DEVTOOLS_MAX_REQUEST_TOMBSTONES.md)                     | 单 session 终态 request ID 墓碑上限。                                                |
| [DEVTOOLS\_MAX\_SNAPSHOT\_BYTES](/api/rx-devtools/variables/DEVTOOLS_MAX_SNAPSHOT_BYTES.md)                             | 单个 snapshot 的最大规范记录字节数（32 MiB）；不计 transport envelope。              |
| [DEVTOOLS\_MAX\_SNAPSHOT\_EPOCH\_RETRIES](/api/rx-devtools/variables/DEVTOOLS_MAX_SNAPSHOT_EPOCH_RETRIES.md)            | snapshot 因 capture epoch 变化而重试的最大次数。                                     |
| [DEVTOOLS\_MAX\_SNAPSHOT\_RECORDS](/api/rx-devtools/variables/DEVTOOLS_MAX_SNAPSHOT_RECORDS.md)                         | 单个 snapshot 的最大记录条数；超过立即报错，**不截断**。                             |
| [DEVTOOLS\_MAX\_SUPPORTED\_VERSIONS](/api/rx-devtools/variables/DEVTOOLS_MAX_SUPPORTED_VERSIONS.md)                     | `PROTOCOL_HELLO.supportedVersions` 的最大长度。                                      |
| [DEVTOOLS\_MAX\_TRANSFER\_BYTES\_LIMIT](/api/rx-devtools/variables/DEVTOOLS_MAX_TRANSFER_BYTES_LIMIT.md)                | `maxTransferBytes` 的绝对上界（1 GiB）。                                             |
| [DEVTOOLS\_MAX\_TRANSFER\_TOMBSTONES](/api/rx-devtools/variables/DEVTOOLS_MAX_TRANSFER_TOMBSTONES.md)                   | 单 session 终态 transfer ID 墓碑上限。                                               |
| [DEVTOOLS\_MESSAGE\_REQUIRED\_CAPABILITY](/api/rx-devtools/variables/DEVTOOLS_MESSAGE_REQUIRED_CAPABILITY.md)           | 每种消息类型所需的最低档位。                                                         |
| [DEVTOOLS\_MIN\_CHUNK\_BYTES](/api/rx-devtools/variables/DEVTOOLS_MIN_CHUNK_BYTES.md)                                   | 单个 chunk 解码后的最小字节数；空 chunk 一律非法。                                   |
| [DEVTOOLS\_MIN\_PROTOCOL\_VERSION](/api/rx-devtools/variables/DEVTOOLS_MIN_PROTOCOL_VERSION.md)                         | 协议版本号下界。                                                                     |
| [DEVTOOLS\_NEGOTIATION\_WINDOW\_MS](/api/rx-devtools/variables/DEVTOOLS_NEGOTIATION_WINDOW_MS.md)                       | 版本决策窗口，单位毫秒。                                                             |
| [DEVTOOLS\_OPERATION\_REQUIRED\_CAPABILITY](/api/rx-devtools/variables/DEVTOOLS_OPERATION_REQUIRED_CAPABILITY.md)       | 每个操作所需的最低档位。                                                             |
| [DEVTOOLS\_PLATFORM\_ERROR\_KEYS](/api/rx-devtools/variables/DEVTOOLS_PLATFORM_ERROR_KEYS.md)                           | 本模块登记的全部平台错误码，按来源分组。                                             |
| [DEVTOOLS\_PROTOCOL\_VERSION](/api/rx-devtools/variables/DEVTOOLS_PROTOCOL_VERSION.md)                                  | DevTools 页面协议版本，随不兼容的 envelope/载荷变更递增。                            |
| [DEVTOOLS\_PROTOCOL\_VERSION\_V2](/api/rx-devtools/variables/DEVTOOLS_PROTOCOL_VERSION_V2.md)                           | v2 协议版本号。                                                                      |
| [DEVTOOLS\_PROVIDER\_DOMAINS](/api/rx-devtools/variables/DEVTOOLS_PROVIDER_DOMAINS.md)                                  | provider 领域。                                                                      |
| [DEVTOOLS\_PROVIDER\_ERROR\_CODES](/api/rx-devtools/variables/DEVTOOLS_PROVIDER_ERROR_CODES.md)                         | provider 数据面错误码（恰好 18 个）。                                                |
| [DEVTOOLS\_PROVIDER\_ERROR\_RETRYABLE](/api/rx-devtools/variables/DEVTOOLS_PROVIDER_ERROR_RETRYABLE.md)                 | 每个 provider 错误码是否值得对端重试。                                               |
| [DEVTOOLS\_PROVIDER\_KINDS](/api/rx-devtools/variables/DEVTOOLS_PROVIDER_KINDS.md)                                      | 每个领域允许的语义 kind。                                                            |
| [DEVTOOLS\_PROVIDER\_OPERATIONS](/api/rx-devtools/variables/DEVTOOLS_PROVIDER_OPERATIONS.md)                            | 每个领域可声明的操作，**顺序即协议定义顺序**。                                       |
| [DEVTOOLS\_PROVIDER\_RUNTIMES](/api/rx-devtools/variables/DEVTOOLS_PROVIDER_RUNTIMES.md)                                | provider 运行时；**只用于显示**，不得参与行为判定。                                  |
| [DEVTOOLS\_REQUEST\_TIMEOUT\_MS](/api/rx-devtools/variables/DEVTOOLS_REQUEST_TIMEOUT_MS.md)                             | 非流式 request 的端到端时限，单位毫秒；从通过 guard 起算。                           |
| [DEVTOOLS\_SNAPSHOT\_CURSOR\_IDLE\_MS](/api/rx-devtools/variables/DEVTOOLS_SNAPSHOT_CURSOR_IDLE_MS.md)                  | snapshot cursor 的无活动释放时限，单位毫秒。                                         |
| [DEVTOOLS\_SNAPSHOT\_TIMEOUT\_MS](/api/rx-devtools/variables/DEVTOOLS_SNAPSHOT_TIMEOUT_MS.md)                           | snapshot 端到端时限，单位毫秒；覆盖等锁、物化、epoch 重试与资源登记。                |
| [DEVTOOLS\_TRANSFER\_IDLE\_TIMEOUT\_MS](/api/rx-devtools/variables/DEVTOOLS_TRANSFER_IDLE_TIMEOUT_MS.md)                | transfer 的 idle 时限，单位毫秒。                                                    |
| [DEVTOOLS\_TRANSFER\_TOTAL\_TIMEOUT\_MS](/api/rx-devtools/variables/DEVTOOLS_TRANSFER_TOTAL_TIMEOUT_MS.md)              | transfer 的总时长上限，单位毫秒；从 START 通过 guard 起算。                          |
| [DEVTOOLS\_UNAVAILABLE\_REASONS](/api/rx-devtools/variables/DEVTOOLS_UNAVAILABLE_REASONS.md)                            | `kind: 'unavailable'` 时必须携带的共享 reason code。                                 |
| [DEVTOOLS\_V2\_MESSAGE\_DIRECTIONS](/api/rx-devtools/variables/DEVTOOLS_V2_MESSAGE_DIRECTIONS.md)                       | 每种消息允许的方向；`'both'` 表示双向。                                              |
| [DEVTOOLS\_V2\_MESSAGE\_TYPES](/api/rx-devtools/variables/DEVTOOLS_V2_MESSAGE_TYPES.md)                                 | v2 消息类型。                                                                        |
| [DEVTOOLS\_WIRE\_VERSION](/api/rx-devtools/variables/DEVTOOLS_WIRE_VERSION.md)                                          | DevTools wire value 契约版本。                                                       |
| [RX\_DEVTOOLS\_MESSAGE](/api/rx-devtools/variables/RX_DEVTOOLS_MESSAGE.md)                                              | AiaoRX DevTools 消息来源标识符。                                                     |
| [RX\_EVENT\_TYPES](/api/rx-devtools/variables/RX_EVENT_TYPES.md)                                                        | 实际订阅的事件类型（RX\_EVENT\_SUBSCRIPTIONS 中值为 `true` 的键）。                  |

## Functions

| Function                                                                                                         | Description                                                             |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [authorizeMessage](/api/rx-devtools/functions/authorizeMessage.md)                                               | 判断一条消息类型在给定档位下是否可以收发。                              |
| [authorizeOperation](/api/rx-devtools/functions/authorizeOperation.md)                                           | 对一次操作请求做三层授权。                                              |
| [createConnectorNegotiation](/api/rx-devtools/functions/createConnectorNegotiation.md)                           | 创建 connector 侧协商机。                                               |
| [createConnectorProviders](/api/rx-devtools/functions/createConnectorProviders.md)                               | 按本页实际具备的能力装配 provider 接缝。                                |
| [createDevToolsAiaoRxDatabaseProvider](/api/rx-devtools/functions/createDevToolsAiaoRxDatabaseProvider.md)       | 建一个 AiaoRx `database` provider。                                     |
| [createDevToolsBrowserSettingsProvider](/api/rx-devtools/functions/createDevToolsBrowserSettingsProvider.md)     | 建一个浏览器 `settings` provider。                                      |
| [createDevToolsConnectorEndpoint](/api/rx-devtools/functions/createDevToolsConnectorEndpoint.md)                 | 创建 connector 侧 v2 端点。                                             |
| [createDevToolsDesktopSettingsDescriptor](/api/rx-devtools/functions/createDevToolsDesktopSettingsDescriptor.md) | 桌面 settings provider 的 descriptor。                                  |
| [createDevToolsDesktopSettingsProvider](/api/rx-devtools/functions/createDevToolsDesktopSettingsProvider.md)     | 建一个桌面 `settings` provider。                                        |
| [createDevToolsError](/api/rx-devtools/functions/createDevToolsError.md)                                         | 创建对外错误 envelope。                                                 |
| [createDevToolsNativeFilesProvider](/api/rx-devtools/functions/createDevToolsNativeFilesProvider.md)             | 建一个原生文件后端的 `files` provider。                                 |
| [createDevToolsNativeSnapshotSource](/api/rx-devtools/functions/createDevToolsNativeSnapshotSource.md)           | 建一个原生宿主的快照物化来源。                                          |
| [createDevToolsOpfsFilesProvider](/api/rx-devtools/functions/createDevToolsOpfsFilesProvider.md)                 | 建一个浏览器 OPFS 的 `files` provider。                                 |
| [createDevToolsPanelEndpoint](/api/rx-devtools/functions/createDevToolsPanelEndpoint.md)                         | 创建 panel 侧数据面客户端。                                             |
| [createDevToolsReadOnlySettingsProvider](/api/rx-devtools/functions/createDevToolsReadOnlySettingsProvider.md)   | 用给定 descriptor 建一个只读 `settings` provider。                      |
| [createDevToolsSnapshotStore](/api/rx-devtools/functions/createDevToolsSnapshotStore.md)                         | 创建一个 session 级快照仓库。                                           |
| [createDevToolsV2Message](/api/rx-devtools/functions/createDevToolsV2Message.md)                                 | 构造一条 v2 消息。                                                      |
| [createMessage](/api/rx-devtools/functions/createMessage.md)                                                     | 创建 AiaoRX DevTools 消息。                                             |
| [createPanelNegotiation](/api/rx-devtools/functions/createPanelNegotiation.md)                                   | 创建 panel 侧协商机。                                                   |
| [createProviderError](/api/rx-devtools/functions/createProviderError.md)                                         | 按共享的可重试性表构造一个 provider 错误。                              |
| [createSessionId](/api/rx-devtools/functions/createSessionId.md)                                                 | 生成 canonical UUID v4 作为 `sessionId`。                               |
| [createSystemClock](/api/rx-devtools/functions/createSystemClock.md)                                             | 基于宿主 `Date.now` / `setTimeout` 的真实时钟。                         |
| [createWindowConnectorTransport](/api/rx-devtools/functions/createWindowConnectorTransport.md)                   | 浏览器实现：window 总线 + MessageChannel 私有端口。                     |
| [decodeCanonicalBase64](/api/rx-devtools/functions/decodeCanonicalBase64.md)                                     | 解码 RFC 4648 标准 base64，并要求输入是该字节序列的**规范**编码。       |
| [encodeCanonicalBase64](/api/rx-devtools/functions/encodeCanonicalBase64.md)                                     | 把字节序列编码为 RFC 4648 标准 base64（带规范 padding）。               |
| [getDevToolsConnector](/api/rx-devtools/functions/getDevToolsConnector.md)                                       | 获取或创建全局 AiaoRX DevTools 连接器。                                 |
| [isCanonicalUuidV4](/api/rx-devtools/functions/isCanonicalUuidV4.md)                                             | 判断值是否为 canonical（小写、带连字符）UUID v4。                       |
| [isControlPlaneErrorCode](/api/rx-devtools/functions/isControlPlaneErrorCode.md)                                 | 判断值是否为控制面错误码。                                              |
| [isDevToolsCapability](/api/rx-devtools/functions/isDevToolsCapability.md)                                       | 判断值是否为合法的 capability 档位。                                    |
| [isDevToolsCommandMessage](/api/rx-devtools/functions/isDevToolsCommandMessage.md)                               | 判断合法消息是否为允许进入页面处理器的命令。                            |
| [isDevToolsErrorPayload](/api/rx-devtools/functions/isDevToolsErrorPayload.md)                                   | 判断值是否为合法的对外错误 envelope。                                   |
| [isDevToolsI18nSnapshot](/api/rx-devtools/functions/isDevToolsI18nSnapshot.md)                                   | 校验来自调试信道的国际化快照。                                          |
| [isDevToolsIdentifier](/api/rx-devtools/functions/isDevToolsIdentifier.md)                                       | 判断值是否为合法的 `requestId` / `transferId`。                         |
| [isDevToolsMessage](/api/rx-devtools/functions/isDevToolsMessage.md)                                             | 严格校验消息 envelope、方向、已知类型和命令 payload。                   |
| [isDevToolsProviderDescriptor](/api/rx-devtools/functions/isDevToolsProviderDescriptor.md)                       | 判断值是否为合法的 provider descriptor。                                |
| [isDevToolsProviderDescriptorSet](/api/rx-devtools/functions/isDevToolsProviderDescriptorSet.md)                 | 判断值是否为合法的 descriptor 集合：每个领域最多一份。                  |
| [isDevToolsProviderDomain](/api/rx-devtools/functions/isDevToolsProviderDomain.md)                               | 判断值是否为已知的 provider 领域。                                      |
| [isDevToolsV2Envelope](/api/rx-devtools/functions/isDevToolsV2Envelope.md)                                       | 宽外层 guard：判断值是否为一条 v2 消息的外壳，**不校验 payload**。      |
| [isDevToolsV2Message](/api/rx-devtools/functions/isDevToolsV2Message.md)                                         | 严内层 guard：判断值是否为一条完全合法的 v2 消息。                      |
| [isMaxTransferBytes](/api/rx-devtools/functions/isMaxTransferBytes.md)                                           | 判断值是否为合法的 `maxTransferBytes`（0～1 GiB 的非负 safe integer）。 |
| [isMutatingOperation](/api/rx-devtools/functions/isMutatingOperation.md)                                         | 判断一个操作是否会改变持久状态。                                        |
| [isPageSize](/api/rx-devtools/functions/isPageSize.md)                                                           | 判断值是否为合法的 `pageSize`（1～500）。                               |
| [isProviderErrorCode](/api/rx-devtools/functions/isProviderErrorCode.md)                                         | 判断值是否为 provider 错误码。                                          |
| [isRedactedErrorMessage](/api/rx-devtools/functions/isRedactedErrorMessage.md)                                   | 判断值是否为符合脱敏要求的错误说明。                                    |
| [isSupportedVersionList](/api/rx-devtools/functions/isSupportedVersionList.md)                                   | 判断值是否为合法的 `PROTOCOL_HELLO.supportedVersions`。                 |
| [isValidPathSegment](/api/rx-devtools/functions/isValidPathSegment.md)                                           | 判断一个路径段是否合法。                                                |
| [isWithinTransferLimit](/api/rx-devtools/functions/isWithinTransferLimit.md)                                     | 判断声明的总字节数是否在协商上限之内。                                  |
| [joinLogicalPath](/api/rx-devtools/functions/joinLogicalPath.md)                                                 | 把已校验的段拼回逻辑路径。                                              |
| [mapPlatformError](/api/rx-devtools/functions/mapPlatformError.md)                                               | 把一个平台异常映射成 provider 错误载荷。                                |
| [parseLogicalPath](/api/rx-devtools/functions/parseLogicalPath.md)                                               | 把 wire 上的路径切成已校验的段。                                        |
| [resetDevToolsConnector](/api/rx-devtools/functions/resetDevToolsConnector.md)                                   | 重置全局 AiaoRX DevTools 连接器。                                       |
| [resolveBrowserOpfsRoot](/api/rx-devtools/functions/resolveBrowserOpfsRoot.md)                                   | 探测本页是否具备 OPFS。                                                 |
| [resolveNegotiatedTransferLimit](/api/rx-devtools/functions/resolveNegotiatedTransferLimit.md)                   | 协商出实际生效的 transfer 上限。                                        |
| [satisfiesCapability](/api/rx-devtools/functions/satisfiesCapability.md)                                         | 判断实际档位是否达到所需档位。                                          |
| [saveFileThroughPage](/api/rx-devtools/functions/saveFileThroughPage.md)                                         | 用页面自己的下载路径保存一个文件。                                      |
| [serialize](/api/rx-devtools/functions/serialize.md)                                                             | 序列化 AiaoRx 事件                                                      |
| [serializeDevToolsValue](/api/rx-devtools/functions/serializeDevToolsValue.md)                                   | 将运行时值转换为脱离原对象且 JSON 安全的 DevTools wire 值。             |
| [snapshotRecordBytes](/api/rx-devtools/functions/snapshotRecordBytes.md)                                         | 一条规范记录的字节数。                                                  |
| [splitLogicalPath](/api/rx-devtools/functions/splitLogicalPath.md)                                               | 把路径拆成「父目录段 + 末段」。                                         |
| [totalSnapshotBytes](/api/rx-devtools/functions/totalSnapshotBytes.md)                                           | 一批规范记录的字节总量。                                                |
