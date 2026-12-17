# nextGridFocus()

```ts
function nextGridFocus(columns, currentId, direction): `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: [rx-plugin-board/src/keyboard.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/keyboard.ts#L47)

焦点移动目标：上下在同列移动、到边界停住；左右跳到最近的非空列同一行（短列取末张）。

## Parameters

| Parameter   | Type                                                                               |
| ----------- | ---------------------------------------------------------------------------------- |
| `columns`   | readonly [`BoardGridColumn`](/api/rx-plugin-board/interfaces/BoardGridColumn.md)[] |
| `currentId` | `` `${string}-${string}-${string}-${string}-${string}` ``                          |
| `direction` | [`BoardGridDirection`](/api/rx-plugin-board/type-aliases/BoardGridDirection.md)    |

## Returns

`` `${string}-${string}-${string}-${string}-${string}` `` \| `null`

目标卡片 id；没有目标（边界或未知卡片）返回 `null`
