# P2PChunkRequest

Defined in: [rx-plugin-p2p/src/transfer.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L10)

一次块请求：按请求方清单的字节区间取数，持有方不必与请求方使用同一块大小。

## Extended by

- [`P2PFilesAuthorizeContext`](/api/rx-plugin-p2p/interfaces/P2PFilesAuthorizeContext.md)

## Properties

### contentHash \{#contenthash\}

```ts
readonly contentHash: string;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L12)

请求的内容哈希。

---

### offset \{#offset\}

```ts
readonly offset: number;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L14)

区间在文件内的起始字节。

---

### size \{#size\}

```ts
readonly size: number;
```

Defined in: [rx-plugin-p2p/src/transfer.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/transfer.ts#L16)

区间字节数。
