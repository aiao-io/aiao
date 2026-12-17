# AiaoRxBackupArchiveItem

```ts
type AiaoRxBackupArchiveItem =
  | {
      header: AiaoRxBackupEntryHeader;
      type: 'entry';
    }
  | {
      bytes: Uint8Array;
      type: 'data';
    }
  | {
      trailer: AiaoRxBackupTrailer;
      type: 'end';
    };
```

Defined in: [rx/src/backup/backup-archive.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L47)

[AiaoRxBackupArchiveReader.next](/api/rx/classes/AiaoRxBackupArchiveReader.md#next) 的产出。

## Remarks

文件条目之后紧跟若干 `data`，字节数之和等于头里声明的 `size`；`end` 只在结束标记与摘要都校验
通过、且其后再无字节时产出。
