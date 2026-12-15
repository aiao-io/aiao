# resolveColumnDrop

```ts
const resolveColumnDrop: (
  columns,
  columnIds,
  movedId,
  x
) => {
  nextId: UUID | null;
  prevId: UUID | null;
} | null;
```

Defined in: packages/rx-plugin-board/dist/drop-resolution.d.ts:86

列头横向拖动 → 前后两邻；原位返回 `null`。列序以板内完整序列换算。

## Parameters

| Parameter   | Type                                                                             |
| ----------- | -------------------------------------------------------------------------------- |
| `columns`   | readonly [`ColumnDropView`](/api/rx-plugin-board/interfaces/ColumnDropView.md)[] |
| `columnIds` | readonly [`UUID`](/api/rx/type-aliases/UUID.md)[]                                |
| `movedId`   | [`UUID`](/api/rx/type-aliases/UUID.md)                                           |
| `x`         | `number`                                                                         |

## Returns

\| \{
`nextId`: [`UUID`](/api/rx/type-aliases/UUID.md) \| `null`;
`prevId`: [`UUID`](/api/rx/type-aliases/UUID.md) \| `null`;
\}
\| `null`
