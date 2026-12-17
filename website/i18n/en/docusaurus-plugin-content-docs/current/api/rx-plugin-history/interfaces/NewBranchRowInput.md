# NewBranchRowInput

Defined in: [rx-plugin-history/src/create-branch.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/create-branch.ts#L16)

[write\_new\_branch](/api/rx-plugin-history/functions/write_new_branch.md) 的入参：一条新分支在树上的位置，以及可选的点名提交。

## Properties

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx-plugin-history/src/create-branch.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/create-branch.ts#L18)

新分支的 id；调用方已经确认它可用、本地不存在

---

### fromChangeId \{#fromchangeid\}

```ts
readonly fromChangeId: number | null;
```

Defined in: [rx-plugin-history/src/create-branch.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/create-branch.ts#L22)

分叉点：父分支上的一条变更 id；`null` 是停在父分支自己的分叉点上

---

### fromCommitId? \{#fromcommitid\}

```ts
readonly fromCommitId?: string;
```

Defined in: [rx-plugin-history/src/create-branch.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/create-branch.ts#L24)

点名的源提交，原样交给贡献方（见 `AiaoRxBranchCreationContext.fromCommitId`）

---

### parentId \{#parentid\}

```ts
readonly parentId: string;
```

Defined in: [rx-plugin-history/src/create-branch.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/create-branch.ts#L20)

父分支 id；调用方已经确认它在本事务里存在
