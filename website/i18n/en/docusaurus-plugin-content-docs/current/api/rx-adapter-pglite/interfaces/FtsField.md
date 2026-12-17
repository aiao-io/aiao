# FtsField

Defined in: [rx-adapter-pglite/src/fts/types.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/fts/types.ts#L27)

## Properties

### arrayKind? \{#arraykind\}

```ts
readonly arrayKind?: FtsArrayKind;
```

Defined in: [rx-adapter-pglite/src/fts/types.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/fts/types.ts#L43)

数组列的物理形态，仅在 `isArray === true` 时有意义。

默认 [DEFAULT\_FTS\_ARRAY\_KIND](/api/rx-adapter-pglite/variables/DEFAULT_FTS_ARRAY_KIND.md)（`'text[]'`）—— 与适配器
对 `PropertyType.stringArray` 的建表映射一致。此前无条件按 JSONB 生成
`jsonb_array_elements_text(NEW.<col>)`，在适配器**自己建的表**上是 42883（PGL-007）。

---

### isArray \{#isarray\}

```ts
readonly isArray: boolean;
```

Defined in: [rx-adapter-pglite/src/fts/types.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/fts/types.ts#L35)

是否为 `StringArrayProperty`：

- `true` → 数组列，trigger 按 [FtsField.arrayKind](#arraykind) 展开成空格分隔文本
- `false` → 普通 `TEXT` 列，trigger 直接读 `NEW.<field>`

---

### name \{#name\}

```ts
readonly name: string;
```

Defined in: [rx-adapter-pglite/src/fts/types.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/fts/types.ts#L29)

字段列名（必须与原表列名一致）
