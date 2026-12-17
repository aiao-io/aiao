# ENTITY_LOCAL_NEW_EVENT

```ts
const ENTITY_LOCAL_NEW_EVENT: 'ENTITY_LOCAL_NEW';
```

Defined in: [rx/src/rx-events.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L13)

实体刚被 `new` 出来，**尚未落库**（`type: 'NEW'`）

## Remarks

与 [ENTITY\_LOCAL\_CREATE\_EVENT](/api/rx/variables/ENTITY_LOCAL_CREATE_EVENT.md) 的区别是「有没有进数据库」：这条在构造函数里就发，
此时实体没有数据库分配的字段，也可能永远不会被保存。UI 想在列表里乐观地插一行草稿用它，
想统计真实数据用 CREATE。
