# WorkingTreeCreateBranchFromCommitResult

```ts
type WorkingTreeCreateBranchFromCommitResult =
  | {
      branch: AiaoRxBranch;
      ok: true;
    }
  | {
      ok: false;
      reason: WorkingTreeBranchFromCommitRejection;
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/branch-from-commit.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/branch-from-commit.ts#L61)

[WorkingTreeManager.createBranchFromCommit](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md#createbranchfromcommit) 的结果

## Union Members

### Type Literal

```ts
{
  branch: AiaoRxBranch;
  ok: true;
}
```

#### branch

```ts
readonly branch: AiaoRxBranch;
```

刚建好的分支；没有切过去

#### ok

```ts
readonly ok: true;
```

判别位：建好了

---

### Type Literal

```ts
{
  ok: false;
  reason: WorkingTreeBranchFromCommitRejection;
}
```

#### ok

```ts
readonly ok: false;
```

判别位：没建，一行都没写

#### reason

```ts
readonly reason: WorkingTreeBranchFromCommitRejection;
```

没建的成因
