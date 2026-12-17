# ResolveScopeInput

Defined in: [rx-plugin-search/src/core/scope-resolver.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/scope-resolver.ts#L13)

解析参与聚合的 collection 范围。

优先级（自上而下，逐级求交集）：

1. `candidates`：拥有 `searchable` 字段（已通过 schema 校验）的 collection 名集合
2. `excludedCollections`：插件级全局排除（[SearchPluginOptions.excludedCollections](/api/rx-plugin-search/interfaces/SearchPluginOptions.md#excludedcollections)）
3. `requested`：单次调用 [SearchOptions.collections](/api/rx-plugin-search/interfaces/SearchOptions.md#collections) 显式 allowlist；未传时等价 1∩2

该函数为纯逻辑（无副作用、无 DB 访问），便于单测覆盖与运行时复用。

## Properties

### candidates \{#candidates\}

```ts
readonly candidates: readonly string[];
```

Defined in: [rx-plugin-search/src/core/scope-resolver.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/scope-resolver.ts#L14)

---

### excludedCollections? \{#excludedcollections\}

```ts
readonly excludedCollections?: readonly string[];
```

Defined in: [rx-plugin-search/src/core/scope-resolver.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/scope-resolver.ts#L15)

---

### requested? \{#requested\}

```ts
readonly requested?: readonly string[];
```

Defined in: [rx-plugin-search/src/core/scope-resolver.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/scope-resolver.ts#L16)
