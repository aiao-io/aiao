# P2PFrame

```ts
type P2PFrame =
  | {
      credential: string;
      instanceId: string;
      kind: 'hello';
      protocols: Readonly<Record<string, number>>;
      session: number;
    }
  | {
      id: number;
      kind: 'request';
      method: string;
      params: P2PJsonValue;
      payload: Uint8Array;
      protocol: string;
    }
  | {
      id: number;
      kind: 'response';
      payload: Uint8Array;
      result: P2PJsonValue;
    }
  | {
      code: string;
      id: number;
      kind: 'error';
      message: string;
    }
  | {
      id: number;
      kind: 'cancel';
    }
  | {
      kind: 'ping';
    }
  | {
      kind: 'pong';
    }
  | {
      kind: 'bye';
      reason: string;
    };
```

Defined in: [rx-plugin-p2p/src/session/frame.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/frame.ts#L27)

会话帧：JSON 元数据加二进制负载；只有请求与应答带负载。

## Union Members

### Type Literal

```ts
{
  credential: string;
  instanceId: string;
  kind: 'hello';
  protocols: Readonly<Record<string, number>>;
  session: number;
}
```

#### credential

```ts
readonly credential: string;
```

发送方的身份凭据，由认证宿主签发并绑定到本连接。

#### instanceId

```ts
readonly instanceId: string;
```

发送方的运行实例标识。

#### kind

```ts
readonly kind: "hello";
```

建连协商：双方各自发出的第一帧。

#### protocols

```ts
readonly protocols: Readonly<Record<string, number>>;
```

发送方支持的协议：协议名到版本。

#### session

```ts
readonly session: number;
```

会话协议版本。

---

### Type Literal

```ts
{
  id: number;
  kind: 'request';
  method: string;
  params: P2PJsonValue;
  payload: Uint8Array;
  protocol: string;
}
```

#### id

```ts
readonly id: number;
```

发送方分配、在本会话内唯一的请求号。

#### kind

```ts
readonly kind: "request";
```

请求。

#### method

```ts
readonly method: string;
```

协议内的方法名。

#### params

```ts
readonly params: P2PJsonValue;
```

JSON 参数。

#### payload

```ts
readonly payload: Uint8Array;
```

二进制负载。

#### protocol

```ts
readonly protocol: string;
```

协议名。

---

### Type Literal

```ts
{
  id: number;
  kind: 'response';
  payload: Uint8Array;
  result: P2PJsonValue;
}
```

#### id

```ts
readonly id: number;
```

对应的请求号。

#### kind

```ts
readonly kind: "response";
```

成功应答。

#### payload

```ts
readonly payload: Uint8Array;
```

二进制负载。

#### result

```ts
readonly result: P2PJsonValue;
```

JSON 结果。

---

### Type Literal

```ts
{
  code: string;
  id: number;
  kind: 'error';
  message: string;
}
```

#### code

```ts
readonly code: string;
```

稳定的拒绝原因。

#### id

```ts
readonly id: number;
```

对应的请求号。

#### kind

```ts
readonly kind: "error";
```

失败应答。

#### message

```ts
readonly message: string;
```

可诊断的错误文本（编码时截断到协议上限）。

---

### Type Literal

```ts
{
  id: number;
  kind: 'cancel';
}
```

#### id

```ts
readonly id: number;
```

被放弃的请求号。

#### kind

```ts
readonly kind: "cancel";
```

请求方放弃一次请求。

---

### Type Literal

```ts
{
  kind: 'ping';
}
```

#### kind

```ts
readonly kind: "ping";
```

心跳。

---

### Type Literal

```ts
{
  kind: 'pong';
}
```

#### kind

```ts
readonly kind: "pong";
```

心跳回应。

---

### Type Literal

```ts
{
  kind: 'bye';
  reason: string;
}
```

#### kind

```ts
readonly kind: "bye";
```

结束会话。

#### reason

```ts
readonly reason: string;
```

结束原因，例如 `closed`、`unauthorized`、`duplicate`。
