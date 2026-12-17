# resolveCardDrop()

```ts
function resolveCardDrop(columns, movedId, x, y): CardDropTarget | null;
```

Defined in: [rx-plugin-board/src/drop-resolution.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/drop-resolution.ts#L47)

指针坐标 → 列首 / 两邻之间 / 列尾 / 空列；原位落点返回 `null`（调用方不发起重排）。

## Parameters

| Parameter | Type                                                                                     |
| --------- | ---------------------------------------------------------------------------------------- |
| `columns` | readonly [`CardDropColumnView`](/api/rx-plugin-board/interfaces/CardDropColumnView.md)[] |
| `movedId` | `` `${string}-${string}-${string}-${string}-${string}` ``                                |
| `x`       | `number`                                                                                 |
| `y`       | `number`                                                                                 |

## Returns

[`CardDropTarget`](/api/rx-plugin-board/type-aliases/CardDropTarget.md) \| `null`

## Remarks

卡片按上下两半判定 before / after；列首空区落在首卡之前，列尾空区（末卡下沿到列体下沿）
落在末卡之后，卡片之间的间隙按 y 距上下两张卡边沿的远近归到 before/after；
空列整区都是「列尾」，落到 `{ kind: 'end' }`。指针不在任何列容器内返回 `null`。
邻居一律取自**完整**任务序列——只拿可见行会把被隐藏的兄弟夹在两个邻居之间，
`reorder()` 复核相邻时以 `staleTarget` 拒绝（US-027 同款边界）。
