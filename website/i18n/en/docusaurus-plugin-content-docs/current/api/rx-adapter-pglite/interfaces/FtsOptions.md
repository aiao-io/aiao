# FtsOptions

Defined in: [rx-adapter-pglite/src/fts/types.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/fts/types.ts#L68)

FTS DDL 生成选项。

## Properties

### regconfig? \{#regconfig\}

```ts
readonly regconfig?: string;
```

Defined in: [rx-adapter-pglite/src/fts/types.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/fts/types.ts#L73)

PostgreSQL `regconfig`（决定 `to_tsvector` 的语言行为）。
默认 [DEFAULT\_FTS\_REGCONFIG](/api/rx-adapter-pglite/variables/DEFAULT_FTS_REGCONFIG.md)。

---

### schema? \{#schema\}

```ts
readonly schema?: string;
```

Defined in: [rx-adapter-pglite/src/fts/types.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/fts/types.ts#L85)

目标表所在的 schema（= 实体的 `namespace`）。

#### Remarks

适配器把实体建成 `"<namespace>"."<table>"`（见 `getTableNameByMetadata`），
因此 namespace 不是 `public` 时**必须**传：省略则表引用不带限定，由 `search_path`
解析——轻则 42P01「表不存在」，重则把 DDL 打到 public 里另一张同名表上。

省略是合法的，语义就是「按 `search_path` 解析」，适用于调用方自建、且确实在
默认搜索路径上的表。
