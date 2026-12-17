# UseBoardReturn

Defined in: [rx-plugin-board-vue/src/use-board.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L74)

[useBoard](/api/rx-plugin-board-vue/functions/useBoard.md) 的返回值：看板状态（只读 ref）与领域动作。

## Properties

### actions \{#actions\}

```ts
readonly actions: UseBoardActions;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L112)

领域动作（setup 期同步就绪，全部过核心包服务的写门禁与校验）。

---

### boards \{#boards\}

```ts
readonly boards: Ref<readonly Board[]>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L80)

全部板（创建时间升序、同时刻按 id）。

---

### columns \{#columns\}

```ts
readonly columns: Ref<readonly Column[]>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L86)

当前板的列（板内列序）。

---

### currentBoard \{#currentboard\}

```ts
readonly currentBoard: Ref<Board | null>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L84)

当前板；无板为 `null`。

---

### currentBoardId \{#currentboardid\}

```ts
readonly currentBoardId: Ref<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L82)

当前板 id（本地记录持久化）。

---

### labels \{#labels\}

```ts
readonly labels: Ref<readonly BoardLabel[]>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L90)

当前板的板级标签（创建时间升序、同时刻按 id）。

---

### loading \{#loading\}

```ts
readonly loading: Ref<boolean>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L96)

首次读取或重试中：板列表与当前板数据都就绪前为 `true`，读取失败即为 `false`。

---

### readError \{#readerror\}

```ts
readonly readError: Ref<string | null>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L98)

读取失败原因；读取正常为 `null`。

---

### redoCount \{#redocount\}

```ts
readonly redoCount: Ref<number>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L104)

redo 栈深度（redo 入口禁用判据）。

---

### restoring \{#restoring\}

```ts
readonly restoring: Ref<boolean>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L94)

恢复中写门禁（US-534 / US-537）。

---

### retryReads \{#retryreads\}

```ts
readonly retryReads: () => void;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L100)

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

Defined in: [rx-plugin-board-vue/src/use-board.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L76)

板级搜索源（US-539 阶段 B）；宿主未注入上游时为 `null`。

---

### searchUnavailableReason \{#searchunavailablereason\}

```ts
readonly searchUnavailableReason:
  | BoardSearchUnavailableReason
  | null;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L78)

搜索入口不可用时的稳定原因。

---

### selectBoard \{#selectboard\}

```ts
readonly selectBoard: (boardId) => void;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L108)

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

Defined in: [rx-plugin-board-vue/src/use-board.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L110)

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
readonly taskLabels: Ref<ReadonlyMap<string, readonly BoardLabel[]>>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L92)

任务 → 其标签（按标签创建顺序）。

---

### tasks \{#tasks\}

```ts
readonly tasks: Ref<readonly Task[]>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L88)

当前板全部任务（各列库序）。

---

### undoCount \{#undocount\}

```ts
readonly undoCount: Ref<number>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L102)

本次会话可撤销事务数（undo 入口禁用判据）。

---

### writeEvent \{#writeevent\}

```ts
readonly writeEvent: Ref<
  | {
  kind: string;
  reason?: string;
}
  | null>;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L106)

最近一次移动 / 排序写入事件（成功或失败）。
