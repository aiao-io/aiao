# resolveKeyboardMove()

```ts
function resolveKeyboardMove(columns, movedId, direction): CardDropTarget | null;
```

Defined in: [rx-plugin-board/src/keyboard.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/keyboard.ts#L84)

Alt + 方向键移动目标：上下越过同列相邻的可见卡片，左右移到相邻列的同一行（相邻空列直接追加）。

## Parameters

| Parameter   | Type                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------ |
| `columns`   | readonly [`BoardKeyboardColumn`](/api/rx-plugin-board/interfaces/BoardKeyboardColumn.md)[] |
| `movedId`   | `` `${string}-${string}-${string}-${string}-${string}` ``                                  |
| `direction` | [`BoardMoveDirection`](/api/rx-plugin-board/type-aliases/BoardMoveDirection.md)            |

## Returns

[`CardDropTarget`](/api/rx-plugin-board/type-aliases/CardDropTarget.md) \| `null`

移动目标；边界、原位或被移动卡片自身不可见（没有「同一行」可言）返回 `null`（调用方零写）

## Remarks

邻居取自完整任务序列（与 `resolveCardDrop` 同一语义），筛选隐藏的兄弟不会被夹在两个邻居之间。
