# AiaoRxForeignKeyCycleReason

```ts
type AiaoRxForeignKeyCycleReason = 'unbreakable' | 'remote-unsupported' | 'pull-unsupported-member';
```

Defined in: [rx-plugin-sync/src/foreign-key-cycle-error.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/foreign-key-cycle-error.ts#L13)

外键成环的仓库推拉不了的原因（US-038）

- `unbreakable`：环上全是非空外键，排不出写入顺序。把其中一侧的外键改成可空，就能先写空、再补写
- `remote-unsupported`：同一批里有互相引用的行，要先写空、再补写，远端适配器不支持
  （`supportsDeferredForeignKeys` 为 `false`，例如服务端还没升级）
- `pull-unsupported-member`：环上有按条件（`Filter`）或按授权分区同步的成员，或不能拉取（只存本地）、同步关着的成员，
  拉取补不齐环内的引用
