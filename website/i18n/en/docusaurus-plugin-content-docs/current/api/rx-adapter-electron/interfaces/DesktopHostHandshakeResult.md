# DesktopHostHandshakeResult

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:173

`handshake` 请求的响应。

## Properties

### protocolVersion \{#protocolversion\}

```ts
readonly protocolVersion: number;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:175

host 所讲的线协议版本；renderer 据此决定要不要继续往下发 `open`。
