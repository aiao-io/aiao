# reorderTargetForMove()

```ts
function reorderTargetForMove<Id>(ids, fromIndex, toIndex): ReorderBetween<Id> | null;
```

Defined in: [rx/src/sortable/sortable.utils.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.utils.ts#L109)

把「第 `fromIndex` 行拖到第 `toIndex` 行」换算成 `Repository.reorder()` 的邻居目标

## Type Parameters

| Type Parameter                      | Description  |
| ----------------------------------- | ------------ |
| <a id="type-parameter-id"></a> `Id` | 实体主键类型 |

## Parameters

| Parameter   | Type            | Description                                      |
| ----------- | --------------- | ------------------------------------------------ |
| `ids`       | readonly `Id`[] | 拖放前当前排序域的 id 序列（与界面显示顺序一致） |
| `fromIndex` | `number`        | 被拖动行在 `ids` 里的下标                        |
| `toIndex`   | `number`        | 被拖动行放下后的最终下标                         |

## Returns

[`ReorderBetween`](/api/rx/interfaces/ReorderBetween.md)&lt;`Id`&gt; \| `null`

落点前后的邻居；原位放下（`fromIndex === toIndex`）返回 `null`，调用方不应发起重排

## Throws

RangeError 下标不是 `ids` 的合法整数下标，或序列不足两行

## Remarks

三端 todo 页与 `EntityList` 共用这一份换算：下移时落点前后是原 `toIndex` / `toIndex + 1` 行，
上移时是原 `toIndex - 1` / `toIndex` 行；首尾一侧为 `null`。

## Example

```typescript
const target = reorderTargetForMove(
  rows.map(row => row.id),
  from,
  to
);
if (target) await repository.reorder(rows[from].id, target);
```
