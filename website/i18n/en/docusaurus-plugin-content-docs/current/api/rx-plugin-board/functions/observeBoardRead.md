# observeBoardRead()

```ts
function observeBoardRead(rx, boardId): Observable<BoardReadState>;
```

Defined in: [rx-plugin-board/src/board-read.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-read.ts#L111)

观察当前板的全部子集合；退订会同时取消所有在途子查询。

## Parameters

| Parameter | Type                                                                | Description             |
| --------- | ------------------------------------------------------------------- | ----------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                               | 已连接的看板实例        |
| `boardId` | `` `${string}-${string}-${string}-${string}-${string}` `` \| `null` | 当前板，未选板时为 null |

## Returns

`Observable`&lt;[`BoardReadState`](/api/rx-plugin-board/type-aliases/BoardReadState.md)&gt;

先发布读取中，再发布完整快照或可判别失败
