# P2PSessionOptions

Defined in: [rx-plugin-p2p/src/session/session.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L77)

打开会话的选项。

## Properties

### authenticate \{#authenticate\}

```ts
readonly authenticate: (credential, context) =>
  | P2PPrincipal
  | Promise<P2PPrincipal | null>
  | null;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L89)

校验对端凭据，返回认证宿主验证过的用户与设备；返回 null 或抛错即拒绝会话，须在 `helloTimeoutMs` 内兑现。

#### Parameters

| Parameter              | Type                            |
| ---------------------- | ------------------------------- |
| `credential`           | `string`                        |
| `context`              | \{ `connectionId`: `string`; \} |
| `context.connectionId` | `string`                        |

#### Returns

\| [`P2PPrincipal`](/api/rx-plugin-p2p/interfaces/P2PPrincipal.md)
\| `Promise`&lt;[`P2PPrincipal`](/api/rx-plugin-p2p/interfaces/P2PPrincipal.md) \| `null`&gt;
\| `null`

---

### connectionId \{#connectionid\}

```ts
readonly connectionId: string;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L83)

信令层分配的连接标识；对端凭据必须绑定到它，截获的凭据重放到别的连接即失效。

---

### credential \{#credential\}

```ts
readonly credential: string;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L87)

发给对端的身份凭据，由认证宿主签发并绑定到 `connectionId`。

---

### heartbeatIntervalMs? \{#heartbeatintervalms\}

```ts
readonly heartbeatIntervalMs?: number;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L101)

心跳间隔（毫秒），缺省 5000；握手期间同样发 ping，本端验凭据慢时对端不会判本端失联。

---

### heartbeatTimeoutMs? \{#heartbeattimeoutms\}

```ts
readonly heartbeatTimeoutMs?: number;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L107)

就绪后多久收不到对端任何帧即判失联（毫秒），缺省 15000，须大于心跳间隔。
按心跳间隔向上取整成 N 个周期，就绪起连续 N 个完整周期收不到任何帧即判定：
对端停发后在 N 到 N + 1 个间隔之间结束会话。

---

### helloTimeoutMs? \{#hellotimeoutms\}

```ts
readonly helloTimeoutMs?: number;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L99)

握手时限（毫秒），缺省 10000：从打开会话到收到对端 hello、并验完它的凭据。
没收到 hello 以 `peer_lost` 结束；收到了而 `authenticate` 没在时限内兑现，以 `unauthorized` 结束。

---

### local \{#local\}

```ts
readonly local: P2PPeerIdentity;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L85)

本端身份。

---

### protocols \{#protocols\}

```ts
readonly protocols: readonly P2PProtocol[];
```

Defined in: [rx-plugin-p2p/src/session/session.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L94)

本端支持的协议；协议名不得重复。

---

### role \{#role\}

```ts
readonly role: P2PSessionRole;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L81)

本端的角色。

---

### transport \{#transport\}

```ts
readonly transport: P2PByteTransport;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L79)

已建立的字节通道；会话独占它的接收。
