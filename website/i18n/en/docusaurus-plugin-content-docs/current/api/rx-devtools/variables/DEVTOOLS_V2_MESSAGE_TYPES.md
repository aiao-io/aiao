# DEVTOOLS_V2_MESSAGE_TYPES

```ts
const DEVTOOLS_V2_MESSAGE_TYPES: readonly [
  'PROTOCOL_HELLO',
  'HANDSHAKE',
  'HANDSHAKE_ACK',
  'DISCONNECT',
  'PING',
  'PONG',
  'CLEAR_EVENT_BUFFER',
  'REQUEST',
  'RESPONSE',
  'ERROR',
  'EVENT',
  'TRANSFER_START',
  'TRANSFER_CHUNK',
  'TRANSFER_COMPLETE',
  'TRANSFER_CANCEL'
];
```

Defined in: [rx-devtools/src/v2/wire.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L50)

v2 消息类型。

## Remarks

相对 v1 的破坏性改名：含糊的 `CLEAR` 变为 `CLEAR_EVENT_BUFFER`，语义收窄为
「只清本 session 的事件缓冲」。数据库 / Storage / OPFS 的清理由 `settings.clear` 操作定义，
两者走完全不同的授权路径（前者 `none` 即可，后者要 `full` + `mutationPolicy: allow`）。
一个名字同时表示这两件事，是 v1 里最容易误用的地方。
