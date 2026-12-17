# BoardShellState

Defined in: [rx-plugin-board/src/board-shell.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L47)

外壳状态快照：外壳组件只渲染它。

## Properties

### canSeed \{#canseed\}

```ts
readonly canSeed: boolean;
```

Defined in: [rx-plugin-board/src/board-shell.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L59)

宿主提供了演示数据：显示「装载演示数据 / 重置为演示数据」。

---

### confirm \{#confirm\}

```ts
readonly confirm: BoardShellConfirm | null;
```

Defined in: [rx-plugin-board/src/board-shell.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L55)

待确认的操作；`null` 表示没有确认对话框。

---

### error \{#error\}

```ts
readonly error: string | null;
```

Defined in: [rx-plugin-board/src/board-shell.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L53)

最近一次失败的说明（启动页与看板页都显示）；成功打开新库后清除。

---

### phase \{#phase\}

```ts
readonly phase: BoardShellPhase;
```

Defined in: [rx-plugin-board/src/board-shell.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L49)

当前阶段：组件据此切换启动页 / 准备中 / 恢复中 / 看板。

---

### restore \{#restore\}

```ts
readonly restore: RestoreSnapshot;
```

Defined in: [rx-plugin-board/src/board-shell.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L57)

本页发起的恢复流程快照；重载后按待切换记录重建为「切换中」。

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx | null;
```

Defined in: [rx-plugin-board/src/board-shell.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L51)

当前打开的看板实例；只在 `board` 阶段交给看板视图。
