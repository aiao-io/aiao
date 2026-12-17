# AiaoRxBranchCreationContext

Defined in: [rx/src/rx-plugin-system.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L61)

新建一条分支时，贡献方写自己那几行所需的上下文

## Remarks

`executor` 是**调用方的**事务执行器，不是新开的一个。贡献方必须用它：分支行与贡献行
分处两个事务的话，中间失败留下的是一条「分支在、贡献行不在」的记录，而这种半条分支
与一条正常的老分支在形状上分辨不出来。

## Properties

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx/src/rx-plugin-system.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L66)

刚写进去的分支 id

---

### executor \{#executor\}

```ts
readonly executor: TransactionExecutor;
```

Defined in: [rx/src/rx-plugin-system.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L63)

正在写这条分支的事务执行器

---

### fromCommitId? \{#fromcommitid\}

```ts
readonly fromCommitId?: string;
```

Defined in: [rx/src/rx-plugin-system.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L77)

调用方点名的源提交；只有「从提交建分支」那条路径给（US-314）。不点名时连这个键都没有

#### Remarks

与 [AiaoRxBranchSwitchPreconditions](/api/rx/type-aliases/AiaoRxBranchSwitchPreconditions.md) 同一个分工：字段的形状在核心，含义在能力插件。核心不读它，
原样交给每个贡献方——`@aiao/rx-plugin-working-tree` 据此让新分支的 HEAD 就是这个提交、工作树为空，
而不是按分叉点复制工作树或另写一个分支基线。分支行上的 `parentId` / `fromChangeId` 仍由调用方写，
必须正是这个提交记下的分叉点，贡献方会核对。
