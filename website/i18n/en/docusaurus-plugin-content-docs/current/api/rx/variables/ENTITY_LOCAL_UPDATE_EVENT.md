# ENTITY_LOCAL_UPDATE_EVENT

```ts
const ENTITY_LOCAL_UPDATE_EVENT: 'ENTITY_LOCAL_UPDATE';
```

Defined in: [rx/src/rx-events.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L19)

本地实体已成功更新（`type: 'UPDATE'`），载荷同时带 `patch` 与 `inversePatch`，只含变化的字段
