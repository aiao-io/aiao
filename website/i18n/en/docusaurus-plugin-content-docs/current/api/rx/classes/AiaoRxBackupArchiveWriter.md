# AiaoRxBackupArchiveWriter

Defined in: [rx/src/backup/backup-archive.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L140)

流式归档写入器。

## Remarks

调用顺序固定：[writeManifest](#writemanifest) → 若干（[beginEntry](#beginentry) → [writeData](#writedata)*）→ [finish](#finish)。
违反顺序、路径不安全或写入字节与声明不符都报 `invalid_state`——这些是生产方的 bug，
不能写出一个读取方必然拒绝的归档。写入器不关闭底层流，`close()` / `abort()` 由调用方决定。
任何一步失败后写入器作废，后续调用一律 `invalid_state`。

## Example

```typescript
const writer = new AiaoRxBackupArchiveWriter(sink.getWriter(), signal);
await writer.writeManifest(manifest);
await writer.beginEntry({ path: 'PG_VERSION', kind: 'file', size: bytes.length });
await writer.writeData(bytes);
const trailer = await writer.finish();
```

## Constructors

### Constructor

```ts
new AiaoRxBackupArchiveWriter(sink, signal?): AiaoRxBackupArchiveWriter;
```

Defined in: [rx/src/backup/backup-archive.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L150)

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `sink`    | `WritableStreamDefaultWriter`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt; |
| `signal?` | `AbortSignal`                                                              |

#### Returns

`AiaoRxBackupArchiveWriter`

## Methods

### beginEntry() \{#beginentry\}

```ts
beginEntry(header): Promise<void>;
```

Defined in: [rx/src/backup/backup-archive.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L175)

开始一个条目。上一个文件必须已写满声明的字节数。

#### Parameters

| Parameter | Type                                                                       | Description |
| --------- | -------------------------------------------------------------------------- | ----------- |
| `header`  | [`AiaoRxBackupEntryHeader`](/api/rx/interfaces/AiaoRxBackupEntryHeader.md) | 条目头      |

#### Returns

`Promise`&lt;`void`&gt;

---

### finish() \{#finish\}

```ts
finish(): Promise<AiaoRxBackupTrailer>;
```

Defined in: [rx/src/backup/backup-archive.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L214)

写结束标记。结束标记本身不进摘要。

#### Returns

`Promise`&lt;[`AiaoRxBackupTrailer`](/api/rx/interfaces/AiaoRxBackupTrailer.md)&gt;

结束标记内容

---

### writeData() \{#writedata\}

```ts
writeData(bytes): Promise<void>;
```

Defined in: [rx/src/backup/backup-archive.ts:197](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L197)

写当前文件的一段数据；超过 [RX\_BACKUP\_CHUNK\_SIZE](/api/rx/variables/RX_BACKUP_CHUNK_SIZE.md) 的输入会被切成多帧。
输入缓冲区只读不改，返回后调用方可以复用。

#### Parameters

| Parameter | Type         | Description |
| --------- | ------------ | ----------- |
| `bytes`   | `Uint8Array` | 数据        |

#### Returns

`Promise`&lt;`void`&gt;

---

### writeManifest() \{#writemanifest\}

```ts
writeManifest(manifest): Promise<void>;
```

Defined in: [rx/src/backup/backup-archive.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L160)

写魔数与 manifest。必须是第一次调用。

#### Parameters

| Parameter  | Type                                                                 | Description |
| ---------- | -------------------------------------------------------------------- | ----------- |
| `manifest` | [`AiaoRxBackupManifest`](/api/rx/interfaces/AiaoRxBackupManifest.md) | 归档元数据  |

#### Returns

`Promise`&lt;`void`&gt;
