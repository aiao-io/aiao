# P2PSignalingMessage

```ts
type P2PSignalingMessage =
  | {
      connectionId: string;
      payload: unknown;
      type: 'offer' | 'answer' | 'ice';
    }
  | {
      connectionId: string;
      reason: 'unauthorized' | 'expired';
      type: 'reject';
    };
```

Defined in: [rx-plugin-p2p/src/discovery.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/discovery.ts#L15)

经服务器专用信令路由转发的消息。

## Union Members

### Type Literal

```ts
{
  connectionId: string;
  payload: unknown;
  type: 'offer' | 'answer' | 'ice';
}
```

#### connectionId

```ts
readonly connectionId: string;
```

本次连接的标识。

#### payload

```ts
readonly payload: unknown;
```

WebRTC 协商负载，原样转发。

#### type

```ts
readonly type: "offer" | "answer" | "ice";
```

SDP offer / answer 或 ICE candidate。

---

### Type Literal

```ts
{
  connectionId: string;
  reason: 'unauthorized' | 'expired';
  type: 'reject';
}
```

#### connectionId

```ts
readonly connectionId: string;
```

被拒绝的连接标识。

#### reason

```ts
readonly reason: "unauthorized" | "expired";
```

通用拒绝原因，不泄露清单细节。

连接只认身份；对端是否持有某内容在会话建立后逐请求回答（files 协议的 `not_holder`）。

#### type

```ts
readonly type: "reject";
```

拒绝建立连接。
