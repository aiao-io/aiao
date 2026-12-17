# writeSqliteBackup()

```ts
function writeSqliteBackup(input, sink, options): Promise<AiaoRxBackupResult>;
```

Defined in: [rx-adapter-sqlite-core/src/backup/sqlite-backup.ts:260](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/sqlite-backup.ts#L260)

把已连接的 SQLite 库写成一份归档。

## Parameters

| Parameter | Type                                                                               | Description                            |
| --------- | ---------------------------------------------------------------------------------- | -------------------------------------- |
| `input`   | [`SqliteBackupInput`](/api/rx-adapter-sqlite-core/interfaces/SqliteBackupInput.md) | adapter 上下文                         |
| `sink`    | `WritableStream`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;                      | 输出流；成功时被 close，失败时被 abort |
| `options` | [`AiaoRxBackupOptions`](/api/rx/interfaces/AiaoRxBackupOptions.md)                 | 取消信号与排队时限                     |

## Returns

`Promise`&lt;[`AiaoRxBackupResult`](/api/rx/interfaces/AiaoRxBackupResult.md)&gt;

结束标记与 manifest

## Remarks

归档是逻辑转储：`sqlite/schema.json`（全部建表 / 索引 / 视图 / 触发器语句、`user_version`、
`application_id`、`sqlite_sequence`），按表分段的 `sqlite/rows/<表>/<序号>`（`quote()` 行字面量），
最后是 `sqlite/summary.json`（每张表的行数）。虚表只记建表语句，数据随它的影子表一起转储。
