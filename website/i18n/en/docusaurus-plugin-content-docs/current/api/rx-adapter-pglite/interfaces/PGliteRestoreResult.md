# PGliteRestoreResult

Defined in: [rx-adapter-pglite/src/backup/restore-pglite-database.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/restore-pglite-database.ts#L79)

PGlite 恢复结果。

## Extends

- [`AiaoRxRestoreResult`](/api/rx/interfaces/AiaoRxRestoreResult.md)

## Properties

### bytes \{#bytes\}

```ts
readonly bytes: number;
```

Defined in: packages/rx/dist/backup/backup.interface.d.ts:94

文件数据总字节数。

#### Inherited from

[`AiaoRxRestoreResult`](/api/rx/interfaces/AiaoRxRestoreResult.md).[`bytes`](/api/rx/interfaces/AiaoRxRestoreResult.md#bytes)

---

### database? \{#database\}

```ts
readonly database?: PGliteRestoredDatabase;
```

Defined in: [rx-adapter-pglite/src/backup/restore-pglite-database.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/restore-pglite-database.ts#L84)

内存目标恢复出来的数据库，交给 [PGliteClientOptions.restoredDatabase](/api/rx-adapter-pglite/interfaces/PGliteClientOptions.md#restoreddatabase) 领取；
IndexedDB 目标的数据已在存储里，此项为空。

---

### entries \{#entries\}

```ts
readonly entries: number;
```

Defined in: packages/rx/dist/backup/backup.interface.d.ts:92

条目数（文件 + 目录）。

#### Inherited from

[`AiaoRxRestoreResult`](/api/rx/interfaces/AiaoRxRestoreResult.md).[`entries`](/api/rx/interfaces/AiaoRxRestoreResult.md#entries)

---

### manifest \{#manifest\}

```ts
readonly manifest: AiaoRxBackupManifest;
```

Defined in: packages/rx/dist/backup/backup.interface.d.ts:113

#### Inherited from

[`AiaoRxRestoreResult`](/api/rx/interfaces/AiaoRxRestoreResult.md).[`manifest`](/api/rx/interfaces/AiaoRxRestoreResult.md#manifest)

---

### scope \{#scope\}

```ts
readonly scope: AiaoRxBackupScope;
```

Defined in: packages/rx/dist/backup/backup.interface.d.ts:114

#### Inherited from

[`AiaoRxRestoreResult`](/api/rx/interfaces/AiaoRxRestoreResult.md).[`scope`](/api/rx/interfaces/AiaoRxRestoreResult.md#scope)

---

### sha256 \{#sha256\}

```ts
readonly sha256: string;
```

Defined in: packages/rx/dist/backup/backup.interface.d.ts:96

结束标记之前全部归档字节的 SHA-256。

#### Inherited from

[`AiaoRxRestoreResult`](/api/rx/interfaces/AiaoRxRestoreResult.md).[`sha256`](/api/rx/interfaces/AiaoRxRestoreResult.md#sha256)
