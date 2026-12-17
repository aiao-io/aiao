# AiaoRxBackupTrailer

Defined in: [rx/src/backup/backup.interface.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L97)

归档结束标记里的汇总。

## Extended by

- [`AiaoRxBackupResult`](/api/rx/interfaces/AiaoRxBackupResult.md)
- [`AiaoRxRestoreResult`](/api/rx/interfaces/AiaoRxRestoreResult.md)

## Properties

### bytes \{#bytes\}

```ts
readonly bytes: number;
```

Defined in: [rx/src/backup/backup.interface.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L101)

文件数据总字节数。

---

### entries \{#entries\}

```ts
readonly entries: number;
```

Defined in: [rx/src/backup/backup.interface.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L99)

条目数（文件 + 目录）。

---

### sha256 \{#sha256\}

```ts
readonly sha256: string;
```

Defined in: [rx/src/backup/backup.interface.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L103)

结束标记之前全部归档字节的 SHA-256。
