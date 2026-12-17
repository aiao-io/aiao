# MergeBranchResult

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:677](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L677)

分支合并结果

## Properties

### merged \{#merged\}

```ts
merged: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:681](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L681)

合并的变更数量（应用到目标分支的实体操作数）

---

### sourceDeleted \{#sourcedeleted\}

```ts
sourceDeleted: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:691](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L691)

源分支是否已删除

---

### sourceDeleteError? \{#sourcedeleteerror\}

```ts
sourceDeleteError?: Error;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:701](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L701)

删除源分支失败的原因（仅当 `deleteSource: true` 且删除失败时存在）

#### Remarks

删源分支是合并落库之后的收尾动作，失败不会让合并回滚，也不会让 `mergeBranch()` 抛错 ——
否则调用方会以为没合并而重试，normal 策略下就是二次合并。
合并成果照常由 `merged` 反映，这里只如实报告收尾没做成及其原因。

---

### strategy \{#strategy\}

```ts
strategy: MergeStrategy;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:686](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L686)

使用的合并策略
