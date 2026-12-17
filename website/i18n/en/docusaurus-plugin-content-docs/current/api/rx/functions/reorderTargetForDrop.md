# reorderTargetForDrop()

```ts
function reorderTargetForDrop<Id>(groupIds, movedId, targetId, position): ReorderBetween<Id> | null;
```

Defined in: [rx/src/sortable/sortable.utils.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.utils.ts#L146)

把「放到目标行的上方 / 下方」换算成 `Repository.reorder()` 的邻居目标

## Type Parameters

| Type Parameter                      | Description  |
| ----------------------------------- | ------------ |
| <a id="type-parameter-id"></a> `Id` | 实体主键类型 |

## Parameters

| Parameter  | Type                    | Description                                                                                       |
| ---------- | ----------------------- | ------------------------------------------------------------------------------------------------- |
| `groupIds` | readonly `Id`[]         | 目标行所在组的**完整**序列（与库里的手动顺序一致、id 无重复，含界面上被过滤或不在渲染窗口内的行） |
| `movedId`  | `Id`                    | 被拖动行的 id；跨组放置时不在 `groupIds` 里                                                       |
| `targetId` | `Id`                    | 落点所在的目标行 id                                                                               |
| `position` | `"before"` \| `"after"` | 放在目标行的上方（`before`）还是下方（`after`）                                                   |

## Returns

[`ReorderBetween`](/api/rx/interfaces/ReorderBetween.md)&lt;`Id`&gt; \| `null`

落点前后的邻居，至少一侧是 `targetId`；被拖行已在该位置时返回 `null`，调用方不应发起重排

## Throws

RangeError `movedId` 与 `targetId` 相同，或 `targetId` 不在 `groupIds` 里

## Remarks

与 [reorderTargetForMove](/api/rx/functions/reorderTargetForMove.md) 的分工：那一个回答「同一序列里第 from 行拖到第 to 行」，
适合平铺列表；这一个回答「放到某一行旁边」，被拖行可以来自别的组，树页面的跨父放置只能这样表达。

邻居一律取自 `groupIds` 去掉被拖行之后的序列。只拿界面上可见的行会把被隐藏的兄弟夹在两个邻居之间，
`reorder()` 复核相邻时以 `staleTarget` 拒绝。

## Example

```typescript
const target = reorderTargetForDrop(siblingIds, draggedId, overId, 'after');
if (target) await repository.reorder(draggedId, target);
```
