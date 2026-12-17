# WorkingTreeBranchFromCommitCheck

```ts
type WorkingTreeBranchFromCommitCheck =
  | {
      ok: true;
    }
  | {
      ok: false;
      reason: WorkingTreeBranchFromCommitRejection;
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/branch-from-commit.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/branch-from-commit.ts#L44)

[WorkingTreeManager.checkBranchFromCommit](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md#checkbranchfromcommit) 的结果

## Union Members

### Type Literal

```ts
{
  ok: true;
}
```

#### ok

```ts
readonly ok: true;
```

判别位：能拿来建分支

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

判别位：不能拿来建分支

#### reason

```ts
readonly reason: WorkingTreeBranchFromCommitRejection;
```

不能建的成因
