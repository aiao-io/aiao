# PGliteDataDirItem

```ts
type PGliteDataDirItem = Exclude<
  AiaoRxBackupArchiveItem,
  {
    type: 'end';
  }
>;
```

Defined in: [rx-adapter-pglite/src/backup/pglite-data-dir.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/pglite-data-dir.ts#L58)

数据目录快照里的一项：目录或文件的条目头，或紧随文件条目头的一块内容。

## Remarks

与归档读取器的产出同形（去掉结束标记）。浏览器端从 Emscripten 文件系统遍历得到，桌面端由 host
逐块流回 renderer，两边都交给 writeDataDirSnapshot 写进归档。`data` 的字节只在取下一项之前
有效：生产方可以复用同一块缓冲区。
