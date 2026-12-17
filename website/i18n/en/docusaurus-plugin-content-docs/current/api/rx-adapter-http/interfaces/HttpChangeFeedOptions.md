# HttpChangeFeedOptions

Defined in: [rx-adapter-http/src/http.interface.ts:444](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L444)

变更通知通道（SSE）的配置（US-023 D5）。

## Remarks

**所有字段都收在这个对象里**，不平铺到 [HttpAdapterOptions](/api/rx-adapter-http/interfaces/HttpAdapterOptions.md)：它们离开
`changeFeed` 都没有意义，平铺会让「配了 `onChangeFeedUnavailable` 却没配
`changeFeed`」这种永不触发的死配置在类型上合法。

**认证走不了 `auth` hook。** `EventSource` 发不出自定义 header，这是它的规格而不是
本包的取舍。因此通知端点只能靠 cookie（配 [HttpChangeFeedOptions.withCredentials](#withcredentials)）
或把凭据编进 `url`。适配器的 `auth` hook **不作用于**这条连接。

## Properties

### onNotification? \{#onnotification\}

```ts
onNotification?: HttpChangeFeedNotificationHook;
```

Defined in: [rx-adapter-http/src/http.interface.ts:490](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L490)

收到一条读得懂的通知时的诊断回调（含被抑制的自回声）。

#### Remarks

与 [HttpChangeFeedOptions.onUnavailable](#onunavailable) 对称：一个报「通道没了」，一个报「通道来货了」。
不配它时通道行为完全不变。理由见 [HttpChangeFeedNotificationReport](/api/rx-adapter-http/interfaces/HttpChangeFeedNotificationReport.md)。

---

### onOpen? \{#onopen\}

```ts
onOpen?: HttpChangeFeedOpenHook;
```

Defined in: [rx-adapter-http/src/http.interface.ts:474](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L474)

**`Experimental`**

通道接通时的诊断回调。

#### Remarks

与 [HttpChangeFeedOptions.onUnavailable](#onunavailable) 对称：一个报「通道通了」，一个报「通道没了」，
两个合起来才答得了「此刻通没通」——`AiaoRxAdapterHttp.changeFeedEnabled` 答的只是「要不要跑」。

触发语义：

- **`EventSource` 每派发一次 `open` 就报一次**：首次连接、本包退避接管后的重连、浏览器原生
  重连一视同仁，与「连接成功 = 全量失效」（D7）是同一个时刻。`connect()` /
  `startChangeFeed()` 本身不报——它们只是发起连接。
- **报在这次连接的全量失效之后**：回调被调用时，每个已订阅实体的失效都已交给 core。
- **它说的是「此刻连上了」，不是「这条连接稳定」**：后端接受连接后立刻关闭时，本回调与
  `onUnavailable` 会交替出现；退避计数照旧要等连接活过一个退避周期才归零，不因接通而清零。
- `stopChangeFeed()` / `disconnect()` 之后迟到的 `open` 不报。

不配它时通道的行为完全不变。抛出的错误被丢弃，理由见 [HttpChangeFeedOpenHook](/api/rx-adapter-http/type-aliases/HttpChangeFeedOpenHook.md)。

随 [HttpAdapterOptions.changeFeed](/api/rx-adapter-http/interfaces/HttpAdapterOptions.md#changefeed) 一起不在 1.0 兼容承诺内。

---

### onUnavailable? \{#onunavailable\}

```ts
onUnavailable?: HttpChangeFeedUnavailableHook;
```

Defined in: [rx-adapter-http/src/http.interface.ts:482](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L482)

通道不可用时的诊断回调。

#### Remarks

不配它时通道的行为完全不变（照常退避重连），只是没有嘴——而 D5 明确不给轮询降级，
「连不上」的唯一出口就是这个回调。抛出的错误被丢弃，理由见 [HttpChangeFeedUnavailableHook](/api/rx-adapter-http/type-aliases/HttpChangeFeedUnavailableHook.md)。

---

### reconnectBaseDelayMs? \{#reconnectbasedelayms\}

```ts
reconnectBaseDelayMs?: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:450](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L450)

退避重连的起步延迟（毫秒）。默认 `1000`；必须是 finite 正整数

---

### reconnectMaxDelayMs? \{#reconnectmaxdelayms\}

```ts
reconnectMaxDelayMs?: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:452](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L452)

退避重连的延迟上限（毫秒）。默认 `30000`；必须是 finite 正整数且不小于起步延迟

---

### url \{#url\}

```ts
url: string;
```

Defined in: [rx-adapter-http/src/http.interface.ts:446](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L446)

SSE 端点：绝对 URL，或相对于 `baseUrl` 的路径

---

### withCredentials? \{#withcredentials\}

```ts
withCredentials?: boolean;
```

Defined in: [rx-adapter-http/src/http.interface.ts:448](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L448)

跨源连接是否携带 cookie，透传给 `EventSource`。默认 `false`
