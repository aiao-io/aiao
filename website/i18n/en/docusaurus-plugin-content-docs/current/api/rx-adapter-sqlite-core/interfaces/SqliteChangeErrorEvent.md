# SqliteChangeErrorEvent

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.interface.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.interface.ts#L77)

变更处理失败事件

## Remarks

变更处理是 SQLite `update_hook` 触发的**脱离调用栈**的异步路径，没有调用方可以接住异常
（SQLC-012）。收到本事件意味着 `rowIds` 这批行的实体事件**没有派发出去**：本地缓存与
跨 Tab 状态可能已经和库里不一致，恢复策略（重查、失效、提示用户）由应用层决定。

没有任何监听器时降级为 `console.error`，与历史行为一致。

## Properties

### error \{#error\}

```ts
readonly error: unknown;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.interface.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.interface.ts#L79)

失败原因，未经包装

---

### phase \{#phase\}

```ts
readonly phase: SqliteChangeErrorPhase;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.interface.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.interface.ts#L85)

失败发生的阶段

---

### rowIds \{#rowids\}

```ts
readonly rowIds: readonly bigint[];
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.interface.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.interface.ts#L83)

未能派发出去的行

---

### tableName \{#tablename\}

```ts
readonly tableName: string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.interface.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.interface.ts#L81)

出错的物理表名（含 `<namespace>$` 前缀）
