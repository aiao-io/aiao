# SearchHandle

Defined in: packages/rx-plugin-search/dist/types.d.ts:78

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

Defined in: packages/rx-plugin-search/dist/types.d.ts:84

最近一次执行错误；空查询与归一化后为空不视为错误

---

### hasMore$ \{#hasmore\}

```ts
readonly hasMore$: Observable<boolean>;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:86

是否还有下一页结果可加载

---

### results$ \{#results\}

```ts
readonly results$: Observable<readonly Readonly<SearchResult>[]>;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:80

响应式只读快照；数组与元素均在运行时冻结

---

### state$ \{#state\}

```ts
readonly state$: Observable<SearchState>;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:82

当前状态（便于非框架场景读取）

## Methods

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:92

清空查询词，回到 `idle`，清空 results / error / pagination

#### Returns

`void`

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:96

取消订阅并释放资源（框架层自动调用）

#### Returns

`void`

---

### loadMore() \{#loadmore\}

```ts
loadMore(): Promise<void>;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:90

加载下一页；无更多数据时 no-op

#### Returns

`Promise`&lt;`void`&gt;

---

### retry() \{#retry\}

```ts
retry(): void;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:94

在 `error` 状态下以最后一次查询词重新触发

#### Returns

`void`

---

### setQuery() \{#setquery\}

```ts
setQuery(query): void;
```

Defined in: packages/rx-plugin-search/dist/types.d.ts:88

更新查询词（触发防抖）

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `query`   | `string` |

#### Returns

`void`
