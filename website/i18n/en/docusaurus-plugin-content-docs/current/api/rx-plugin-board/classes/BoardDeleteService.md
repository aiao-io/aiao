# BoardDeleteService

Defined in: [rx-plugin-board/src/delete-service.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/delete-service.ts#L58)

删除服务：事务外出清单、确认后事务内复核集合再按子先父后删除（见文件头）。

## Constructors

### Constructor

```ts
new BoardDeleteService(rx, ctx): BoardDeleteService;
```

Defined in: [rx-plugin-board/src/delete-service.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/delete-service.ts#L59)

#### Parameters

| Parameter | Type                                                                            |
| --------- | ------------------------------------------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                           |
| `ctx`     | () => [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md) |

#### Returns

`BoardDeleteService`

## Methods

### executeDelete() \{#executedelete\}

```ts
executeDelete(plan): Promise<void>;
```

Defined in: [rx-plugin-board/src/delete-service.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/delete-service.ts#L164)

事务内复核并执行删除；集合与清单不一致时零写退出（`confirm_stale`）。

#### Parameters

| Parameter | Type                                                            |
| --------- | --------------------------------------------------------------- |
| `plan`    | [`DeletePlan`](/api/rx-plugin-board/type-aliases/DeletePlan.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### planBoardDelete() \{#planboarddelete\}

```ts
planBoardDelete(boardId): Promise<BoardDeletePlan>;
```

Defined in: [rx-plugin-board/src/delete-service.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/delete-service.ts#L119)

板删除清单（事务外读取）。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `boardId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`BoardDeletePlan`](/api/rx-plugin-board/interfaces/BoardDeletePlan.md)&gt;

---

### planColumnDelete() \{#plancolumndelete\}

```ts
planColumnDelete(columnId): Promise<ColumnDeletePlan>;
```

Defined in: [rx-plugin-board/src/delete-service.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/delete-service.ts#L88)

列删除清单（事务外读取）。

#### Parameters

| Parameter  | Type                                                      |
| ---------- | --------------------------------------------------------- |
| `columnId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`ColumnDeletePlan`](/api/rx-plugin-board/interfaces/ColumnDeletePlan.md)&gt;

---

### planTaskDelete() \{#plantaskdelete\}

```ts
planTaskDelete(taskId): Promise<TaskDeletePlan>;
```

Defined in: [rx-plugin-board/src/delete-service.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/delete-service.ts#L65)

任务删除清单（事务外读取，不持有事务）。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`TaskDeletePlan`](/api/rx-plugin-board/interfaces/TaskDeletePlan.md)&gt;
