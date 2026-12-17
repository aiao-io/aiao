# P2PManifestRecord

Defined in: [rx-plugin-p2p/src/manifest.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L15)

持有声明：认证宿主验证过的某台设备持有某个内容。

## Remarks

声明只在获得文件或显式删除文件时变更，不带过期时间。设备是否在线由信令 presence、mDNS
或连接探测回答，不写进这条同步记录（US-704）。

## Extends

- [`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md)

## Properties

### chunkHashes \{#chunkhashes\}

```ts
readonly chunkHashes: readonly string[];
```

Defined in: [rx-plugin-p2p/src/chunking.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L17)

每块的 SHA-256（小写 hex），按块序排列。

#### Inherited from

[`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md).[`chunkHashes`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md#chunkhashes)

---

### chunkSize \{#chunksize\}

```ts
readonly chunkSize: number;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L15)

定长块大小（末块可更短）；块划分以请求方清单为准。

#### Inherited from

[`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md).[`chunkSize`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md#chunksize)

---

### contentHash \{#contenthash\}

```ts
readonly contentHash: string;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L9)

整个文件的 SHA-256（小写 hex），内容寻址的主键。

#### Inherited from

[`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md).[`contentHash`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md#contenthash)

---

### fileName \{#filename\}

```ts
readonly fileName: string;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L11)

展示用文件名；不参与内容校验。

#### Inherited from

[`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md).[`fileName`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md#filename)

---

### holderId \{#holderid\}

```ts
readonly holderId: string;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L19)

由认证主体与设备派生的持有者 ID。

#### Overrides

[`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md).[`holderId`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md#holderid)

---

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L17)

由 `contentHash` 与 `holderId` 派生的主键，同一设备对同一内容的写入幂等。

---

### size \{#size\}

```ts
readonly size: number;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L13)

文件字节数。

#### Inherited from

[`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md).[`size`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md#size)

---

### sourceUrl? \{#sourceurl\}

```ts
readonly sourceUrl?: string;
```

Defined in: [rx-plugin-p2p/src/chunking.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/chunking.ts#L19)

服务器回退下载地址。

#### Inherited from

[`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md).[`sourceUrl`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md#sourceurl)

---

### updatedAt \{#updatedat\}

```ts
readonly updatedAt: number;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L21)

持有方写入时刻（epoch 毫秒，持有方时钟）；只用于同一持有者的新旧比较，不与本机时钟比较。

#### Overrides

[`P2PFileManifest`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md).[`updatedAt`](/api/rx-plugin-p2p/interfaces/P2PFileManifest.md#updatedat)
