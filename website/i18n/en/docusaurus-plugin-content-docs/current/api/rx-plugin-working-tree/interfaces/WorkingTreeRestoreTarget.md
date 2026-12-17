# WorkingTreeRestoreTarget

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L50)

恢复目标：要把业务表恢复到哪一个 commit 的数据、其中的哪些行。

## Remarks

收成一个对象而不是裸 `commitId: string`：`restore()` 的入参迟早要长出「恢复到某个时间点」
之类的第二种寻址方式，而那时把 `string` 改成联合会牵动每一个调用点。

`entities` 与硬裁决 1 不冲突，方向恰好相反：硬裁决 1 禁的是 **`commit()` / `discard()`
挑一部分未提交变更**——工作树里躺着什么，就整棵一起落盘或整棵一起丢。这里挑的是
**要把哪些行恢复成目标时的样子**，写完之后它们和手写变更一样是整棵工作树的一部分，下一次
`commit()` 照样全量提交（FR-015 末句）。

## Properties

### commitId \{#commitid\}

```ts
readonly commitId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L52)

目标 commit 的 id；必须在当前分支 HEAD 的第一父链上（FR-033）。只经由合并提交的非第一父可达的提交被拒为 `side_branch_target`（US-319）

---

### entities? \{#entities\}

```ts
readonly entities?: readonly WorkingTreeRestoreEntityRef[];
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L64)

只把点名的这些行恢复成目标时的数据，别的行留在 HEAD；缺省 = 全部行

#### Remarks

三段全给而不是只给 `entityId`：同一个 id 在两个 namespace 下是两行，
只按 id 过滤会把另一张表里恰好同 id 的那一行也带进来。

US-320 之前它筛的是「目标节点自己的单元」：点名一行目标节点没碰过、却在之后被改过的数据，恢复出来是空的。
现在筛的是「HEAD → 目标」的差异：点名的行只要两端不同就会被恢复，与它是在哪一次提交里变的无关。
