# dropIndicatorAnchor()

```ts
function dropIndicatorAnchor(
  target,
  visibleIds
): {
  mode: 'before' | 'after';
  taskId: `${string}-${string}-${string}-${string}-${string}`;
} | null;
```

Defined in: [rx-plugin-board/src/drop-resolution.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/drop-resolution.ts#L121)

落点反馈的可见锚点：插入线画在可见的前邻居之后，前邻居被筛掉时画在可见的后邻居之前；
两侧都不可见或空列追加返回 `null`（调用方退回整列高亮）。

## Parameters

| Parameter    | Type                                                                    | Description             |
| ------------ | ----------------------------------------------------------------------- | ----------------------- |
| `target`     | [`CardDropTarget`](/api/rx-plugin-board/type-aliases/CardDropTarget.md) | -                       |
| `visibleIds` | readonly `` `${string}-${string}-${string}-${string}-${string}` ``[]    | 目标列当前可见的卡片 id |

## Returns

\| \{
`mode`: `"before"` \| `"after"`;
`taskId`: `` `${string}-${string}-${string}-${string}-${string}` ``;
\}
\| `null`

## Remarks

落点邻居取自完整序列（隐藏的兄弟不被夹在两个邻居之间），反馈却只能画在看得见的卡片上——
没有筛选时结果与「前邻居之后 / 列首画在后邻居之前」一致。
