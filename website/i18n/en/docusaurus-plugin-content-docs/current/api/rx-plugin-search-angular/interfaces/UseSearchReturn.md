# UseSearchReturn

Defined in: [rx-plugin-search-angular/src/inject-search.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L48)

[useSearch](/api/rx-plugin-search-angular/functions/useSearch.md) 返回值。

## Properties

### clear \{#clear\}

```ts
clear: () => void;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L62)

清空查询并回到 idle

#### Returns

`void`

---

### error \{#error\}

```ts
readonly error: Signal<
  | SearchExecutionError
  | undefined>;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L56)

最近一次执行错误（只读）

---

### hasMore \{#hasmore\}

```ts
readonly hasMore: Signal<boolean>;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L58)

是否还有下一页（只读）

---

### loadMore \{#loadmore\}

```ts
loadMore: () => Promise<void>;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L60)

加载下一页；无更多时 no-op

#### Returns

`Promise`&lt;`void`&gt;

---

### query \{#query\}

```ts
readonly query: WritableSignal<string>;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L50)

可写 signal；写入即触发底层 `handle.setQuery`（插件防抖）

---

### results \{#results\}

```ts
readonly results: Signal<readonly SearchResult[]>;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L52)

当前结果（只读）

---

### retry \{#retry\}

```ts
retry: () => void;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L64)

在 error 状态下以最后一次查询词重试

#### Returns

`void`

---

### state \{#state\}

```ts
readonly state: Signal<SearchState>;
```

Defined in: [rx-plugin-search-angular/src/inject-search.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-angular/src/inject-search.ts#L54)

当前状态（只读）
