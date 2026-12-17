# BranchMaterializationPagePayload

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L33)

来源方交出的一页快照：原样落库的 payload 与它的指纹。

## Extended by

- [`BranchMaterializationPage`](/api/rx/interfaces/BranchMaterializationPage.md)

## Properties

### fingerprint \{#fingerprint\}

```ts
readonly fingerprint: string;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L38)

[branchMaterializationPageFingerprint](/api/rx/functions/branchMaterializationPageFingerprint.md) 对 `payload` 算出的值

---

### payload \{#payload\}

```ts
readonly payload: Record<string, unknown>;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L35)

这一页的内容；只能含 JSON 可表达的值，落库后原样读回
