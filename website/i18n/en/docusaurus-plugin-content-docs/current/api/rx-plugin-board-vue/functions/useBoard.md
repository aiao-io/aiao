# useBoard()

```ts
function useBoard(rx, options?): UseBoardReturn;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L163)

看板领域桥：Vue ref + 动作集合。组件卸载（或作用域释放）时自动清理订阅。

## Parameters

| Parameter  | Type                                                                        | Description                                                         |
| ---------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                       | 已连接的看板 AiaoRx 实例（实体含 board 命名空间五实体，需历史插件） |
| `options?` | [`UseBoardOptions`](/api/rx-plugin-board-vue/interfaces/UseBoardOptions.md) | 本地记录存储（默认 localStorage）                                   |

## Returns

[`UseBoardReturn`](/api/rx-plugin-board-vue/interfaces/UseBoardReturn.md)

## Throws

Error 不在 `setup()` 或活动的 `effectScope()` 里调用（订阅与通知器将无人释放）
