# FetchRemoteOptions

Defined in: [rx-plugin-storage/src/storage.helpers.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L100)

远程拉取选项。

`fetch()` 通过它把远程 URL 缓存到 OPFS，并把 Blob 同步返回。

## Properties

### mimeType? \{#mimetype\}

```ts
mimeType?: string;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L109)

强制覆盖返回 Blob 的 MIME 类型。

未提供时 fetch 将使用响应的 `Content-Type` 头（自动 strip `; charset=...` 等参数）；
两者都缺失会抛 [StorageMimeTypeMissingError](/api/rx-plugin-storage/classes/StorageMimeTypeMissingError.md)，不做 `application/octet-stream` 兜底。

---

### signal? \{#signal\}

```ts
signal?: AbortSignal;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L111)

透传给底层 fetch 的 AbortSignal；触发时抛 `AbortError`。

---

### url \{#url\}

```ts
url: string;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L102)

远程资源 URL，需返回 2xx；非 2xx 抛 [StorageFetchError](/api/rx-plugin-storage/classes/StorageFetchError.md)。
