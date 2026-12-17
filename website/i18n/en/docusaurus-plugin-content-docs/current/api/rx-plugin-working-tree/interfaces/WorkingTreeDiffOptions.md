# WorkingTreeDiffOptions

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L45)

一次 `diff()` 的可选项（contracts/core-api.md §3）。

## Remarks

**键集是封闭的**：没有任何键指向第二个比较端。新增键之前先回答
「它会不会让调用方问出一个 `commit()` 无法据以提交的问题」——`from` / `to` / `ref`
都会，所以它们不在这里。

## Properties

### commitLimit? \{#commitlimit\}

```ts
readonly commitLimit?: WorkingTreeCommitLimit;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L59)

同时预览整棵工作树按该上限提交的批数，按 `commit()` 的依赖顺序和字节估算。

---

### cursor? \{#cursor\}

```ts
readonly cursor?: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L56)

上一页的 [WorkingTreeDiff.nextCursor](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiff.md#nextcursor)；从它之后接着读。**只在 `granularity: 'entity'` 下可用**

---

### entities? \{#entities\}

```ts
readonly entities?: readonly string[];
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L50)

只看这些实体名；给空数组即「一个都不看」，不当成「不过滤」

---

### granularity? \{#granularity\}

```ts
readonly granularity?: WorkingTreeDiffGranularity;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L47)

摊开的粒度，默认 `'entity'`

---

### limit? \{#limit\}

```ts
readonly limit?: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L53)

本页最多给几行；不给即一次给全。**只在 `granularity: 'entity'` 下可用**
