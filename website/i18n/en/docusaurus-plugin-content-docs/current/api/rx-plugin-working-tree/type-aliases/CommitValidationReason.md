# CommitValidationReason

```ts
type CommitValidationReason =
  'empty_message' | 'missing_author' | 'missing_operation_id' | 'empty_commit' | 'user_authored_system_commit';
```

Defined in: [rx-plugin-working-tree/src/commit/write-commit.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/write-commit.ts#L64)

提交被拒的原因；每一个都对应 FR-008 / FR-009 的一条硬约束。
