# HttpChangeFeedUnavailableReport

Defined in: [rx-adapter-http/src/http.interface.ts:325](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L325)

变更通知通道不可用的那一刻的**事实**（US-023 AC#17）。

## Remarks

与 [HttpEtagUnreadableReport](/api/rx-adapter-http/interfaces/HttpEtagUnreadableReport.md) 同一条判例：字段全是观测值，没有结论。
尤其是**连接为什么失败读不出来**——`EventSource` 的 `error` 事件不带状态码、不带响应体，
「端点没实现（404）」「认证过期（401）」「网络断了」在它上面完全重合。替调用方猜一个，
会把人送去修一个本来就对的地方。

## Properties

### attempt \{#attempt\}

```ts
attempt: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:338](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L338)

自上次连接成功以来的失败次数；`unsupported-runtime` 恒为 `0`

---

### data? \{#data\}

```ts
data?: string;
```

Defined in: [rx-adapter-http/src/http.interface.ts:350](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L350)

`malformed-message` 时的原始 `data` 文本；其余情形为 `undefined`

---

### message \{#message\}

```ts
message: string;
```

Defined in: [rx-adapter-http/src/http.interface.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L352)

现成的说明文案

---

### readyState? \{#readystate\}

```ts
readyState?: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:346](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L346)

失败时 `EventSource.readyState` 原样透出，**不作判定**。

#### Remarks

`0`（CONNECTING）表示浏览器自己正在重连，本包不插手；`2`（CLOSED）表示浏览器已放弃，
重连由本包的退避接管。构造器直接抛错时没有实例可读，因此为 `undefined`。

---

### reason \{#reason\}

```ts
reason: 'unsupported-runtime' | 'connection-error' | 'malformed-message';
```

Defined in: [rx-adapter-http/src/http.interface.ts:336](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L336)

观测到的是哪一类事实。

- `unsupported-runtime`：当前运行时没有 `EventSource`（如 Node）。**不会重连**——
  重试再多次也变不出一个全局构造器。
- `connection-error`：连接建立失败或中途断开。
- `malformed-message`：连接是好的，但这一条消息解析不出实体名。

---

### retryInMs? \{#retryinms\}

```ts
retryInMs?: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:348](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L348)

本包安排的下次重连延迟（毫秒）；本包这次不重连时为 `undefined`

---

### url \{#url\}

```ts
url: string;
```

Defined in: [rx-adapter-http/src/http.interface.ts:327](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L327)

通知端点的绝对 URL
