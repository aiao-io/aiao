# SyncState

Defined in: [rx/src/sync-state.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L79)

同步状态快照

## Properties

### lastConflict \{#lastconflict\}

```ts
lastConflict: SyncConflict | null;
```

Defined in: [rx/src/sync-state.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L95)

上一次冲突判定；不会被后续成功清空，它是历史事实

---

### lastError \{#lasterror\}

```ts
lastError: Error | null;
```

Defined in: [rx/src/sync-state.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L93)

上一次回推失败；成功一轮后清空

---

### lastRejections \{#lastrejections\}

```ts
lastRejections: readonly SyncRejection[];
```

Defined in: [rx/src/sync-state.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L103)

最近一轮有被拒的推送产生的被拒列表

#### Remarks

与 [SyncState.lastConflict](#lastconflict) 同理不会被后续成功清空；下一轮有被拒时整体替换，不合并。
跨重启的完整列表查 `AiaoRxChange` 中 `rejectedAt` 不为空的行。

---

### online \{#online\}

```ts
online: boolean;
```

Defined in: [rx/src/sync-state.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L81)

远端当前是否可达

---

### pendingCount \{#pendingcount\}

```ts
pendingCount: number;
```

Defined in: [rx/src/sync-state.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L89)

两条推送路径合计仍未推到远端的记录数

#### Remarks

changelog 推送按事务计：同一事务的变更算一条（一次 `saveMany()` 是 1），不在事务里的变更各算一条；
QueryCache 出站队列逐行重放，一行一条。

---

### syncing \{#syncing\}

```ts
syncing: boolean;
```

Defined in: [rx/src/sync-state.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L91)

是否有一轮回推正在进行
