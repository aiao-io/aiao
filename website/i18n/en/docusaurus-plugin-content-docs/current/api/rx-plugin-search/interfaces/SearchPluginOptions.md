# SearchPluginOptions

Defined in: [rx-plugin-search/src/types.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L29)

`aiaoRxPluginSearch(options)` 的初始化选项。

## Properties

### debounce? \{#debounce\}

```ts
debounce?: number;
```

Defined in: [rx-plugin-search/src/types.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L31)

全局默认防抖（ms）；默认 300，被 [SearchOptions.debounce](/api/rx-plugin-search/interfaces/SearchOptions.md#debounce) 覆盖

---

### excludedCollections? \{#excludedcollections\}

```ts
excludedCollections?: readonly string[];
```

Defined in: [rx-plugin-search/src/types.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L37)

启用插件后全局排除的 collection 名称（即使字段标记 searchable 也不参与索引/查询）

---

### pageSize? \{#pagesize\}

```ts
pageSize?: number;
```

Defined in: [rx-plugin-search/src/types.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L33)

全局默认页大小；默认 50，被 [SearchOptions.pageSize](/api/rx-plugin-search/interfaces/SearchOptions.md#pagesize) 覆盖

---

### snippetLength? \{#snippetlength\}

```ts
snippetLength?: number;
```

Defined in: [rx-plugin-search/src/types.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L35)

全局默认 snippet 长度；默认 120，被 [SearchOptions.snippetLength](/api/rx-plugin-search/interfaces/SearchOptions.md#snippetlength) 覆盖
