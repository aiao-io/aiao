# UseSearchReturn

Defined in: [rx-plugin-search-vue/src/use-search.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L72)

[useSearch](/api/rx-plugin-search-vue/functions/useSearch.md) 返回值。

## Properties

### clear \{#clear\}

```ts
clear: () => void;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L93)

清空查询并回到 idle

#### Returns

`void`

---

### error \{#error\}

```ts
error: Readonly<Ref<SearchExecutionError | undefined>>;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L87)

最近一次执行错误（只读）。

---

### hasMore \{#hasmore\}

```ts
hasMore: Readonly<Ref<boolean>>;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L89)

是否还有下一页（只读）。

---

### loadMore \{#loadmore\}

```ts
loadMore: () => Promise<void>;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L91)

加载下一页；无更多时 no-op

#### Returns

`Promise`&lt;`void`&gt;

---

### query \{#query\}

```ts
query: Ref<string>;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L74)

可读写查询词；支持 `v-model` 与直接赋值。这是**唯一**可写的输出。

---

### results \{#results\}

```ts
results: Readonly<Ref<readonly SearchResult[]>>;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L83)

当前结果。

#### Remarks

SRCHV-003：四个由 handle 驱动的输出一律只读。早先原样返回内部可写 `Ref`，
调用方能把 `idle` 伪造成 `error`，在下一次 Observable emission 之前
UI 与真实句柄永久分叉。Angular 用只读 `Signal`、React 只返回值，此处对齐。

---

### retry \{#retry\}

```ts
retry: () => void;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L95)

在 error 状态下以最后一次查询词重试

#### Returns

`void`

---

### state \{#state\}

```ts
state: Readonly<Ref<SearchState>>;
```

Defined in: [rx-plugin-search-vue/src/use-search.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-vue/src/use-search.ts#L85)

当前状态（只读，见 [UseSearchReturn.results](#results)）。
