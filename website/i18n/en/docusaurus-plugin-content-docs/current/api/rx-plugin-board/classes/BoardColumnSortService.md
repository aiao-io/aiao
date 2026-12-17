# BoardColumnSortService

Defined in: [rx-plugin-board/src/column-sort-service.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/column-sort-service.ts#L66)

本列排序（US-535）：列菜单「按截止日排序」「按标题排序」的一次性重排。

## Remarks

不是持久排序模式：之后新建的任务仍追加到列尾，拖拽照常生效。
门面 `Repository.reorder()` 自行开启事务，executor 的 `IRepository` 没有 `reorder()`；
在外层事务里等待门面会排队等待自身而永久挂起——所以本服务走 executor 事务：
重读整列 → 校验键 → 算目标顺序 → 生成整列新键 → 只写 `sortOrder`。
只支持本地完整版本化主端：remote-only / QueryCache 在写入前拒绝
（引擎 `Repository` 的同款判据，本地只有序列子集时拿它算键会与远端不一致）。

## Constructors

### Constructor

```ts
new BoardColumnSortService(
   rx,
   ctx,
   notifier
): BoardColumnSortService;
```

Defined in: [rx-plugin-board/src/column-sort-service.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/column-sort-service.ts#L67)

#### Parameters

| Parameter  | Type                                                                            |
| ---------- | ------------------------------------------------------------------------------- |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                           |
| `ctx`      | () => [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md) |
| `notifier` | [`BoardWriteNotifier`](/api/rx-plugin-board/classes/BoardWriteNotifier.md)      |

#### Returns

`BoardColumnSortService`

## Methods

### sortColumn() \{#sortcolumn\}

```ts
sortColumn(columnId, mode): Promise<ColumnSortResult>;
```

Defined in: [rx-plugin-board/src/column-sort-service.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/column-sort-service.ts#L73)

#### Parameters

| Parameter  | Type                                                                    |
| ---------- | ----------------------------------------------------------------------- |
| `columnId` | `` `${string}-${string}-${string}-${string}-${string}` ``               |
| `mode`     | [`ColumnSortMode`](/api/rx-plugin-board/type-aliases/ColumnSortMode.md) |

#### Returns

`Promise`&lt;[`ColumnSortResult`](/api/rx-plugin-board/interfaces/ColumnSortResult.md)&gt;
