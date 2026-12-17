# AiaoRxRestoreResult

Defined in: [rx/src/backup/backup.interface.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L121)

恢复成功的结果。

## Extends

- [`AiaoRxBackupTrailer`](/api/rx/interfaces/AiaoRxBackupTrailer.md)

## Extended by

- [`PGliteRestoreResult`](/api/rx-adapter-pglite/interfaces/PGliteRestoreResult.md)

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

Defined in: [rx/src/backup/backup.interface.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L122)

---

### scope \{#scope\}

```ts
readonly scope: AiaoRxBackupScope;
```

Defined in: [rx/src/backup/backup.interface.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L123)

---

### sha256 \{#sha256\}

```ts
readonly sha256: string;
```

Defined in: [rx/src/backup/backup.interface.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L103)

结束标记之前全部归档字节的 SHA-256。

#### Inherited from

[`AiaoRxBackupTrailer`](/api/rx/interfaces/AiaoRxBackupTrailer.md).[`sha256`](/api/rx/interfaces/AiaoRxBackupTrailer.md#sha256)
