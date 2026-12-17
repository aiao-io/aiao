# PG_MAX_PARAMS

```ts
const PG_MAX_PARAMS: 65535 = 65535;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:206](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L206)

PostgreSQL 协议单次查询最大参数数量（int16）。
按列数将大批量数据切片，避免 INSERT ... VALUES (...) 超限。
