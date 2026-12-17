# EntityWriteConflictChoice

```ts
type EntityWriteConflictChoice = 'current' | 'mine';
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L38)

冲突字段上的选择：`current` 保留库里此刻的值，`mine` 使用我的修改
