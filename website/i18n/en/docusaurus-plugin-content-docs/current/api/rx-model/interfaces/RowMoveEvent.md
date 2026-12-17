# RowMoveEvent

Defined in: [rx-model/src/entity-table/vtable/table-row-move.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-row-move.ts#L18)

单行拖放的结果：被拖行与它落点前后的邻居

## Remarks

形状对齐 `Repository.reorder(id, { prevId, nextId })`；落到首部时 `prevId` 为 `null`，
落到尾部时 `nextId` 为 `null`。只描述表格里看到的位置，是否允许落库由调用方决定。

## Properties

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-model/src/entity-table/vtable/table-row-move.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-row-move.ts#L20)

被拖动行的主键

---

### nextId \{#nextid\}

```ts
readonly nextId: string | null;
```

Defined in: [rx-model/src/entity-table/vtable/table-row-move.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-row-move.ts#L24)

落点之后那一行的主键；落到尾部为 `null`

---

### prevId \{#previd\}

```ts
readonly prevId: string | null;
```

Defined in: [rx-model/src/entity-table/vtable/table-row-move.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-row-move.ts#L22)

落点之前那一行的主键；落到首部为 `null`
