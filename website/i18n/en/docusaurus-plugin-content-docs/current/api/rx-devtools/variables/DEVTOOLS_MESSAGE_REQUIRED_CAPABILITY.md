# DEVTOOLS_MESSAGE_REQUIRED_CAPABILITY

```ts
const DEVTOOLS_MESSAGE_REQUIRED_CAPABILITY: object;
```

Defined in: [rx-devtools/src/v2/authorization.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L42)

每种消息类型所需的最低档位。

## Type Declaration

### CLEAR\_EVENT\_BUFFER \{#clear_event_buffer\}

```ts
readonly CLEAR_EVENT_BUFFER: "none" = 'none';
```

### DISCONNECT \{#disconnect\}

```ts
readonly DISCONNECT: "none" = 'none';
```

### ERROR \{#error\}

```ts
readonly ERROR: "none" = 'none';
```

### EVENT \{#event\}

```ts
readonly EVENT: "readonly" = 'readonly';
```

### HANDSHAKE \{#handshake\}

```ts
readonly HANDSHAKE: "none" = 'none';
```

### HANDSHAKE\_ACK \{#handshake_ack\}

```ts
readonly HANDSHAKE_ACK: "none" = 'none';
```

### PING \{#ping\}

```ts
readonly PING: "none" = 'none';
```

### PONG \{#pong\}

```ts
readonly PONG: "none" = 'none';
```

### PROTOCOL\_HELLO \{#protocol_hello\}

```ts
readonly PROTOCOL_HELLO: "none" = 'none';
```

### REQUEST \{#request\}

```ts
readonly REQUEST: "readonly" = 'readonly';
```

### RESPONSE \{#response\}

```ts
readonly RESPONSE: "readonly" = 'readonly';
```

### TRANSFER\_CANCEL \{#transfer_cancel\}

```ts
readonly TRANSFER_CANCEL: "readonly" = 'readonly';
```

### TRANSFER\_CHUNK \{#transfer_chunk\}

```ts
readonly TRANSFER_CHUNK: "readonly" = 'readonly';
```

### TRANSFER\_COMPLETE \{#transfer_complete\}

```ts
readonly TRANSFER_COMPLETE: "readonly" = 'readonly';
```

### TRANSFER\_START \{#transfer_start\}

```ts
readonly TRANSFER_START: "readonly" = 'readonly';
```

## Remarks

`none` 只放行生命周期与协议机制帧。业务数据（`REQUEST` / `RESPONSE` / `EVENT` /
`TRANSFER_*`）一条都不许出门——`none` 不只是「拒绝入站命令」，它同时意味着不建事件订阅、
不写缓冲、不发任何业务数据。

写成 `satisfies Record<DevToolsV2MessageType, …>`：新增消息类型却忘记登记，直接编译失败。
