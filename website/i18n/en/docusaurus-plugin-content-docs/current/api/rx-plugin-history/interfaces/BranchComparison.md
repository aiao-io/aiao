# BranchComparison

Defined in: [rx-plugin-history/src/branch-compare.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L68)

`VersionManager.compareBranches()` 的回答。

## Properties

### entries \{#entries\}

```ts
readonly entries: readonly BranchDiffEntry[];
```

Defined in: [rx-plugin-history/src/branch-compare.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L76)

有差异的实体，按 `namespace:entity:entityId` 排序；两侧一样时为空数组

---

### fromBranchId \{#frombranchid\}

```ts
readonly fromBranchId: string;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L70)

起点分支

---

### toBranchId \{#tobranchid\}

```ts
readonly toBranchId: string;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L73)

终点分支
