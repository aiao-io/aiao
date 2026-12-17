# DEVTOOLS_V2_MESSAGE_DIRECTIONS

```ts
const DEVTOOLS_V2_MESSAGE_DIRECTIONS: object;
```

Defined in: [rx-devtools/src/v2/wire.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L82)

每种消息允许的方向；`'both'` 表示双向。

## Type Declaration

### CLEAR\_EVENT\_BUFFER \{#clear_event_buffer\}

```ts
readonly CLEAR_EVENT_BUFFER: "panel-to-connector" = 'panel-to-connector';
```

### DISCONNECT \{#disconnect\}

```ts
readonly DISCONNECT: "both" = 'both';
```

### ERROR \{#error\}

```ts
readonly ERROR: "connector-to-panel" = 'connector-to-panel';
```

### EVENT \{#event\}

```ts
readonly EVENT: "connector-to-panel" = 'connector-to-panel';
```

### HANDSHAKE \{#handshake\}

```ts
readonly HANDSHAKE: "connector-to-panel" = 'connector-to-panel';
```

### HANDSHAKE\_ACK \{#handshake_ack\}

```ts
readonly HANDSHAKE_ACK: "panel-to-connector" = 'panel-to-connector';
```

### PING \{#ping\}

```ts
readonly PING: "panel-to-connector" = 'panel-to-connector';
```

### PONG \{#pong\}

```ts
readonly PONG: "connector-to-panel" = 'connector-to-panel';
```

### PROTOCOL\_HELLO \{#protocol_hello\}

```ts
readonly PROTOCOL_HELLO: "panel-to-connector" = 'panel-to-connector';
```

### REQUEST \{#request\}

```ts
readonly REQUEST: "panel-to-connector" = 'panel-to-connector';
```

### RESPONSE \{#response\}

```ts
readonly RESPONSE: "connector-to-panel" = 'connector-to-panel';
```

### TRANSFER\_CANCEL \{#transfer_cancel\}

```ts
readonly TRANSFER_CANCEL: "both" = 'both';
```

### TRANSFER\_CHUNK \{#transfer_chunk\}

```ts
readonly TRANSFER_CHUNK: "both" = 'both';
```

### TRANSFER\_COMPLETE \{#transfer_complete\}

```ts
readonly TRANSFER_COMPLETE: "both" = 'both';
```

### TRANSFER\_START \{#transfer_start\}

```ts
readonly TRANSFER_START: "both" = 'both';
```

## Remarks

方向写死在协议里而不是由发送方自述，是为了让中继能在不解析 payload 的前提下挡掉反向注入：
一条 `direction: 'connector-to-panel'` 的 `HANDSHAKE_ACK` 只可能来自伪造，因为 ACK 的所有权
属于 panel（AC#1）。
