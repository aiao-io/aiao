# createWorkingTreeActivationRow()

```ts
function createWorkingTreeActivationRow(entityManager, branchGenerationSeq, id?): WorkingTreeActivationState;
```

Defined in: [rx-plugin-working-tree/src/working-tree/activation-state.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/activation-state.ts#L97)

造出激活态初始行（未落库）。

## Parameters

| Parameter             | Type                                                   | Default value                      | Description                                                                                                                           |
| --------------------- | ------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `entityManager`       | [`EntityManager`](/api/rx/interfaces/EntityManager.md) | `undefined`                        | 用于 `instantiate()` 的实体管理器                                                                                                     |
| `branchGenerationSeq` | `number`                                               | `undefined`                        | 已发放到的分支代际号；新库为 0，既有库为迁移里补发的分支数；可写检出位的行不发放代际，填 0                                            |
| `id?`                 | `string`                                               | `WORKING_TREE_ACTIVATION_STATE_ID` | 行主键，缺省是主检出位那一行；可写检出位传 [activationStateIdOf](/api/rx-plugin-working-tree/functions/activationStateIdOf.md) 的结果 |

## Returns

`WorkingTreeActivationState`

未落库的实例，调用方负责在**一个**事务里写下去

## Remarks

新库（`createTables()`）与既有库（`0004` 迁移）都经 `createWorkingTreeCommitsInitialRows()`
调到这里，因此两条路径的初始值逐字段相同。各写一份 `activationRevision = 0` 的话，
改动其一就会产生「新建的库」与「升上来的库」两种库。

`branchGenerationSeq` 必须**续上**已发放到的号而不是重新从 0 起：写 0 会让下一次
create branch 发出代际 1，与迁移里第一个既有分支撞号，持旧 `(branchId, headRevision)`
的调用方会误中新分支（ABA）。
