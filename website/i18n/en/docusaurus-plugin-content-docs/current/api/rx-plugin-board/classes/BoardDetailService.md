# BoardDetailService

Defined in: [rx-plugin-board/src/detail-service.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/detail-service.ts#L52)

详情编辑服务：打开快照、一次保存与即改即存（见文件头）。

## Constructors

### Constructor

```ts
new BoardDetailService(rx, ctx): BoardDetailService;
```

Defined in: [rx-plugin-board/src/detail-service.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/detail-service.ts#L53)

#### Parameters

| Parameter | Type                                                                            |
| --------- | ------------------------------------------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                           |
| `ctx`     | () => [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md) |

#### Returns

`BoardDetailService`

## Methods

### openSnapshot() \{#opensnapshot\}

```ts
openSnapshot(taskId): Promise<TaskDraftSnapshot>;
```

Defined in: [rx-plugin-board/src/detail-service.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/detail-service.ts#L59)

打开详情：读取当前状态作为快照（不持有事务）。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`TaskDraftSnapshot`](/api/rx-plugin-board/interfaces/TaskDraftSnapshot.md)&gt;

---

### saveTaskDraft() \{#savetaskdraft\}

```ts
saveTaskDraft(
   taskId,
   snapshot,
   draft
): Promise<SaveTaskDraftResult>;
```

Defined in: [rx-plugin-board/src/detail-service.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/detail-service.ts#L83)

一次保存 = 一次事务：字段差集 + 标签关联差集原子提交；未改变内容零写。

#### Parameters

| Parameter  | Type                                                                        |
| ---------- | --------------------------------------------------------------------------- |
| `taskId`   | `` `${string}-${string}-${string}-${string}-${string}` ``                   |
| `snapshot` | [`TaskDraftSnapshot`](/api/rx-plugin-board/interfaces/TaskDraftSnapshot.md) |
| `draft`    | [`TaskDraft`](/api/rx-plugin-board/interfaces/TaskDraft.md)                 |

#### Returns

`Promise`&lt;[`SaveTaskDraftResult`](/api/rx-plugin-board/type-aliases/SaveTaskDraftResult.md)&gt;

---

### saveTaskFields() \{#savetaskfields\}

```ts
saveTaskFields(
   taskId,
   base,
   patch
): Promise<SaveTaskDraftResult>;
```

Defined in: [rx-plugin-board/src/detail-service.ts:185](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/detail-service.ts#L185)

即改即存（看板 v2 详情侧栏）：只提交 `patch` 里的字段，一次调用一个事务（一次 undo 反转）。

#### Parameters

| Parameter | Type                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` ``                   |
| `base`    | [`TaskDraftSnapshot`](/api/rx-plugin-board/interfaces/TaskDraftSnapshot.md) |
| `patch`   | [`TaskFieldPatch`](/api/rx-plugin-board/type-aliases/TaskFieldPatch.md)     |

#### Returns

`Promise`&lt;[`SaveTaskDraftResult`](/api/rx-plugin-board/type-aliases/SaveTaskDraftResult.md)&gt;

#### Remarks

`base` 是该字段开始编辑时的快照。提交前重读最新状态：`patch` 涉及的字段已被其它入口
改过则拒绝零写（`task_stale` / `labels_changed`）；未涉及的字段以最新状态为准，
其它字段的外部修改不算冲突。校验、标签同板与事务内复核沿用 [saveTaskDraft](#savetaskdraft)。
