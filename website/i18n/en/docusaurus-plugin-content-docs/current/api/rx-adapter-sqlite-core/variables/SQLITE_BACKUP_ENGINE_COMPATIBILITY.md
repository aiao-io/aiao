# SQLITE_BACKUP_ENGINE_COMPATIBILITY

```ts
const SQLITE_BACKUP_ENGINE_COMPATIBILITY: 'sqlite-3' = 'sqlite-3';
```

Defined in: [rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts#L13)

引擎数据兼容键。

## Remarks

归档是逻辑转储（结构 SQL + 行字面量），不是数据库文件，SQLite 3 的 SQL 方言向后兼容，
所以只按大版本判定；小版本差异里真正会破坏恢复的只有虚表模块，那一项由扩展清单单独比较。
