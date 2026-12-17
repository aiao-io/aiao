# FtsArrayKind

```ts
type FtsArrayKind = 'text[]' | 'jsonb';
```

Defined in: [rx-adapter-pglite/src/fts/types.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/fts/types.ts#L18)

数组列的**物理**存储形态。

适配器对 `PropertyType.stringArray` 生成的是原生 `text[]`
（见 `aiaoRxColumnTypeToPGliteType`），因此默认值就是 `'text[]'`。
只有调用方自己把列建成 JSONB 时才需要显式指定 `'jsonb'`（PGL-007）。
