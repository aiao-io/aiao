# BoardMoveService

Defined in: [rx-plugin-board/src/move-service.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/move-service.ts#L21)

移动服务（US-535）：跨列移动 / 同列改序 / 拖列。

## Remarks

领域服务先校验源列与目标列存在且同板，再由单卡 `Repository.reorder()` 在一个
事务内只写 `columnId`（存储列 `column_id`）与 `sortOrder`；空列用
`{ group: { columnId } }` 目标。落库失败（`staleTarget` / `notFound` /
`PermissionDeniedError` 等）经 [BoardWriteNotifier](/api/rx-plugin-board/classes/BoardWriteNotifier.md) 发布失败原因并要求
重查已提交数据，同时原样重抛——UI 据此恢复显示，不静默重试。

## Constructors

### Constructor

```ts
new BoardMoveService(
   rx,
   ctx,
   notifier
): BoardMoveService;
```

Defined in: [rx-plugin-board/src/move-service.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/move-service.ts#L22)

#### Parameters

| Parameter  | Type                                                                            |
| ---------- | ------------------------------------------------------------------------------- |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                           |
| `ctx`      | () => [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md) |
| `notifier` | [`BoardWriteNotifier`](/api/rx-plugin-board/classes/BoardWriteNotifier.md)      |

#### Returns

`BoardMoveService`

## Methods

### moveColumn() \{#movecolumn\}

```ts
moveColumn(columnId, target): Promise<void>;
```

Defined in: [rx-plugin-board/src/move-service.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/move-service.ts#L54)

拖列：板内列序重排（`boardId` 分组排序域）。

#### Parameters

| Parameter       | Type                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columnId`      | `` `${string}-${string}-${string}-${string}-${string}` ``                                                                                                           |
| `target`        | \{ `nextId`: `` `${string}-${string}-${string}-${string}-${string}` `` \| `null`; `prevId`: `` `${string}-${string}-${string}-${string}-${string}` `` \| `null`; \} |
| `target.nextId` | `` `${string}-${string}-${string}-${string}-${string}` `` \| `null`                                                                                                 |
| `target.prevId` | `` `${string}-${string}-${string}-${string}-${string}` `` \| `null`                                                                                                 |

#### Returns

`Promise`&lt;`void`&gt;

---

### moveTask() \{#movetask\}

```ts
moveTask(taskId, target): Promise<void>;
```

Defined in: [rx-plugin-board/src/move-service.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/move-service.ts#L29)

单卡移动：目标来自 [resolveCardDrop](/api/rx-plugin-board/functions/resolveCardDrop.md) 的同一份换算表。

#### Parameters

| Parameter | Type                                                                    |
| --------- | ----------------------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` ``               |
| `target`  | [`CardDropTarget`](/api/rx-plugin-board/type-aliases/CardDropTarget.md) |

#### Returns

`Promise`&lt;`void`&gt;
