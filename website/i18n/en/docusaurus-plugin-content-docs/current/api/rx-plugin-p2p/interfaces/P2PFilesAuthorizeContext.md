# P2PFilesAuthorizeContext

Defined in: [rx-plugin-p2p/src/files-protocol.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/files-protocol.ts#L30)

逐请求授权的上下文。

## Extends

- [`P2PChunkRequest`](/api/rx-plugin-p2p/interfaces/P2PChunkRequest.md)

## Properties

### contentHash \{#contenthash\}

```ts
readonly contentHash: string;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L12)

请求的内容哈希。

#### Inherited from

[`P2PChunkRequest`](/api/rx-plugin-p2p/interfaces/P2PChunkRequest.md).[`contentHash`](/api/rx-plugin-p2p/interfaces/P2PChunkRequest.md#contenthash)

---

### offset \{#offset\}

```ts
readonly offset: number;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L14)

区间在文件内的起始字节。

#### Inherited from

[`P2PChunkRequest`](/api/rx-plugin-p2p/interfaces/P2PChunkRequest.md).[`offset`](/api/rx-plugin-p2p/interfaces/P2PChunkRequest.md#offset)

---

### peer \{#peer\}

```ts
readonly peer: P2PPeerIdentity;
```

Defined in: [rx-plugin-p2p/src/files-protocol.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/files-protocol.ts#L32)

已认证的对端身份。

---

### signal \{#signal\}

```ts
readonly signal: AbortSignal;
```

Defined in: [rx-plugin-p2p/src/files-protocol.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/files-protocol.ts#L34)

对端取消这次请求、或会话结束时中止。

---

### size \{#size\}

```ts
readonly size: number;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L16)

区间字节数。

#### Inherited from

[`P2PChunkRequest`](/api/rx-plugin-p2p/interfaces/P2PChunkRequest.md).[`size`](/api/rx-plugin-p2p/interfaces/P2PChunkRequest.md#size)
