# requireBoardId()

```ts
function requireBoardId(ctx): `${string}-${string}-${string}-${string}-${string}`;
```

Defined in: [rx-plugin-board/src/host-context.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/host-context.ts#L31)

取当前板 id：无板时报 `board_not_found`。

## Parameters

| Parameter | Type                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `ctx`     | [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md) |

## Returns

`` `${string}-${string}-${string}-${string}-${string}` ``
