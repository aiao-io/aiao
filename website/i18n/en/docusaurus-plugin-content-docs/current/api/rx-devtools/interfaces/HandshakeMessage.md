# HandshakeMessage

Defined in: [rx-devtools/src/types.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L115)

握手消息。

## Remarks

这是**唯一**必须走 `window.postMessage` 的消息，因为此时还没有信道可用。
它随附一个 `MessagePort`（`transfer` 数组的第 0 项）：连接器留 `port1`，
把 `port2` 交出去；握手之后双向的事件、命令、响应全部走这个端口，
不再出现在 `window` 总线上。

端口买到的是「握手之后不再被旁听」——跨源 iframe 和后来注入的脚本什么都看不到。
它买不到「握手当时的身份认证」：同 realm 的任何 `message` 监听器都能读到
同一个 `event.ports`。这一层由 [DevToolsCapability](/api/rx-devtools/type-aliases/DevToolsCapability.md) 兜底。

`null` 载荷是弃用窗口内的兼容形态（旧连接器产出）；新连接器一律发送
[HandshakePayload](/api/rx-devtools/interfaces/HandshakePayload.md)。

## Extends

- [`DevToolsMessage`](/api/rx-devtools/interfaces/DevToolsMessage.md)&lt;[`HandshakePayload`](/api/rx-devtools/interfaces/HandshakePayload.md) \| `null`&gt;

## Properties

### direction \{#direction\}

```ts
direction: 'page-to-devtools';
```

Defined in: [rx-devtools/src/types.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L117)

#### Overrides

[`DevToolsMessage`](/api/rx-devtools/interfaces/DevToolsMessage.md).[`direction`](/api/rx-devtools/interfaces/DevToolsMessage.md#direction)

---

### payload \{#payload\}

```ts
payload: HandshakePayload | null;
```

Defined in: [rx-devtools/src/types.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L93)

#### Inherited from

[`DevToolsMessage`](/api/rx-devtools/interfaces/DevToolsMessage.md).[`payload`](/api/rx-devtools/interfaces/DevToolsMessage.md#payload)

---

### sequence \{#sequence\}

```ts
sequence: number;
```

Defined in: [rx-devtools/src/types.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L95)

#### Inherited from

[`DevToolsMessage`](/api/rx-devtools/interfaces/DevToolsMessage.md).[`sequence`](/api/rx-devtools/interfaces/DevToolsMessage.md#sequence)

---

### source \{#source\}

```ts
source: '@aiao/rx-devtools';
```

Defined in: [rx-devtools/src/types.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L90)

#### Inherited from

[`DevToolsMessage`](/api/rx-devtools/interfaces/DevToolsMessage.md).[`source`](/api/rx-devtools/interfaces/DevToolsMessage.md#source)

---

### tabId? \{#tabid\}

```ts
tabId?: number;
```

Defined in: [rx-devtools/src/types.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L96)

#### Inherited from

[`DevToolsMessage`](/api/rx-devtools/interfaces/DevToolsMessage.md).[`tabId`](/api/rx-devtools/interfaces/DevToolsMessage.md#tabid)

---

### timestamp \{#timestamp\}

```ts
timestamp: number;
```

Defined in: [rx-devtools/src/types.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L94)

#### Inherited from

[`DevToolsMessage`](/api/rx-devtools/interfaces/DevToolsMessage.md).[`timestamp`](/api/rx-devtools/interfaces/DevToolsMessage.md#timestamp)

---

### type \{#type\}

```ts
type: 'HANDSHAKE';
```

Defined in: [rx-devtools/src/types.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L116)

#### Overrides

[`DevToolsMessage`](/api/rx-devtools/interfaces/DevToolsMessage.md).[`type`](/api/rx-devtools/interfaces/DevToolsMessage.md#type)
