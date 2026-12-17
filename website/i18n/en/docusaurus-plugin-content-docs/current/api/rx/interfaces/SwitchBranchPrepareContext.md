# SwitchBranchPrepareContext

Defined in: [rx/src/rx-adapter.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L174)

[SwitchBranchOptions.prepare](/api/rx/interfaces/SwitchBranchOptions.md#prepare) 拿到的上下文。

## Remarks

两个字段都不可省。`executor` 是**切换事务本身**的执行器——回调在它上面读到的与写下的，
与接下来那次切换同生共死；`targetBranchId` 是适配器**解析之后**的目标分支，
而不是调用方那份可省的 [SwitchBranchOptions.branchId](/api/rx/interfaces/SwitchBranchOptions.md#branchid)：省略那一支上，
前置校验要看的是库里当前激活的那条分支，不是一个 `undefined`。

## Properties

### executor \{#executor\}

```ts
readonly executor: TransactionExecutor;
```

Defined in: [rx/src/rx-adapter.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L176)

切换事务的执行器；回调在这里做的读写与本次切换在同一个事务内

---

### targetBranchId \{#targetbranchid\}

```ts
readonly targetBranchId: string;
```

Defined in: [rx/src/rx-adapter.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L178)

解析之后的目标分支 id；[SwitchBranchOptions.branchId](/api/rx/interfaces/SwitchBranchOptions.md#branchid) 省略时是库里当前激活的那条
