# DevToolsPanelNegotiation

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L56)

panel 协商机。

## Properties

### downgraded \{#downgraded\}

```ts
readonly downgraded: boolean;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L62)

已进入 v1 facade 却又看到对端其实会说 v2——提示用户重连以升级。

---

### rejectedFrames \{#rejectedframes\}

```ts
readonly rejectedFrames: number;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L68)

被状态机拒绝的帧数；「拒绝」是可数的，「沉默」不是。

---

### rejection \{#rejection\}

```ts
readonly rejection: DevToolsErrorPayload | null;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L66)

对端在协商期回报的错误，如 `protocol_unsupported`。

---

### sessionId \{#sessionid\}

```ts
readonly sessionId: string | null;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L60)

协商成功后的 session；其余状态为 `null`。

---

### stashedHandshake \{#stashedhandshake\}

```ts
readonly stashedHandshake: AnyDevToolsMessage | null;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L64)

最近一次暂存的 legacy 握手；窗口内会被后到的握手替换。

---

### state \{#state\}

```ts
readonly state: DevToolsPanelNegotiationState;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L58)

当前状态。

## Methods

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L82)

取消未决窗口并停止响应。

#### Returns

`void`

---

### receive() \{#receive\}

```ts
receive(frame): void;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L80)

处理一帧入站消息。

#### Parameters

| Parameter | Type      | Description              |
| --------- | --------- | ------------------------ |
| `frame`   | `unknown` | 已解析、未校验的入站值。 |

#### Returns

`void`

---

### start() \{#start\}

```ts
start(): void;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L74)

发出首个 `PROTOCOL_HELLO`。

#### Returns

`void`

#### Throws

TypeError 当重复启动或已 dispose 时。
