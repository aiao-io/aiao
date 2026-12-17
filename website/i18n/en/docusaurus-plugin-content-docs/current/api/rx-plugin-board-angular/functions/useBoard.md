# useBoard()

```ts
function useBoard(rx, options?): UseBoardReturn;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L175)

看板领域桥：数据 signal + 动作集合。必须在注入上下文中调用（内部 `inject(DestroyRef)`）。

## Parameters

| Parameter  | Type                                                                            | Description                                             |
| ---------- | ------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                           | 已连接的看板 AiaoRx 实例（实体含 board 命名空间五实体） |
| `options?` | [`UseBoardOptions`](/api/rx-plugin-board-angular/interfaces/UseBoardOptions.md) | 本地记录存储（默认 localStorage）                       |

## Returns

[`UseBoardReturn`](/api/rx-plugin-board-angular/interfaces/UseBoardReturn.md)
