# SearchResult

Defined in: packages/rx-plugin-search/dist/types.d.ts:56

单条搜索命中。

## Properties

### collection \{#collection\}

```ts
collection: string;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:60

collection 表名

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:58

命中记录所在实体名（如 `Article`、`Comment`）

---

### id \{#id\}

```ts
id: string;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:62

记录主键（string 化）

---

### matchedField \{#matchedfield\}

```ts
matchedField: string;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:66

命中字段名

---

### rank \{#rank\}

```ts
rank: number;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:64

BM25 rank，值越小越相关

---

### snippet \{#snippet\}

```ts
snippet: string;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:68

从原文截取的可读摘要（无 HTML / Markdown 标记）
