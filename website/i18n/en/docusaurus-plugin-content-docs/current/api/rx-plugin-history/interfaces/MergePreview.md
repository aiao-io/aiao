# MergePreview

Defined in: [rx-plugin-history/src/branch-compare.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L136)

`VersionManager.previewMerge()` 的回答。

## Properties

### entries \{#entries\}

```ts
readonly entries: readonly MergePreviewEntry[];
```

Defined in: [rx-plugin-history/src/branch-compare.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L156)

合并会落的实体，按 `namespace:entity:entityId` 排序

#### Remarks

逐条策略按实体汇总最终操作。源分支先建后删、目标当前也不存在的实体不列条目；
目标独立创建了同主键实体时保留删除，因为合并确实会删掉它。

---

### merged \{#merged\}

```ts
readonly merged: number;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L147)

与随后 `mergeBranch()` 返回的 `merged` 一致：压缩为净操作数，逐条为源分支变更条数

---

### sourceBranchId \{#sourcebranchid\}

```ts
readonly sourceBranchId: string;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L138)

源分支

---

### strategy \{#strategy\}

```ts
readonly strategy: MergeStrategy;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L144)

预览所按的策略

---

### targetBranchId \{#targetbranchid\}

```ts
readonly targetBranchId: string;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L141)

目标分支：当前 active 分支
