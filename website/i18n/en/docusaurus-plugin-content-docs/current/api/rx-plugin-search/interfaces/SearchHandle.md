# SearchHandle

Defined in: [rx-plugin-search/src/types.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L83)

由 `collection.search()` / `aiaoRx.search()` 返回的响应式句柄。

订阅 `results$` 即触发查询管道；调用 [SearchHandle.destroy](#destroy) 释放所有内部订阅。
框架绑定（Angular / React / Vue）会在生命周期末自动调用 `destroy()`。

## Properties

### error$ \{#error\}

```ts
readonly error$: Observable<
  | SearchExecutionError
  | undefined>;
```

Defined in: [rx-plugin-search/src/types.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L89)

最近一次执行错误；空查询与归一化后为空不视为错误

---

### hasMore$ \{#hasmore\}

```ts
readonly hasMore$: Observable<boolean>;
```

Defined in: [rx-plugin-search/src/types.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L91)

是否还有下一页结果可加载

---

### results$ \{#results\}

```ts
readonly results$: Observable<readonly Readonly<SearchResult>[]>;
```

Defined in: [rx-plugin-search/src/types.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L85)

响应式只读快照；数组与元素均在运行时冻结

---

### state$ \{#state\}

```ts
readonly state$: Observable<SearchState>;
```

Defined in: [rx-plugin-search/src/types.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L87)

当前状态（便于非框架场景读取）

## Methods

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-plugin-search/src/types.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L97)

清空查询词，回到 `idle`，清空 results / error / pagination

#### Returns

`void`

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-plugin-search/src/types.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L101)

取消订阅并释放资源（框架层自动调用）

#### Returns

`void`

---

### loadMore() \{#loadmore\}

```ts
loadMore(): Promise<void>;
```

Defined in: [rx-plugin-search/src/types.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L95)

加载下一页；无更多数据时 no-op

#### Returns

`Promise`&lt;`void`&gt;

---

### retry() \{#retry\}

```ts
retry(): void;
```

Defined in: [rx-plugin-search/src/types.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L99)

在 `error` 状态下以最后一次查询词重新触发

#### Returns

`void`

---

### setQuery() \{#setquery\}

```ts
setQuery(query): void;
```

Defined in: [rx-plugin-search/src/types.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L93)

更新查询词（触发防抖）

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `query`   | `string` |

#### Returns

`void`
