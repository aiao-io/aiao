# UseBoardReturn

Defined in: [rx-plugin-board-angular/src/use-board.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L78)

[useBoard](/api/rx-plugin-board-angular/functions/useBoard.md) 的返回值：看板状态（signal）与领域动作。

## Properties

### actions \{#actions\}

```ts
readonly actions: UseBoardActions;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L116)

领域动作（全部过核心包服务的写门禁与校验）。

---

### boards \{#boards\}

```ts
readonly boards: Signal<readonly Board[]>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L84)

全部板（创建时间升序、同时刻按 id）。

---

### columns \{#columns\}

```ts
readonly columns: Signal<readonly Column[]>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L90)

当前板的列（板内列序）。

---

### currentBoard \{#currentboard\}

```ts
readonly currentBoard: Signal<Board | null>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L88)

当前板；无板为 `null`。

---

### currentBoardId \{#currentboardid\}

```ts
readonly currentBoardId: Signal<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L86)

当前板 id（本地记录持久化）。

---

### labels \{#labels\}

```ts
readonly labels: Signal<readonly BoardLabel[]>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L94)

当前板的板级标签（创建时间升序、同时刻按 id）。

---

### loading \{#loading\}

```ts
readonly loading: Signal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L100)

首次读取或重试中：板列表与当前板数据都就绪前为 `true`，读取失败即为 `false`。

---

### readError \{#readerror\}

```ts
readonly readError: Signal<string | null>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L102)

读取失败原因；读取正常为 `null`。

---

### redoCount \{#redocount\}

```ts
readonly redoCount: Signal<number>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L108)

redo 栈深度（redo 入口禁用判据）。

---

### restoring \{#restoring\}

```ts
readonly restoring: Signal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L98)

恢复中写门禁（US-534 / US-537）。

---

### retryReads \{#retryreads\}

```ts
readonly retryReads: () => void;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L104)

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

Defined in: [rx-plugin-board-angular/src/use-board.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L80)

板级搜索源（US-539 阶段 B）；宿主未注入上游时为 `null`。

---

### searchUnavailableReason \{#searchunavailablereason\}

```ts
readonly searchUnavailableReason:
  | BoardSearchUnavailableReason
  | null;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L82)

搜索入口不可用时的稳定原因。

---

### selectBoard \{#selectboard\}

```ts
readonly selectBoard: (boardId) => void;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L112)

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

Defined in: [rx-plugin-board-angular/src/use-board.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L114)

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
readonly taskLabels: Signal<ReadonlyMap<string, readonly BoardLabel[]>>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L96)

任务 → 其标签（按标签创建顺序）。

---

### tasks \{#tasks\}

```ts
readonly tasks: Signal<readonly Task[]>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L92)

当前板全部任务（各列库序）。

---

### undoCount \{#undocount\}

```ts
readonly undoCount: Signal<number>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L106)

本次会话可撤销事务数（undo 入口禁用判据）。

---

### writeEvent \{#writeevent\}

```ts
readonly writeEvent: Signal<
  | {
  kind: string;
  reason?: string;
}
  | null>;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L110)

最近一次移动 / 排序写入事件（成功或失败）。
