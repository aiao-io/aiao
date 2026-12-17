# MergePreviewConflict

```ts
type MergePreviewConflict =
  | {
      fields: readonly string[];
      kind: 'overwrite';
    }
  | {
      fields: readonly string[];
      kind: 'delete_edited';
    }
  | {
      kind: 'update_deleted';
    }
  | {
      kind: 'revive_deleted';
    };
```

Defined in: [rx-plugin-history/src/branch-compare.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L93)

一次合并撞上目标分支分叉以来改动的四种情形。

## Remarks

合并是单向覆盖：UPDATE 只写补丁里的字段、INSERT 走 `INSERT OR REPLACE`、DELETE 按主键删。
「分叉以来」指两条线分开以来：基准是源 tip 与目标 tip 的最近公共祖先点（merge base），不是源分支自己的
分叉点——目标是源的后代、比源分叉得更早、或与源隔着中间分支时，两者不是同一点。

- `overwrite`：源要写的业务字段里，有目标分叉以来改过、且两边取值不同的；`fields` 是会被盖掉的那些
- `delete_edited`：源删了这个实体，目标分叉以来改过它；`fields` 是目标改过的业务字段，会随实体一起没了
- `update_deleted`：源改了这个实体，目标里却没有这一行——目标分叉以来删了它，或者它是两边分开之后
  由源的上游分支建的（合并只搬源分支自有的变更，建它的那一条带不过去）；UPDATE 找不到行，这次更新落空
- `revive_deleted`：源删后重建了这个实体，目标分叉以来删了它；合并会把它重新建出来
