# SyncStateResource

Defined in: [rx-angular/src/use-sync-state.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-sync-state.ts#L24)

[useSyncState](/api/rx-angular/functions/useSyncState.md) 的返回值。

## Remarks

字段与核心的 `SyncState` 一一对应，只是每一项各自装进 `Signal`：
模板只读了 `online` 时，`pendingCount` 的变化不会让它重新求值。

三端等价实现：React `useSyncState`（渲染快照）、Vue `useSyncState`（`ComputedRef`），
字段名与语义完全一致，只是容器形态不同。

## Properties

### lastConflict \{#lastconflict\}

```ts
readonly lastConflict: Signal<SyncConflict | null>;
```

Defined in: [rx-angular/src/use-sync-state.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-sync-state.ts#L34)

上一次冲突判定；**不会**被后续成功清空，它是历史事实。

---

### lastError \{#lasterror\}

```ts
readonly lastError: Signal<Error | null>;
```

Defined in: [rx-angular/src/use-sync-state.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-sync-state.ts#L32)

上一次回推失败；成功一轮后清空。

---

### lastRejections \{#lastrejections\}

```ts
readonly lastRejections: Signal<readonly SyncRejection[]>;
```

Defined in: [rx-angular/src/use-sync-state.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-sync-state.ts#L36)

最近一轮有被拒的推送产生的被拒列表；**不会**被后续成功清空，下一轮有被拒时整体替换。

---

### online \{#online\}

```ts
readonly online: Signal<boolean>;
```

Defined in: [rx-angular/src/use-sync-state.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-sync-state.ts#L26)

远端当前是否可达。

---

### pendingCount \{#pendingcount\}

```ts
readonly pendingCount: Signal<number>;
```

Defined in: [rx-angular/src/use-sync-state.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-sync-state.ts#L28)

两条推送路径合计仍未推到远端的变更数（changelog 待推 + QueryCache 出站）。

---

### syncing \{#syncing\}

```ts
readonly syncing: Signal<boolean>;
```

Defined in: [rx-angular/src/use-sync-state.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-sync-state.ts#L30)

是否有一轮回推正在进行。
