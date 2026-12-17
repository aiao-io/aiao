# ActiveBranchEntityHost

Defined in: [rx/src/system/active-branch-guard.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/active-branch-guard.ts#L145)

[resolveSingleActiveBranch](/api/rx/functions/resolveSingleActiveBranch.md) 建 `main` 时需要的最小能力。

## Remarks

收窄成结构类型而不是直接收 `AiaoRx`，是为了让首次启用迁移能调它——迁移手里只有
`EntityManager`（见 `commit/enable-migration.ts` 的入参），没有 `AiaoRx` 实例。
`AiaoRx` 结构上满足本接口，两处调用方共用同一份实现。

## Properties

### entityManager \{#entitymanager\}

```ts
readonly entityManager: EntityManager;
```

Defined in: [rx/src/system/active-branch-guard.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/active-branch-guard.ts#L147)

用来 `instantiate(AiaoRxBranch)`
