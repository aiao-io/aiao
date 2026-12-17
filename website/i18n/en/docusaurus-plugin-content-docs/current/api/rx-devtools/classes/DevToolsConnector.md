# DevToolsConnector

Defined in: [rx-devtools/src/connector.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector.ts#L136)

AiaoRX DevTools 连接器。

当前协议只支持一个 AiaoRx 实例；同实例重复初始化是幂等操作。

## Constructors

### Constructor

```ts
new DevToolsConnector(options?): DevToolsConnector;
```

Defined in: [rx-devtools/src/connector.ts:206](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector.ts#L206)

#### Parameters

| Parameter  | Type                                                                | Description                                                                                                     |
| ---------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `options?` | [`DevToolsOptions`](/api/rx-devtools/interfaces/DevToolsOptions.md) | 连接器配置，缺省项见 [DevToolsOptions](/api/rx-devtools/interfaces/DevToolsOptions.md) 各成员的 `@defaultValue` |

#### Returns

`DevToolsConnector`

#### Throws

RangeError 当 `options.maxBufferSize` 不是正安全整数时（由 `EventBuffer` 抛出）

## Accessors

### capabilities \{#capabilities\}

#### Get Signature

```ts
get capabilities(): DevToolsCapability;
```

Defined in: [rx-devtools/src/connector.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector.ts#L198)

本页授予 DevTools 的命令能力档。

##### Remarks

语义见 [DevToolsCapability](/api/rx-devtools/type-aliases/DevToolsCapability.md)；握手时随 payload 一并告知 DevTools。

##### Returns

[`DevToolsCapability`](/api/rx-devtools/type-aliases/DevToolsCapability.md)

---

### connected \{#connected\}

#### Get Signature

```ts
get connected(): boolean;
```

Defined in: [rx-devtools/src/connector.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector.ts#L177)

DevTools 是否已确认握手。

##### Remarks

`false` 时事件进 buffer 而不是发到消息总线；收到 `HANDSHAKE_ACK` 后
buffer 会一次性冲出。[disconnect](#disconnect) 与 `DISCONNECT` 命令都会把它置回 `false`。

##### Returns

`boolean`

---

### enabled \{#enabled\}

#### Get Signature

```ts
get enabled(): boolean;
```

Defined in: [rx-devtools/src/connector.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector.ts#L188)

连接器是否启用。

##### Remarks

构造时由 [DevToolsOptions.enabled](/api/rx-devtools/interfaces/DevToolsOptions.md#enabled) 决定；opaque origin 下未显式开启
[DevToolsOptions.allowOpaqueOrigin](/api/rx-devtools/interfaces/DevToolsOptions.md#allowopaqueorigin) 时，[init](#init) 会把它降为 `false`。

##### Returns

`boolean`

## Methods

### disconnect() \{#disconnect\}

```ts
disconnect(): void;
```

Defined in: [rx-devtools/src/connector.ts:275](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector.ts#L275)

断开 connector 通信并清理本地监听。

#### Returns

`void`

#### Remarks

**不会**调用 `AiaoRx.disconnectAll()` —— 那是 `DISCONNECT_RX` 命令的职责。
本方法只撤销 [init](#init) 的副作用：发一条 `DISCONNECT`、摘掉 message 监听与
全部事件监听、取消在途查询订阅、删掉全局 helper、清空 buffer 并把 sequence 归零。
调用后可以再次 [init](#init)（sequence 从 0 重新开始，属于新会话）。

`DISCONNECT` 在关端口**之前**发，且刻意走当前信道（还握着手就走私有端口）——
先关端口的话这条告别消息会被丢进已关闭的信道，对端只能等超时。

---

### init() \{#init\}

```ts
init(
   rx,
   getEntityMetadata?,
   options?
): void;
```

Defined in: [rx-devtools/src/connector.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector.ts#L233)

初始化连接器并注册唯一的 AiaoRx 实例。

#### Parameters

| Parameter            | Type                                                                                                              | Description                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rx`                 | [`DevToolsAiaoRx`](/api/rx-devtools/type-aliases/DevToolsAiaoRx.md)                                               | 要观测的 AiaoRx 实例；`@aiao/rx` 的 `AiaoRx` 可直接传入，无需断言                                                                                                                                      |
| `getEntityMetadata?` | [`GetEntityMetadataFn`](/api/rx-devtools/type-aliases/GetEntityMetadataFn.md)                                     | 实体元数据读取函数（通常是 `@aiao/rx` 的 `getEntityMetadata`）。省略时连接器不知道任何实体，`INSPECT_DB` 回 `null`、 `QUERY_ENTITY` 回"实体不存在"，且**加密字段不会被遮罩**（无从得知哪些字段是密文） |
| `options?`           | `Pick`&lt;[`DevToolsOptions`](/api/rx-devtools/interfaces/DevToolsOptions.md), `"i18n"` \| `"mutationPolicy"`&gt; | 可在运行时构造后补充国际化端口与写策略；改变时重建调试会话。                                                                                                                                           |

#### Returns

`void`

#### Throws

Error 当已注册了另一个 AiaoRx 实例时；同实例重复调用是幂等的

#### Throws

由 `getEntityMetadata` 透传 —— 上游 `getEntityMetadata` 对未装饰的类 fail-fast

#### Remarks

`enabled === false`、非浏览器环境（`window === undefined`）时直接返回，
不注册任何监听。opaque origin 且未开启 [DevToolsOptions.allowOpaqueOrigin](/api/rx-devtools/interfaces/DevToolsOptions.md#allowopaqueorigin)
时打一次 warning 并把连接器降为停用 —— 详见 [DevToolsOptions.allowOpaqueOrigin](/api/rx-devtools/interfaces/DevToolsOptions.md#allowopaqueorigin)。

副作用：注册 `window` 的 message 监听、订阅 [RX\_EVENT\_TYPES](/api/rx-devtools/variables/RX_EVENT_TYPES.md) 全部事件、
在 `window.__AIAO_RX_DEVTOOLS__` 上挂断开 helper、并立刻发出一次握手。
全部由 [disconnect](#disconnect) 撤销。
