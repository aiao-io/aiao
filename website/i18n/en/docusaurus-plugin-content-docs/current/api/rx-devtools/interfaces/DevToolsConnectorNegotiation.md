# DevToolsConnectorNegotiation

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L64)

connector 协商机。

## Properties

### negotiatedVersion \{#negotiatedversion\}

```ts
readonly negotiatedVersion: number | null;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L70)

与对端协商出的最高共同版本；无交集时为 `null`。

---

### rejectedFrames \{#rejectedframes\}

```ts
readonly rejectedFrames: number;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L72)

被状态机拒绝的帧数。

---

### sessionId \{#sessionid\}

```ts
readonly sessionId: string;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L68)

本次 transport connection 的 session 身份，构造时即铸造。

---

### state \{#state\}

```ts
readonly state: DevToolsConnectorNegotiationState;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L66)

当前状态。

## Methods

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L86)

停止响应。

#### Returns

`void`

---

### receive() \{#receive\}

```ts
receive(frame): void;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L84)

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

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L78)

发出 eager legacy HANDSHAKE。

#### Returns

`void`

#### Throws

TypeError 当重复启动或已 dispose 时。
