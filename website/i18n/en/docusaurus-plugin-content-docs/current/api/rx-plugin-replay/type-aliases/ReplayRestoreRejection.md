# ReplayRestoreRejection

```ts
type ReplayRestoreRejection =
  'conflict' | 'dirty_working_tree' | 'incompatible_schema' | 'unreachable_target' | 'side_branch_target';
```

Defined in: [rx-plugin-replay/src/types.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L13)

`restoreToCommit()` 被拒的五种原因（与工作树 `restore()` 的 `reason` 同值）。

## Remarks

`side_branch_target` 随工作树 US-319 一起来：标记指向的提交只在某个合并提交带进来的侧枝上，从当前分支沿第一父链退不到它。
录制当时那个提交在当前分支上，之后导入了一次合并、主线换了第一父——回放里的标记就可能落到侧枝上。
