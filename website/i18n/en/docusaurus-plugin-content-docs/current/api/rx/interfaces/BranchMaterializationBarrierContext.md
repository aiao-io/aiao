# BranchMaterializationBarrierContext

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L75)

屏障那笔事务里交给来源方的现场。

## Extended by

- [`BranchMaterializationProjectionContext`](/api/rx/interfaces/BranchMaterializationProjectionContext.md)

## Properties

### executor \{#executor\}

```ts
readonly executor: TransactionExecutor;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L89)

屏障那笔事务的执行器；**必须用它读写**

#### Remarks

自己开事务的实现写下的东西，会在屏障后续任何一步失败时留在库里——用户看见的是
一半目标分支的数据，而 active 还停在来源分支上。

---

### intent \{#intent\}

```ts
readonly intent: BranchMaterializationIntent;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L80)

staging 上冻结的那份意图

---

### targetBranchId \{#targetbranchid\}

```ts
readonly targetBranchId: string;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L77)

正在物化的目标分支 id
