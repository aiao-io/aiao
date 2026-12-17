# WorktreeHeldBranchWhere

```ts
type WorktreeHeldBranchWhere =
  | {
      combinator: 'and';
      rules: [
        {
          field: 'activated';
          operator: '=';
          value: true;
        }
      ];
    }
  | {
      combinator: 'and';
      rules: [
        {
          field: 'activeKey';
          operator: '=';
          value: string;
        }
      ];
    };
```

Defined in: [rx/src/system/worktree-table-set.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L72)

[WorktreeTableSet.heldBranchWhere](/api/rx/classes/WorktreeTableSet.md#heldbranchwhere) 的形状：只有一条规则的条件组

## Remarks

写成具体的字面量形状，不写成分支表的规则组类型：它要同时交给系统表仓储（`AiaoRxBranchRuleGroup`）与通用仓储
（`RuleGroup<AiaoRxBranch>`），这两个类型互不可赋值，具体形状对两边都可赋值。
