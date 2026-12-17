# P2PProtocol

Defined in: [rx-plugin-p2p/src/session/session.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L59)

本端支持的一个协议。

## Properties

### handle \{#handle\}

```ts
readonly handle: (request) =>
  | P2PHandlerResult
  | Promise<P2PHandlerResult>;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L67)

处理对端的请求；抛 [P2PRequestError](/api/rx-plugin-p2p/classes/P2PRequestError.md) 时按其 code 应答，其它错误按 `internal` 应答。

#### Parameters

| Parameter | Type                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `request` | [`P2PInboundRequest`](/api/rx-plugin-p2p/interfaces/P2PInboundRequest.md) |

#### Returns

\| [`P2PHandlerResult`](/api/rx-plugin-p2p/interfaces/P2PHandlerResult.md)
\| `Promise`&lt;[`P2PHandlerResult`](/api/rx-plugin-p2p/interfaces/P2PHandlerResult.md)&gt;

---

### maxConcurrentRequests? \{#maxconcurrentrequests\}

```ts
readonly maxConcurrentRequests?: number;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L65)

同时处理的入站请求数，1～32，缺省 8；超出的排队，应答发不出去时名额一直占着。

---

### name \{#name\}

```ts
readonly name: string;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L61)

协议名，例如 `p2p.files`；在 hello 里声明。

---

### version \{#version\}

```ts
readonly version: number;
```

Defined in: [rx-plugin-p2p/src/session/session.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/session.ts#L63)

协议版本（正整数）；两端版本相同才算支持。
