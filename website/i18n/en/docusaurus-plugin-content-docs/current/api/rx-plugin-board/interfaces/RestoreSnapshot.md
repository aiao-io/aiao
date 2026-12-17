# RestoreSnapshot

Defined in: [rx-plugin-board/src/restore-machine.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/restore-machine.ts#L26)

状态机快照：状态 + 本次恢复的目标与失败去向。

## Properties

### failure \{#failure\}

```ts
readonly failure:
  | {
  kind: "archive_invalid" | "restore_failed" | "readback_failed";
  reason: string;
}
  | null;
```

Defined in: [rx-plugin-board/src/restore-machine.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/restore-machine.ts#L37)

---

### pendingSwitch \{#pendingswitch\}

```ts
readonly pendingSwitch: boolean;
```

Defined in: [rx-plugin-board/src/restore-machine.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/restore-machine.ts#L36)

待切换记录是否在写（重载后据此连接新库并读回）。

---

### restoringMarker \{#restoringmarker\}

```ts
readonly restoringMarker: boolean;
```

Defined in: [rx-plugin-board/src/restore-machine.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/restore-machine.ts#L34)

恢复中标记是否在写（所有页面据此暂停写入）：选定归档起，直到重载后读回成功或失败清理。
切换中仍在写——其他页面在重载读回的窗口里写旧库，切换后这些写入就留在了不再打开的库里。

---

### state \{#state\}

```ts
readonly state: RestoreState;
```

Defined in: [rx-plugin-board/src/restore-machine.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/restore-machine.ts#L27)

---

### targetDbName \{#targetdbname\}

```ts
readonly targetDbName: string | null;
```

Defined in: [rx-plugin-board/src/restore-machine.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/restore-machine.ts#L29)

本次恢复的目标库名：选定归档起携带到切换与已恢复；未开始、失败或取消（目标已清理）为 `null`。
