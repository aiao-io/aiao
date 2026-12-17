# CommitKind

```ts
type CommitKind = 'normal' | 'merge' | 'baseline' | 'branch_baseline';
```

Defined in: [rx-plugin-working-tree/src/commit/commit.entity.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit.entity.ts#L29)

提交节点的种类

## Remarks

`normal` 之外的两种是**系统根节点**：`baseline` 由一次性启用迁移为每个本地可完整物化分支生成
（FR-021/049），`branch_baseline` 由 `createBranch(branchId, fromChangeId)` 与 metadata-only
远端分支的首次物化生成（FR-017/044）。两者是 FR-008/009 的**唯一例外**——只有它们允许
无用户作者、无用户消息且 ChangeSet 为空。

种类必须是独立一列，不能从「`author` 为空」反推：那把两种根节点压成同一种，
而 FR-044 的物化屏障要求能单独认出 `branch_baseline`；更要命的是它让「作者恰好没记上的
普通 commit」与系统根节点不可区分，于是空 ChangeSet 的门禁对前者也失效。

`merge` 是 US-319 加的第四种：**只由导入远端提交写下**（`importCommits()`），本地 `commit()` 从不产出它——
本地没有合并命令，写路径的父链只取当前 HEAD 一个。它有两个及以上的父，**ChangeSet 是合并结果相对第一父的增量**
（与 `git diff M^1 M` 同义），所以「某个提交的数据 = 第一父的数据 + 它自己的 ChangeSet」对四种提交一律成立：
导入时把合并提交的 ChangeSet 叠到此刻等于第一父的业务表上，`restore()` 沿第一父链撤销，都靠这一条。
非第一父那一侧的提交只作为历史节点入库，它们的 ChangeSet 从来没有直接落到本分支的业务表上。
合并提交允许空 ChangeSet（只记下祖先关系的合并），这是它与 `normal` 在 FR-009 上的唯一区别。
