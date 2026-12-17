# WorkingTreeRecordBaseline

```ts
type WorkingTreeRecordBaseline = Readonly<Record<string, unknown>>;
```

Defined in: [rx/src/capture/write-preconditions.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L40)

一条记录的基线：调用方读出这条记录时各字段的落库值

## Remarks

取值用插件的 `captureWorkingTreeWriteBaseline()` 在**读出时**拍下，不在保存时从实体上现取：
实体的 `origin` 会被别处的写（含另一个标签页的广播）前移，保存时再取就等于拿对方刚写的值当基线，
同一字段的后保存覆盖因此永远核对不出来。
