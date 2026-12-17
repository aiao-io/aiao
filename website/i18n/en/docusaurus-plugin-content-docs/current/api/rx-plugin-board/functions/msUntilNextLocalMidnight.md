# msUntilNextLocalMidnight()

```ts
function msUntilNextLocalMidnight(now): number;
```

Defined in: [rx-plugin-board/src/due-status.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/due-status.ts#L36)

距下一个本地午夜的毫秒数，至少 1 秒（跨午夜重新计算派生状态用）。

## Parameters

| Parameter | Type   |
| --------- | ------ |
| `now`     | `Date` |

## Returns

`number`
