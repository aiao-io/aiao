# UseSearchReturn

Defined in: [rx-plugin-search-react/src/use-search.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L31)

[useSearch](/api/rx-plugin-search-react/functions/useSearch.md) 返回值。

## Properties

### clear \{#clear\}

```ts
clear: () => void;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L47)

清空查询与结果并回到 idle

#### Returns

`void`

---

### error \{#error\}

```ts
error:
  | SearchExecutionError
  | undefined;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L41)

最近一次执行错误

---

### hasMore \{#hasmore\}

```ts
hasMore: boolean;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L43)

是否还有下一页

---

### loadMore \{#loadmore\}

```ts
loadMore: () => Promise<void>;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L45)

加载下一页；无更多时 no-op

#### Returns

`Promise`&lt;`void`&gt;

---

### query \{#query\}

```ts
query: string;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L33)

当前查询词

---

### results \{#results\}

```ts
results: readonly SearchResult[];
```

Defined in: [rx-plugin-search-react/src/use-search.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L37)

当前结果

---

### retry \{#retry\}

```ts
retry: () => void;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L49)

在 error 状态下重试

#### Returns

`void`

---

### setQuery \{#setquery\}

```ts
setQuery: (q) => void;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L35)

写入查询词；触发插件防抖

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `q`       | `string` |

#### Returns

`void`

---

### state \{#state\}

```ts
state: SearchState;
```

Defined in: [rx-plugin-search-react/src/use-search.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search-react/src/use-search.ts#L39)

当前状态
