# DependencyCycle

Defined in: [rx-plugin-sync/src/dependency-graph.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L93)

外键成的环（强连通分量，US-038）

## Remarks

环上的仓库共用同一个对象。断得开时，断环边上的属性推送时先写空、同一个请求里再补写；排序按去掉断环边之后的图
父在前排成员。断不开（环上全是非空外键，排不出写入顺序）时 `breakEdges` 为 `null`，环上的仓库有待推变更就失败。

## Properties

### breakEdges \{#breakedges\}

```ts
readonly breakEdges: readonly DependencyForeignKey[] | null;
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L97)

断开环的外键；断不开时为 `null`

---

### members \{#members\}

```ts
readonly members: readonly RepositoryIdentifier[];
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L95)

环上的仓库：断得开时按断环之后父在前排列，断不开时按仓库键排序

---

### path \{#path\}

```ts
readonly path: readonly string[];
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L99)

断不开时的一条环路（仓库键，首尾相同），从最小的仓库键出发；断得开时为空
