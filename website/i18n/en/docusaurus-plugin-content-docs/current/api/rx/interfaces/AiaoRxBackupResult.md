# AiaoRxBackupResult

Defined in: [rx/src/backup/backup.interface.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L113)

备份成功的结果。

## Remarks

只有在归档完整写出、且输出端 `WritableStream.close()` 已 resolve 之后才会返回。
输出端 close 之后的持久化（例如写盘、上传）由调用方提供的流负责。

## Extends

- [`AiaoRxBackupTrailer`](/api/rx/interfaces/AiaoRxBackupTrailer.md)

## Properties

### bytes \{#bytes\}

```ts
readonly bytes: number;
```

Defined in: [rx/src/backup/backup.interface.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L101)

文件数据总字节数。

#### Inherited from

[`AiaoRxBackupTrailer`](/api/rx/interfaces/AiaoRxBackupTrailer.md).[`bytes`](/api/rx/interfaces/AiaoRxBackupTrailer.md#bytes)

---

### entries \{#entries\}

```ts
readonly entries: number;
```

Defined in: [rx/src/backup/backup.interface.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L99)

条目数（文件 + 目录）。

#### Inherited from

[`AiaoRxBackupTrailer`](/api/rx/interfaces/AiaoRxBackupTrailer.md).[`entries`](/api/rx/interfaces/AiaoRxBackupTrailer.md#entries)

---

### manifest \{#manifest\}

```ts
readonly manifest: AiaoRxBackupManifest;
```

Defined in: [rx/src/backup/backup.interface.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L114)

---

### scope \{#scope\}

```ts
readonly scope: AiaoRxBackupScope;
```

Defined in: [rx/src/backup/backup.interface.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L115)

---

### sha256 \{#sha256\}

```ts
readonly sha256: string;
```

Defined in: [rx/src/backup/backup.interface.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L103)

结束标记之前全部归档字节的 SHA-256。

#### Inherited from

[`AiaoRxBackupTrailer`](/api/rx/interfaces/AiaoRxBackupTrailer.md).[`sha256`](/api/rx/interfaces/AiaoRxBackupTrailer.md#sha256)
