# computeTooltipPosition()

```ts
function computeTooltipPosition(
  container,
  rect
): {
  x: number;
  y: number;
} | null;
```

Defined in: [rx-model/src/entity-table/vtable/table-tooltip.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-tooltip.ts#L11)

计算 tooltip 在页面上的绝对位置

## Parameters

| Parameter   | Type                                                        | Description                                    |
| ----------- | ----------------------------------------------------------- | ---------------------------------------------- |
| `container` | `HTMLElement` \| `null` \| `undefined`                      | tooltip 所在容器元素                           |
| `rect`      | `Record`&lt;`string`, `number`&gt; \| `null` \| `undefined` | 单元格矩形信息（x/left、y/top、height/bottom） |

## Returns

\| \{
`x`: `number`;
`y`: `number`;
\}
\| `null`

页面坐标（位于单元格下方）；容器、矩形或位置信息缺失时返回 null
