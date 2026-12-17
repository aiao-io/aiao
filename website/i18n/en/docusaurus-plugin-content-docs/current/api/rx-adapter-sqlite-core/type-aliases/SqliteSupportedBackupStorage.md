# SqliteSupportedBackupStorage

```ts
type SqliteSupportedBackupStorage = Exclude<
  SqliteBackupStorage,
  {
    kind: 'unsupported';
  }
>;
```

Defined in: [rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts#L47)

已交付备份与恢复的存储后端。
