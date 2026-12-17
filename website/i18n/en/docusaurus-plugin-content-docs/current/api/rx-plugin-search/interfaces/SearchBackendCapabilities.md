# SearchBackendCapabilities

Defined in: [rx-plugin-search/src/backend/search-backend.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L38)

后端**自我声明**的能力集合。

adapter 能不能用由这里决定，不由名字决定：注册表把 adapter 名映射到后端，
后端声明能力，真实可用性再由 [SearchBackend.assertCapabilities](/api/rx-plugin-search/interfaces/SearchBackend.md#assertcapabilities) 在装载时
对着活连接实测一次。三层都通过才放行。

## Properties

### arrayFields \{#arrayfields\}

```ts
readonly arrayFields: boolean;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L46)

能把数组列展开成可索引文本

---

### containsFallback \{#containsfallback\}

```ts
readonly containsFallback: boolean;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L44)

全表零命中时支持无索引的中缀兜底扫描

---

### fullTextIndex \{#fulltextindex\}

```ts
readonly fullTextIndex: boolean;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L40)

具备可被索引加速的全文匹配（FTS5 虚拟表 / GIN + tsvector）

---

### snippet \{#snippet\}

```ts
readonly snippet: boolean;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L42)

能由存储层直接产出高亮片段（`snippet()` / `ts_headline()`）
