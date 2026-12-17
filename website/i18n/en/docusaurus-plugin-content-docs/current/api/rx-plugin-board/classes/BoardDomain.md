# BoardDomain

Defined in: [rx-plugin-board/src/board-domain.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L21)

看板领域服务（US-534）：建板 / 建列 / 建任务与改名入口。

## Remarks

创建一律走门面仓储（自动按组追加 `sortOrder`、过 US-027 操作权限判定）；
结构归属规则（`column.board_id` 创建后不可改、任务只可属当前板、任务创建的目标列
必须属于当前板）由本服务入口校验——直连 SQL 与适配器接口是受信维护入口，
只由外键守引用存在性，本服务不承诺在那里拒绝归属改写（US-534 技术笔记）。
每个实例绑定一个 AiaoRx 与一个宿主上下文。

## Constructors

### Constructor

```ts
new BoardDomain(rx, ctx): BoardDomain;
```

Defined in: [rx-plugin-board/src/board-domain.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L22)

#### Parameters

| Parameter | Type                                                                            |
| --------- | ------------------------------------------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                           |
| `ctx`     | () => [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md) |

#### Returns

`BoardDomain`

## Methods

### createBoard() \{#createboard\}

```ts
createBoard(input): Promise<Board>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L28)

建板：标题去首尾空白后必填，描述可选。

#### Parameters

| Parameter            | Type                                               |
| -------------------- | -------------------------------------------------- |
| `input`              | \{ `description?`: `string`; `title`: `string`; \} |
| `input.description?` | `string`                                           |
| `input.title`        | `string`                                           |

#### Returns

`Promise`&lt;[`Board`](/api/rx-plugin-board/classes/Board.md)&gt;

---

### createColumn() \{#createcolumn\}

```ts
createColumn(input): Promise<Column>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L41)

建列：列归属当前板，追加到板内列序末尾。

#### Parameters

| Parameter     | Type                     |
| ------------- | ------------------------ |
| `input`       | \{ `title`: `string`; \} |
| `input.title` | `string`                 |

#### Returns

`Promise`&lt;[`Column`](/api/rx-plugin-board/classes/Column.md)&gt;

---

### createTask() \{#createtask\}

```ts
createTask(input): Promise<Task>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L51)

建任务：目标列必须存在且属于当前板，追加到列尾。

#### Parameters

| Parameter        | Type                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| `input`          | \{ `columnId`: `` `${string}-${string}-${string}-${string}-${string}` ``; `title`: `string`; \} |
| `input.columnId` | `` `${string}-${string}-${string}-${string}-${string}` ``                                       |
| `input.title`    | `string`                                                                                        |

#### Returns

`Promise`&lt;[`Task`](/api/rx-plugin-board/classes/Task.md)&gt;

---

### listTasksOfBoard() \{#listtasksofboard\}

```ts
listTasksOfBoard(boardId): Promise<Task[]>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L121)

当前板全部任务（不分页）。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `boardId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`Task`](/api/rx-plugin-board/classes/Task.md)[]&gt;

---

### requireBoard() \{#requireboard\}

```ts
requireBoard(boardId): Promise<Board>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L92)

当前板是否存在。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `boardId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`Board`](/api/rx-plugin-board/classes/Board.md)&gt;

---

### requireColumnInBoard() \{#requirecolumninboard\}

```ts
requireColumnInBoard(columnId, boardId): Promise<Column>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L101)

列存在且属于指定板（跨板任务归属与跨板移动都在这里拒绝）。

#### Parameters

| Parameter  | Type                                                      |
| ---------- | --------------------------------------------------------- |
| `columnId` | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `boardId`  | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`Column`](/api/rx-plugin-board/classes/Column.md)&gt;

---

### requireTaskInBoard() \{#requiretaskinboard\}

```ts
requireTaskInBoard(taskId, boardId): Promise<Task>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L113)

任务存在且经所属列推导属于指定板。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `boardId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`Task`](/api/rx-plugin-board/classes/Task.md)&gt;

---

### updateBoard() \{#updateboard\}

```ts
updateBoard(boardId, patch): Promise<Board>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L61)

改板标题 / 描述：只写给定字段，不接受归属字段。

#### Parameters

| Parameter            | Type                                                      |
| -------------------- | --------------------------------------------------------- |
| `boardId`            | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `patch`              | \{ `description?`: `string`; `title?`: `string`; \}       |
| `patch.description?` | `string`                                                  |
| `patch.title?`       | `string`                                                  |

#### Returns

`Promise`&lt;[`Board`](/api/rx-plugin-board/classes/Board.md)&gt;

---

### updateColumn() \{#updatecolumn\}

```ts
updateColumn(columnId, patch): Promise<Column>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L78)

改列标题：只写标题，不提供归属字段（`column.board_id` 创建后不可改）。

#### Parameters

| Parameter     | Type                                                      |
| ------------- | --------------------------------------------------------- |
| `columnId`    | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `patch`       | \{ `title`: `string`; \}                                  |
| `patch.title` | `string`                                                  |

#### Returns

`Promise`&lt;[`Column`](/api/rx-plugin-board/classes/Column.md)&gt;

---

### updateTaskTitle() \{#updatetasktitle\}

```ts
updateTaskTitle(taskId, title): Promise<Task>;
```

Defined in: [rx-plugin-board/src/board-domain.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-domain.ts#L85)

内联 / 详情共用：改任务标题，只写标题（US-536 内联编辑只提交标题）。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `title`   | `string`                                                  |

#### Returns

`Promise`&lt;[`Task`](/api/rx-plugin-board/classes/Task.md)&gt;
