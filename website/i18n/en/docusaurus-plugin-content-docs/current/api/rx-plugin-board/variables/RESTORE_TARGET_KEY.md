# RESTORE_TARGET_KEY

```ts
const RESTORE_TARGET_KEY: 'rx-board-restore-target' = 'rx-board-restore-target';
```

Defined in: [rx-plugin-board/src/board-storage.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-storage.ts#L23)

本次恢复目标库名记录键（localStorage）：中断后重开只清理这一份存储，清理失败时留着供下次重试。
