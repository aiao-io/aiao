# BranchDiffEntry

Defined in: [rx-plugin-history/src/branch-compare.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L47)

一个实体在两条分支之间的差异。

## Remarks

`patch` / `inversePatch` 与工作树 `diff()` 的条目同一个语义：前者是终点上的值，后者是起点上的值，
渲染工作树差异的界面可以原样拿来渲染它。

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L52)

实体名

---

### entityId \{#entityid\}

```ts
readonly entityId: AiaoRxEntityId;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L55)

实体主键

---

### inversePatch \{#inversepatch\}

```ts
readonly inversePatch: Record<string, unknown> | null;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L64)

起点上的值：DELETE 为整行，UPDATE 为同一批字段，INSERT 为 `null`

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L49)

实体命名空间

---

### operation \{#operation\}

```ts
readonly operation: BranchDiffOperation;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L58)

从起点走到终点，这个实体的净操作

---

### patch \{#patch\}

```ts
readonly patch: Record<string, unknown> | null;
```

Defined in: [rx-plugin-history/src/branch-compare.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/branch-compare.ts#L61)

终点上的值：INSERT 为整行，UPDATE 为有差异的业务字段，DELETE 为 `null`
