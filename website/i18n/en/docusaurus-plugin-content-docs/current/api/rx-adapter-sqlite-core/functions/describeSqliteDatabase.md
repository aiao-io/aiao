# describeSqliteDatabase()

```ts
function describeSqliteDatabase(executor): Promise<SqliteBlankDatabase>;
```

Defined in: [rx-adapter-sqlite-core/src/backup/sqlite-blank-database.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/sqlite-blank-database.ts#L87)

描述一个库的结构与全部行，供恢复判断目标是否「恰好等于新建空库」。

## Parameters

| Parameter  | Type                   | Description |
| ---------- | ---------------------- | ----------- |
| `executor` | `SqliteBackupExecutor` | 客户端      |

## Returns

`Promise`&lt;[`SqliteBlankDatabase`](/api/rx-adapter-sqlite-core/interfaces/SqliteBlankDatabase.md)&gt;

对象列表、结构与行数、全部行

## Remarks

结构沿用备份读出的 readSqliteBackupSchema，行是转储用的整行字面量，
所以两份描述相同就意味着备份两个库会得到相同的内容。库里有恢复标记时抛 `restore_incomplete`。
