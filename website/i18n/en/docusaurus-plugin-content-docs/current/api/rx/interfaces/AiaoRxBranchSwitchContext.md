# AiaoRxBranchSwitchContext

Defined in: [rx/src/rx-plugin-system.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L131)

[AiaoRxSystemContribution.prepareBranchSwitch](/api/rx/interfaces/AiaoRxSystemContribution.md#preparebranchswitch) 拿到的上下文

## Properties

### currentBranchId \{#currentbranchid\}

```ts
readonly currentBranchId: string | null;
```

Defined in: [rx/src/rx-plugin-system.ts:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L142)

当前分支 id；一条 active 分支都没有时为 `null`

---

### executor \{#executor\}

```ts
readonly executor: TransactionExecutor;
```

Defined in: [rx/src/rx-plugin-system.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L139)

**切换事务本身**的执行器

#### Remarks

这里读到的与写下的，跟接下来那次切换同生共死：抛出即整次回滚，不会留下半棵切过去的工作树。
能写并不意味着该写——见 [AiaoRxSystemContribution.prepareBranchSwitch](/api/rx/interfaces/AiaoRxSystemContribution.md#preparebranchswitch)。

---

### preconditions \{#preconditions\}

```ts
readonly preconditions:
  | AiaoRxBranchSwitchPreconditions
  | undefined;
```

Defined in: [rx/src/rx-plugin-system.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L148)

调用方提出的前置条件；没提出时是 `undefined`，与空对象是同一件事

---

### targetBranchId \{#targetbranchid\}

```ts
readonly targetBranchId: string;
```

Defined in: [rx/src/rx-plugin-system.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L145)

要切过去的分支 id
