# WorkingTreeRecordConflictReason

```ts
type WorkingTreeRecordConflictReason = 'changed' | 'missing';
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L67)

一条记录为什么不符

- `changed`：基线之后被改过（更新：要写的字段被改成与我不同的值；删除：任何字段被改过）
- `missing`：基线之后记录已被删除
