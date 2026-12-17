# FixedRowDragState

Defined in: [utils/src/@browser/fixed-row-drag.ts:2](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L2)

拖拽中的落点状态：从第 `fromIndex` 行拖起，当前悬停在第 `overIndex` 行。

## Properties

### fromIndex \{#fromindex\}

```ts
fromIndex: number;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:4](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L4)

被拖行在列表中的下标

---

### overIndex \{#overindex\}

```ts
overIndex: number;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L6)

指针当前对应的落点下标，已钳在 `[0, rowCount - 1]`
