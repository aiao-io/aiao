# EntityWriteOutcome

```ts
type EntityWriteOutcome =
  | {
      kind: 'saved';
    }
  | {
      kind: 'conflict';
    }
  | {
      error: unknown;
      kind: 'rejected';
    };
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L108)

一次保存的结局

- `saved`：落库成功
- `conflict`：记录基线已变，冲突区待选（[EntityWriteGuard.view](/api/rx-model/classes/EntityWriteGuard.md#view)）
- `rejected`：其余拒绝（预期分支不符、唯一键、校验、权限、记录已被删……），`error` 交给 [formatEntitySaveError](/api/rx-model/functions/formatEntitySaveError.md)
