# MergePreviewEntry

Defined in: [rx-plugin-history/src/branch-compare.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L100)

一次合并会落在目标分支上的一个实体。

## Properties

### conflict \{#conflict\}

```ts
readonly conflict:
  | MergePreviewConflict
  | null;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L122)

撞上目标分叉以来的改动时的标注；没撞上为 `null`

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L105)

实体名

---

### entityId \{#entityid\}

```ts
readonly entityId: AiaoRxEntityId;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L108)

实体主键

---

### inversePatch \{#inversepatch\}

```ts
readonly inversePatch: Record<string, unknown> | null;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L119)

目标分支现在的值：UPDATE 为补丁涉及的字段，DELETE 与 INSERT 为整行；目标里没有这个实体时为 `null`

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L102)

实体命名空间

---

### operation \{#operation\}

```ts
readonly operation: BranchDiffOperation;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L111)

合并会落的操作

---

### patch \{#patch\}

```ts
readonly patch: Record<string, unknown> | null;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L114)

合并会写入的值，与 `mergeBranch()` 写的一致：INSERT 为整行，UPDATE 为补丁，DELETE 为 `null`
