# BoardSearchSourceOptions

Defined in: [rx-plugin-board/src/search/board-search-source.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L46)

板级搜索源的可选参数（防抖、板内页大小、变更重查合并窗口）。

## Properties

### debounceMs? \{#debouncems\}

```ts
readonly debounceMs?: number;
```

Defined in: [rx-plugin-board/src/search/board-search-source.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L48)

查询防抖（默认沿用引擎 300ms）。

---

### pageSize? \{#pagesize\}

```ts
readonly pageSize?: number;
```

Defined in: [rx-plugin-board/src/search/board-search-source.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L50)

板内页大小（固定，三端对拍同值）。

---

### refreshAuditMs? \{#refreshauditms\}

```ts
readonly refreshAuditMs?: number;
```

Defined in: [rx-plugin-board/src/search/board-search-source.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L52)

变更重查合并窗口（默认沿用引擎 80ms）。
