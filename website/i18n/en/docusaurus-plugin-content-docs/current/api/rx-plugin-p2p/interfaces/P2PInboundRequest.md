# P2PInboundRequest

Defined in: [rx-plugin-p2p/src/session/session.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L45)

传给协议处理函数的入站请求。

## Properties

### method \{#method\}

```ts
readonly method: string;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L47)

协议内的方法名。

---

### params \{#params\}

```ts
readonly params: P2PJsonValue;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L49)

JSON 参数。

---

### payload \{#payload\}

```ts
readonly payload: Uint8Array;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L51)

二进制负载。

---

### peer \{#peer\}

```ts
readonly peer: P2PPeerIdentity;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L53)

已认证的对端身份。

---

### signal \{#signal\}

```ts
readonly signal: AbortSignal;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L55)

对端取消这次请求、或会话结束时中止。
