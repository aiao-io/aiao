# ReplayerCommitRestoreEvent

Defined in: packages/rx-plugin-replay/dist/replayer/mount-replayer.d.ts:16

点 commit 标记恢复的结果；`restoreToCommit()` 抛错时 `reason` 为 `'error'`。

## Properties

### marker \{#marker\}

```ts
readonly marker: ReplayCommitMarker;
```

Defined in: packages/rx-plugin-replay/dist/replayer/mount-replayer.d.ts:17

---

### result \{#result\}

```ts
readonly result:
  | ReplayRestoreResult
  | {
  error: Error;
  ok: false;
  reason: "error";
};
```

Defined in: packages/rx-plugin-replay/dist/replayer/mount-replayer.d.ts:18
