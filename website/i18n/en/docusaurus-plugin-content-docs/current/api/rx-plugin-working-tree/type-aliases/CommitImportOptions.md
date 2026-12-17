# CommitImportOptions

```ts
type CommitImportOptions = WorkingTreeCredentials;
```

Defined in: [rx-plugin-working-tree/src/working-tree/import-command.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/import-command.ts#L109)

一次 `importCommits()` 的入参：三个捕获位，与 `discard()` / `restore()` 同一组凭据。

## Remarks

导入推进 HEAD，`expectedHeadRevision` 就是那条比较交换的锚点；另外两个位让「我看的是这条分支、这棵干净的工作树」
有据可查——缺省成「内部读一次当前值」的话，比较恒等、CAS 永远命中，正是 FR-031 点名的退化形态。
