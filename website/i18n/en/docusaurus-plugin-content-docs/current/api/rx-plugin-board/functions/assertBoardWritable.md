# assertBoardWritable()

```ts
function assertBoardWritable(ctx): void;
```

Defined in: [rx-plugin-board/src/host-context.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/host-context.ts#L24)

恢复中写门禁：全部应用写入口（创建 / 编辑 / 删除 / 移动 / 本列排序 /
撤销重做 / 再次恢复）在领域服务层先过这一关（US-534 AC#10）。

## Parameters

| Parameter | Type                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `ctx`     | [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md) |

## Returns

`void`
