# EntityWriteBlockedReason

```ts
type EntityWriteBlockedReason = 'read-only-instance' | 'grants-unknown';
```

Defined in: [rx-model/src/entity-capabilities.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L98)

整个实体的写入口都关着、要告诉用户为什么时的原因

- `'read-only-instance'`：实例只读
- `'grants-unknown'`：实体有规则形式的操作，而授权快照还没取到
