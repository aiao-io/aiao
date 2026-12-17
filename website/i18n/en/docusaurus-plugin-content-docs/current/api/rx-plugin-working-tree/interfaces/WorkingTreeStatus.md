# WorkingTreeStatus

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L50)

一次 `status()` 的全部回答（contracts/core-api.md §3）。

## Remarks

三个 revision 字段（[WorkingTreeStatus.activationRevision](#activationrevision) /
[WorkingTreeStatus.headRevision](#headrevision) / [WorkingTreeStatus.workingTreeRevision](#workingtreerevision)）
缺一不可：它们恰好是 `commit()` / `discard()` 要求调用方捕获的那三个位。少给一个，
调用方就永远构造不出一次不会撞 `CommitConflict` 的提交。

## Properties

### activationRevision \{#activationrevision\}

```ts
readonly activationRevision: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L70)

捕获位之一：分支激活 revision

---

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L52)

当前 active 分支 id

---

### byOrigin \{#byorigin\}

```ts
readonly byOrigin: WorkingTreeOriginBreakdown;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L67)

未提交条目按来源的分布；`remote_sync` **不豁免**（硬裁决 6）

---

### clean \{#clean\}

```ts
readonly clean: boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L58)

没有未提交条目

---

### conflicted \{#conflicted\}

```ts
readonly conflicted: boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L64)

有未结束的恢复会话，但它捕获的 revision 已经分叉

---

### entryCount \{#entrycount\}

```ts
readonly entryCount: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L55)

未提交条目数，取自冗余列

---

### headRevision \{#headrevision\}

```ts
readonly headRevision: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L73)

捕获位之一：HEAD 推进 revision

---

### restoring \{#restoring\}

```ts
readonly restoring: boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L61)

有未结束的恢复会话，且它捕获的两个 revision 仍然对得上

---

### workingTreeRevision \{#workingtreerevision\}

```ts
readonly workingTreeRevision: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L76)

捕获位之一：工作树 revision
