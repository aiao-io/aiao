# P2PFileManifest

Defined in: [rx-plugin-p2p/src/chunking.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L7)

文件清单；清单一旦发布，`chunkSize` 与 `chunkHashes` 不得再改写。

## Extended by

- [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md)

## Properties

### chunkHashes \{#chunkhashes\}

```ts
readonly chunkHashes: readonly string[];
```

Defined in: [rx-plugin-p2p/src/chunking.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L17)

每块的 SHA-256（小写 hex），按块序排列。

---

### chunkSize \{#chunksize\}

```ts
readonly chunkSize: number;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L15)

定长块大小（末块可更短）；块划分以请求方清单为准。

---

### contentHash \{#contenthash\}

```ts
readonly contentHash: string;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L9)

整个文件的 SHA-256（小写 hex），内容寻址的主键。

---

### fileName \{#filename\}

```ts
readonly fileName: string;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L11)

展示用文件名；不参与内容校验。

---

### holderId? \{#holderid\}

```ts
readonly holderId?: string;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L21)

持有者由认证身份派生；基础分块 API 可暂不设置，发布同步清单时必须存在。

---

### size \{#size\}

```ts
readonly size: number;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L13)

文件字节数。

---

### sourceUrl? \{#sourceurl\}

```ts
readonly sourceUrl?: string;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L19)

服务器回退下载地址。

---

### updatedAt? \{#updatedat\}

```ts
readonly updatedAt?: number;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L23)

清单最后一次持有声明更新时间。
