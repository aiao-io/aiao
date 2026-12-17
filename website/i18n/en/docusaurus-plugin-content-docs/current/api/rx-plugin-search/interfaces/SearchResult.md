# SearchResult

Defined in: [rx-plugin-search/src/types.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L60)

单条搜索命中。

## Properties

### collection \{#collection\}

```ts
collection: string;
```

Defined in: [rx-plugin-search/src/types.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L64)

collection 表名

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx-plugin-search/src/types.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L62)

命中记录所在实体名（如 `Article`、`Comment`）

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-plugin-search/src/types.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L66)

记录主键（string 化）

---

### matchedField \{#matchedfield\}

```ts
matchedField: string;
```

Defined in: [rx-plugin-search/src/types.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L70)

命中字段名

---

### rank \{#rank\}

```ts
rank: number;
```

Defined in: [rx-plugin-search/src/types.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L68)

BM25 rank，值越小越相关

---

### snippet \{#snippet\}

```ts
snippet: string;
```

Defined in: [rx-plugin-search/src/types.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L72)

从原文截取的可读摘要（无 HTML / Markdown 标记）
