# FtsField

Defined in: [rx-adapter-sqlite-core/src/fts5/types.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/fts5/types.ts#L6)

FTS5 字段描述符

## Properties

### isArray \{#isarray\}

```ts
readonly isArray: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/fts5/types.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/fts5/types.ts#L14)

是否为 `StringArrayProperty`：

- `true` → 原表存为 JSON 数组文本，trigger 用 `json_each + group_concat` 子查询展开
- `false` → 普通 `TEXT` 列，trigger 直接读 `NEW.<field>` / `OLD.<field>`

---

### name \{#name\}

```ts
readonly name: string;
```

Defined in: [rx-adapter-sqlite-core/src/fts5/types.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/fts5/types.ts#L8)

字段列名（同时作为 FTS5 列名）
