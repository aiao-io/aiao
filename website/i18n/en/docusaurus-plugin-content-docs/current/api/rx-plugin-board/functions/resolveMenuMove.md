# resolveMenuMove()

```ts
function resolveMenuMove(columns, movedId, targetColumnId, position): CardDropTarget | null;
```

Defined in: [rx-plugin-board/src/drop-resolution.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/drop-resolution.ts#L151)

菜单式移动目标（US-539 AC#6 键盘等价路径）：目标列内插入下标 → between 目标。

## Parameters

| Parameter        | Type                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `columns`        | readonly [`MenuMoveColumnView`](/api/rx-plugin-board/interfaces/MenuMoveColumnView.md)[] |
| `movedId`        | `` `${string}-${string}-${string}-${string}-${string}` ``                                |
| `targetColumnId` | `` `${string}-${string}-${string}-${string}-${string}` ``                                |
| `position`       | `number`                                                                                 |

## Returns

[`CardDropTarget`](/api/rx-plugin-board/type-aliases/CardDropTarget.md) \| `null`

## Remarks

`position` 是「去掉被拖行后的目标列序列」里的插入下标（0 = 列首，长度 = 列尾）；
与原位一致时返回 `null`（调用方零写），目标列不存在时返回 `null`。
与 [resolveCardDrop](/api/rx-plugin-board/functions/resolveCardDrop.md) 共用同一份邻居语义：完整序列取邻居，不把可见行当全部。
