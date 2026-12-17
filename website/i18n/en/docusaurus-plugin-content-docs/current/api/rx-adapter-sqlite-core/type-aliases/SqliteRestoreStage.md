# SqliteRestoreStage

```ts
type SqliteRestoreStage = 'marker-written' | 'rows-written' | 'verified' | 'persisted';
```

Defined in: [rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts#L59)

恢复进行到的阶段，按顺序各触发一次。

- `marker-written`：「恢复进行中」标记表已提交，下面开始写目标
- `rows-written`：结构与全部行已写入，行数与归档摘要一致
- `verified`：系统表水位与库结构已与 manifest / 归档核对一致
- `persisted`：事务已提交

内存目标没有标记也不需要单独落盘，只触发 `rows-written` 与 `verified`。
