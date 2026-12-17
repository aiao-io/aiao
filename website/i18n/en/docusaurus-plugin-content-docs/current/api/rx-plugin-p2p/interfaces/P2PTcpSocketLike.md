# P2PTcpSocketLike

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L8)

桌面端 TCP/TLS socket 的最小事件接口，Electron（Node `tls.TLSSocket`）与 Tauri 均可适配。

## Properties

### encrypted? \{#encrypted\}

```ts
readonly encrypted?: boolean;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L10)

TLS 握手完成的 socket 为 true；默认拒绝明文 socket。

## Methods

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L14)

立即关闭连接并释放底层资源。

#### Returns

`void`

---

### off() \{#off\}

#### Call Signature

```ts
off(event, listener): void;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L20)

退订 socket 事件。

##### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `event`    | `"data"`            |
| `listener` | (`chunk`) => `void` |

##### Returns

`void`

#### Call Signature

```ts
off(event, listener): void;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L21)

##### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `event`    | `"error"`           |
| `listener` | (`error`) => `void` |

##### Returns

`void`

#### Call Signature

```ts
off(event, listener): void;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L22)

##### Parameters

| Parameter  | Type                   |
| ---------- | ---------------------- |
| `event`    | `"close"` \| `"drain"` |
| `listener` | () => `void`           |

##### Returns

`void`

---

### on() \{#on\}

#### Call Signature

```ts
on(event, listener): void;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L16)

订阅 socket 事件：`data` 带字节，`error` 带错误，`close` / `drain` 不带参数。

##### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `event`    | `"data"`            |
| `listener` | (`chunk`) => `void` |

##### Returns

`void`

#### Call Signature

```ts
on(event, listener): void;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L17)

##### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `event`    | `"error"`           |
| `listener` | (`error`) => `void` |

##### Returns

`void`

#### Call Signature

```ts
on(event, listener): void;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L18)

##### Parameters

| Parameter  | Type                   |
| ---------- | ---------------------- |
| `event`    | `"close"` \| `"drain"` |
| `listener` | () => `void`           |

##### Returns

`void`

---

### write() \{#write\}

```ts
write(data): boolean | void;
```

Defined in: [rx-plugin-p2p/src/session/tcp-transport.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/tcp-transport.ts#L12)

写入一段字节；返回 false 表示写缓冲已满，须等 `drain` 再写。

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `data`    | `Uint8Array` |

#### Returns

`boolean` \| `void`
