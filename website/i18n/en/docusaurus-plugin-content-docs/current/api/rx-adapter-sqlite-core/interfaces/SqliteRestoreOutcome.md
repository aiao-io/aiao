# SqliteRestoreOutcome

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L65)

[restoreSqliteDatabase](/api/rx-adapter-sqlite-core/functions/restoreSqliteDatabase.md) 的结果。

## Properties

### client? \{#client\}

```ts
readonly client?: SqliteClientLike;
```

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L68)

内存目标恢复出来的连接（变更事件已恢复采集），由 adapter 接管；持久化目标为空。

---

### result \{#result\}

```ts
readonly result: AiaoRxRestoreResult;
```

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L66)
