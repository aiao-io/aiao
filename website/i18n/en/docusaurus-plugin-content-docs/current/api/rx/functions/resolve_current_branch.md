# resolve_current_branch()

```ts
function resolve_current_branch(branchRepository, rx, tableSet?): Promise<AiaoRxBranch>;
```

Defined in: [rx/src/system/system-repositories.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system-repositories.ts#L48)

解析「当前分支」：本实例挂的那套表持有的分支；主表集没有激活分支时激活 `main`，`main` 也不存在则建一个。

## Parameters

| Parameter          | Type                                                                               | Default value         | Description                                                                        |
| ------------------ | ---------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| `branchRepository` | [`LocalAiaoRxBranchRepository`](/api/rx/interfaces/LocalAiaoRxBranchRepository.md) | `undefined`           | 分支仓库                                                                           |
| `rx`               | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                              | `undefined`           | AiaoRx 实例，只用于 `worktreeTableSet` 与 `entityManager.instantiate`              |
| `tableSet?`        | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                          | `rx.worktreeTableSet` | 读哪一套表持有的分支，缺省是本实例挂的那套；只在主表集的实体（QueryCache）传主表集 |

## Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 挂在可写检出位上、而那套表持有的分支已经不见了时

## Throws

[WorktreeBranchHeldError](/api/rx/classes/WorktreeBranchHeldError.md) 主表集没有激活分支、而 `main` 在可写检出位手里时

## Remarks

只接收仓库、不接收管理器：谁传进来的仓库属于哪个事务，这段逻辑就跑在哪个事务里，
函数本身不做任何入队决策。[getCurrentBranch](/api/rx/functions/getCurrentBranch.md) 的冷路径与插件侧的 `create_branch`
（它自己已经开着事务，再走一次 `getCurrentBranch` 会经绑在适配器上的仓库重新入队，
排在自己这个事务后面，队列并发度 1，永久挂起）共用它。

查法与 [getCurrentBranch](/api/rx/functions/getCurrentBranch.md) 同口径，取 `WorktreeTableSet.heldBranchWhere`（US-314 B1.4）：挂在可写检出位上时，
在事务里建分支取到的父分支是那套表持有的分支，不是主检出位激活的那一条。
