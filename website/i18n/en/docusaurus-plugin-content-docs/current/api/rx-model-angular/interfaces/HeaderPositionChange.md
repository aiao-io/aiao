# HeaderPositionChange

Defined in: packages/rx-model/dist/entity-table/vtable/table-row-move.d.ts:28

VTable `change_header_position` 事件参数中本模块用到的部分

## Properties

### movingColumnOrRow? \{#movingcolumnorrow\}

```ts
readonly movingColumnOrRow?: "row" | "column";
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-row-move.d.ts:40

拖动的是行还是列

---

### source \{#source\}

```ts
readonly source: object;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-row-move.d.ts:30

拖动起点

#### col

```ts
readonly col: number;
```

#### row

```ts
readonly row: number;
```

---

### target \{#target\}

```ts
readonly target: object;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-row-move.d.ts:35

放下后的位置

#### col

```ts
readonly col: number;
```

#### row

```ts
readonly row: number;
```
