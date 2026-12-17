# RX_CHANGE_ENTITY_ID_PREFIX

```ts
const RX_CHANGE_ENTITY_ID_PREFIX: '__rxdb_change_id__:';
```

Defined in: [rx/src/system/change-codec.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/change-codec.ts#L36)

编码后 entityId 的固定前缀，便于反序列化时判断"是不是已被编码"。
