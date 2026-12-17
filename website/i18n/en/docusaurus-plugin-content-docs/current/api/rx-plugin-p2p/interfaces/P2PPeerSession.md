# P2PPeerSession

Defined in: [rx-plugin-p2p/src/session/session.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L111)

一对设备之间的会话。

## Properties

### closed \{#closed\}

```ts
readonly closed: Promise<P2PSessionClosedError>;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L121)

会话结束时兑现结束原因；从不拒绝。

---

### connectionId \{#connectionid\}

```ts
readonly connectionId: string;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L115)

信令层分配的连接标识。

---

### local \{#local\}

```ts
readonly local: P2PPeerIdentity;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L117)

本端身份。

---

### peer \{#peer\}

```ts
readonly peer: P2PPeerIdentity | undefined;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L123)

已认证的对端身份；就绪之前为 undefined。

---

### ready \{#ready\}

```ts
readonly ready: Promise<P2PPeerIdentity>;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L119)

双方交换 hello、对端通过认证后兑现对端身份；会话在此之前结束则以结束原因拒绝。

---

### role \{#role\}

```ts
readonly role: P2PSessionRole;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L113)

本端的角色。

---

### state \{#state\}

```ts
readonly state: P2PSessionState;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L125)

会话状态。

## Methods

### close() \{#close\}

```ts
close(reason?): Promise<void>;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L141)

结束会话：通知对端后关闭底层传输；可重复调用。

#### Parameters

| Parameter | Type                        | Description                                      |
| --------- | --------------------------- | ------------------------------------------------ |
| `reason?` | `"closed"` \| `"duplicate"` | 告诉对端的原因：`closed`，或去重时的 `duplicate` |

#### Returns

`Promise`&lt;`void`&gt;

---

### request() \{#request\}

```ts
request(
   protocol,
   call,
   signal?
): Promise<P2PReply>;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L135)

向对端发起一次请求；等到就绪再发，本端未完成请求超过 32 个时排队。

#### Parameters

| Parameter  | Type                                                  | Description                                        |
| ---------- | ----------------------------------------------------- | -------------------------------------------------- |
| `protocol` | `string`                                              | -                                                  |
| `call`     | [`P2PCall`](/api/rx-plugin-p2p/interfaces/P2PCall.md) | -                                                  |
| `signal?`  | `AbortSignal`                                         | 取消这次请求：本端立刻放弃等待，并通知对端中止处理 |

#### Returns

`Promise`&lt;[`P2PReply`](/api/rx-plugin-p2p/interfaces/P2PReply.md)&gt;

#### Throws

P2PRequestError 对端拒绝了请求，或协议未协商（`unsupported`）

#### Throws

P2PSessionClosedError 会话已结束

---

### supports() \{#supports\}

```ts
supports(protocol): boolean;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L127)

对端是否支持某协议：两端都声明、且版本相同。就绪之前恒为 false。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `protocol` | `string` |

#### Returns

`boolean`
