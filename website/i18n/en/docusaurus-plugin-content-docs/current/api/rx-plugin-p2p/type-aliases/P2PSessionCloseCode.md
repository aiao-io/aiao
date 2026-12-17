# P2PSessionCloseCode

```ts
type P2PSessionCloseCode =
  | 'closed'
  | 'peer_closed'
  | 'peer_lost'
  | 'unauthorized'
  | 'incompatible'
  | 'protocol_violation'
  | 'duplicate'
  | 'transport_failed';
```

Defined in: [rx-plugin-p2p/src/session/errors.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/errors.ts#L18)

会话结束的原因。

- `closed`：本端主动关闭
- `peer_closed`：对端发来 bye，原因见 [P2PSessionClosedError.peerReason](/api/rx-plugin-p2p/classes/P2PSessionClosedError.md#peerreason)
- `peer_lost`：hello 或心跳超时
- `unauthorized`：对端凭据未通过认证
- `incompatible`：会话协议版本不一致
- `protocol_violation`：对端违反协议（畸形帧、超限、乱序 hello、重复请求号）
- `duplicate`：同一对端已有一条会话，本条在去重时被关闭
- `transport_failed`：底层收发失败
