# WorkingTreeBranchFromCommitRejection

```ts
type WorkingTreeBranchFromCommitRejection = 'unreachable_target' | 'fork_point_unknown' | 'history_rewritten';
```

Defined in: [rx-plugin-working-tree/src/working-tree/branch-from-commit.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/branch-from-commit.ts#L37)

一个提交不能拿来建分支的成因

## Remarks

- `unreachable_target`：不在当前分支 HEAD 沿全部父链的可达集里（与 restore 同名；侧枝提交在这里算可达，见文件头）；
- `fork_point_unknown`：这个提交没有记下分叉点——分叉点表出现之前的提交、metadata-only 分支首次物化写下的基线，
  或导入进来、只作为合并侧枝入库的提交（US-319：它的 ChangeSet 从没在本库落过业务表）；
- `history_rewritten`：提交之后有过撤销或重做，改动了新分支要继承的那段变更日志，切过去读到的已经不是那次提交时的数据。
