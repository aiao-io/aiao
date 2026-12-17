# HttpNumericConfig

Defined in: [rx-adapter-http/src/http.interface.ts:494](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L494)

六个数值配置，全部可覆盖、全部有默认。

## Properties

### conditionalCacheSize \{#conditionalcachesize\}

```ts
conditionalCacheSize: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:512](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L512)

条件请求响应缓存的条目上限。默认 `256`；仅在 `conditionalRequests` 为 `true` 时生效。

#### Remarks

一页 / 一块各占一个条目，所以上限要按**并发活跃查询的总页数**估，不是按实体数。
取太小会让翻页里最热的首页被反复挤出，退化成没有缓存（不产生错误结果）。

---

### idChunkSize \{#idchunksize\}

```ts
idChunkSize: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:498](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L498)

`findByIds` 单块 id 数。默认 `100`（对标 `SUPABASE_IN_CHUNK_SIZE`）

---

### maxEmptyPages \{#maxemptypages\}

```ts
maxEmptyPages: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:500](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L500)

token 形态下连续空页容忍上限。默认 `3`；`0` = 不容忍空页

---

### maxPages \{#maxpages\}

```ts
maxPages: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:502](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L502)

单次 `fetchMetadata` 总页数上限。默认 `1000`；触顶是**抛错不是截断**

---

### pageSize \{#pagesize\}

```ts
pageSize: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:496](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L496)

单页条数，透传为 handler 的 `ctx.limit`。默认 `1000`（对标 `SUPABASE_PAGE_SIZE`）

---

### requestTimeoutMs \{#requesttimeoutms\}

```ts
requestTimeoutMs: number;
```

Defined in: [rx-adapter-http/src/http.interface.ts:504](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L504)

**单个** HTTP 请求的超时上限（毫秒）。默认 `30000`
