# authorizeMessage()

```ts
function authorizeMessage(type, capability): boolean;
```

Defined in: [rx-devtools/src/v2/authorization.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L147)

判断一条消息类型在给定档位下是否可以收发。

## Parameters

| Parameter    | Type                                                                                                                                                                                                                                                                                 | Description      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| `type`       | \| `"HANDSHAKE"` \| `"HANDSHAKE_ACK"` \| `"EVENT"` \| `"DISCONNECT"` \| `"PING"` \| `"PROTOCOL_HELLO"` \| `"PONG"` \| `"CLEAR_EVENT_BUFFER"` \| `"REQUEST"` \| `"RESPONSE"` \| `"ERROR"` \| `"TRANSFER_START"` \| `"TRANSFER_CHUNK"` \| `"TRANSFER_COMPLETE"` \| `"TRANSFER_CANCEL"` | v2 消息类型。    |
| `capability` | [`DevToolsCapability`](/api/rx-devtools/type-aliases/DevToolsCapability.md)                                                                                                                                                                                                          | 本地配置的档位。 |

## Returns

`boolean`

档位不低于该类型所需时为 `true`。
