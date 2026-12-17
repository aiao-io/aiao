# SyncStateResource

Defined in: [rx-vue/src/use-sync-state.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-sync-state.ts#L18)

[useSyncState](/api/rx-vue/functions/useSyncState.md) 的返回值。

## Remarks

字段与核心的 `SyncState` 一一对应，只是每一项各自装进 `ComputedRef`：
成员可以安全解构，模板只读了 `online` 时 `pendingCount` 的变化不会让它重新求值。

三端等价实现：Angular `useSyncState`（`Signal`）、React `useSyncState`（渲染快照），
字段名与语义完全一致，只是容器形态不同。

## Properties

### lastConflict \{#lastconflict\}

```ts
readonly lastConflict: ComputedRef<SyncConflict | null>;
```

Defined in: [rx-vue/src/use-sync-state.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-sync-state.ts#L28)

上一次冲突判定；**不会**被后续成功清空，它是历史事实。

---

### lastError \{#lasterror\}

```ts
readonly lastError: ComputedRef<Error | null>;
```

Defined in: [rx-vue/src/use-sync-state.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-sync-state.ts#L26)

上一次回推失败；成功一轮后清空。

---

### lastRejections \{#lastrejections\}

```ts
readonly lastRejections: ComputedRef<readonly SyncRejection[]>;
```

Defined in: [rx-vue/src/use-sync-state.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-sync-state.ts#L30)

最近一轮有被拒的推送产生的被拒列表；**不会**被后续成功清空，下一轮有被拒时整体替换。

---

### online \{#online\}

```ts
readonly online: ComputedRef<boolean>;
```

Defined in: [rx-vue/src/use-sync-state.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-sync-state.ts#L20)

远端当前是否可达。

---

### pendingCount \{#pendingcount\}

```ts
readonly pendingCount: ComputedRef<number>;
```

Defined in: [rx-vue/src/use-sync-state.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-sync-state.ts#L22)

两条推送路径合计仍未推到远端的变更数（changelog 待推 + QueryCache 出站）。

---

### syncing \{#syncing\}

```ts
readonly syncing: ComputedRef<boolean>;
```

Defined in: [rx-vue/src/use-sync-state.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-sync-state.ts#L24)

是否有一轮回推正在进行。
