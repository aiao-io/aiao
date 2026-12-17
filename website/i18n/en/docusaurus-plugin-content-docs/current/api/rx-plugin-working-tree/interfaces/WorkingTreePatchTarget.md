# WorkingTreePatchTarget

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts#L42)

一行工作树条目 / 提交变更集上用来定位目标实体的两列。

## Remarks

收成结构类型而不是 `WorkingTreeEntry | CommitChangeSet` 的联合：两张表的这两列同名同义，
而 codec 只需要这两列。收窄入参也让写路径可以在实体对象**建好之前**先编码 patch。

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts#L46)

目标实体名

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts#L44)

目标实体的命名空间
