# BranchNotMaterializedReason

```ts
type BranchNotMaterializedReason =
  | 'stage_missing'
  | 'stage_incomplete'
  | 'intent_drift'
  | 'target_already_materialized'
  | 'stage_tampered'
  | 'source_unavailable'
  | 'source_failed'
  | 'page_conflict';
```

Defined in: [rx-plugin-working-tree/src/working-tree/branch-materialization.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/branch-materialization.ts#L89)

一次物化被拒的成因；调用方据此决定重试、重新拉一遍还是放弃。
