# normalizeBoardTitle()

```ts
function normalizeBoardTitle(raw): string | null;
```

Defined in: [rx-plugin-board/src/title.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/title.ts#L9)

去除首尾空白后的合法标题；空串或全空白返回 `null`。

## Parameters

| Parameter | Type      |
| --------- | --------- |
| `raw`     | `unknown` |

## Returns

`string` \| `null`
