# UseBoardReturn

Defined in: [rx-plugin-board-react/src/use-board.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L77)

[useBoard](/api/rx-plugin-board-react/functions/useBoard.md) 的返回值：看板状态（React state）与领域动作。

## Properties

### actions \{#actions\}

```ts
readonly actions: UseBoardActions;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L115)

领域动作（首帧即完整，同一 `rx` 实例内引用稳定）。

---

### boards \{#boards\}

```ts
readonly boards: readonly Board[];
```

Defined in: [rx-plugin-board-react/src/use-board.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L83)

全部板（创建时间升序、同时刻按 id）。

---

### columns \{#columns\}

```ts
readonly columns: readonly Column[];
```

Defined in: [rx-plugin-board-react/src/use-board.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L89)

当前板的列（板内列序）。

---

### currentBoard \{#currentboard\}

```ts
readonly currentBoard: Board | null;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L87)

当前板；无板为 `null`。

---

### currentBoardId \{#currentboardid\}

```ts
readonly currentBoardId: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L85)

当前板 id（本地记录持久化）。

---

### labels \{#labels\}

```ts
readonly labels: readonly BoardLabel[];
```

Defined in: [rx-plugin-board-react/src/use-board.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L93)

当前板的板级标签（创建时间升序、同时刻按 id）。

---

### loading \{#loading\}

```ts
readonly loading: boolean;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L99)

首次读取或重试中：板列表与当前板数据都就绪前为 `true`，读取失败即为 `false`。

---

### readError \{#readerror\}

```ts
readonly readError: string | null;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L101)

读取失败原因；读取正常为 `null`。

---

### redoCount \{#redocount\}

```ts
readonly redoCount: number;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L107)

redo 栈深度（redo 入口禁用判据）。

---

### restoring \{#restoring\}

```ts
readonly restoring: boolean;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L97)

恢复中写门禁（US-534 / US-537）。

---

### retryReads \{#retryreads\}

```ts
readonly retryReads: () => void;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L103)

清除读取失败并重建全部读取订阅。

#### Returns

`void`

---

### searchSource \{#searchsource\}

```ts
readonly searchSource:
  | BoardSearchSource
  | null;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L79)

板级搜索源（US-539 阶段 B）；宿主未注入上游时为 `null`，注入后随上游重建。

---

### searchUnavailableReason \{#searchunavailablereason\}

```ts
readonly searchUnavailableReason:
  | BoardSearchUnavailableReason
  | null;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L81)

搜索入口不可用时的稳定原因。

---

### selectBoard \{#selectboard\}

```ts
readonly selectBoard: (boardId) => void;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L111)

切板：写本地记录并切换数据流。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `boardId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`void`

---

### setRestoring \{#setrestoring\}

```ts
readonly setRestoring: (value) => void;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L113)

进入 / 退出恢复中（恢复编排由宿主驱动，本绑定只持状态）。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `boolean` |

#### Returns

`void`

---

### taskLabels \{#tasklabels\}

```ts
readonly taskLabels: ReadonlyMap<string, readonly BoardLabel[]>;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L95)

任务 → 其标签（按标签创建顺序）。

---

### tasks \{#tasks\}

```ts
readonly tasks: readonly Task[];
```

Defined in: [rx-plugin-board-react/src/use-board.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L91)

当前板全部任务（各列库序）。

---

### undoCount \{#undocount\}

```ts
readonly undoCount: number;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L105)

本次会话可撤销事务数（undo 入口禁用判据）。

---

### writeEvent \{#writeevent\}

```ts
readonly writeEvent:
  | {
  kind: string;
  reason?: string;
}
  | null;
```

Defined in: [rx-plugin-board-react/src/use-board.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/use-board.ts#L109)

最近一次移动 / 排序写入事件（成功或失败）。
