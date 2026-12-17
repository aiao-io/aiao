# ROW_SERIES_COL_OFFSET

```ts
const ROW_SERIES_COL_OFFSET: 1 = 1;
```

Defined in: [rx-model/src/entity-table/vtable/vtable-compat.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/vtable-compat.ts#L15)

VTable rowSeriesNumber 列占据 col=0，数据列从 col=1 开始。
将 VTable 列索引映射到 columns 数组索引时需减此偏移。
