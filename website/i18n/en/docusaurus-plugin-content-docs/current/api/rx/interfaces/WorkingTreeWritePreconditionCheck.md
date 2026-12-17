# WorkingTreeWritePreconditionCheck

Defined in: [rx/src/capture/write-preconditions.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L90)

[WorkingTreeCaptureHook.assertWritePreconditions](/api/rx/interfaces/WorkingTreeCaptureHook.md#assertwritepreconditions) 的入参

## Properties

### expectedBranch \{#expectedbranch\}

```ts
readonly expectedBranch: WorkingTreeExpectedBranch | undefined;
```

Defined in: [rx/src/capture/write-preconditions.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L92)

整次写共用的预期分支；没给为 `undefined`

---

### writes \{#writes\}

```ts
readonly writes: readonly WorkingTreePreconditionedWrite[];
```

Defined in: [rx/src/capture/write-preconditions.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L95)

这次要写的全部行，按创建、更新、删除的顺序
