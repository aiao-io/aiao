# CreateSearchHandleOptions

Defined in: [rx-plugin-search/src/core/search-handle.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L48)

SearchHandle 工厂配置。

## Properties

### debounceMs? \{#debouncems\}

```ts
readonly debounceMs?: number;
```

Defined in: [rx-plugin-search/src/core/search-handle.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L56)

防抖（ms），默认 300；0 → 直通

---

### initialQuery? \{#initialquery\}

```ts
readonly initialQuery?: string;
```

Defined in: [rx-plugin-search/src/core/search-handle.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L58)

初始查询；触发一次立即 loading

---

### isSearchableQuery? \{#issearchablequery\}

```ts
readonly isSearchableQuery?: (query) => boolean;
```

Defined in: [rx-plugin-search/src/core/search-handle.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L52)

在进入 loading 前判定查询是否含有可索引 token；false 直接回到 idle。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `query`   | `string` |

#### Returns

`boolean`

---

### performSearch \{#performsearch\}

```ts
readonly performSearch: PerformSearch;
```

Defined in: [rx-plugin-search/src/core/search-handle.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L50)

底层搜索执行

---

### querySource? \{#querysource\}

```ts
readonly querySource?: Observable<string>;
```

Defined in: [rx-plugin-search/src/core/search-handle.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L54)

外部查询词流；错误进入 [SearchHandle.error$](/api/rx-plugin-search/interfaces/SearchHandle.md#error)，完成后句柄仍可命令式使用。

---

### refreshAuditMs? \{#refreshauditms\}

```ts
readonly refreshAuditMs?: number;
```

Defined in: [rx-plugin-search/src/core/search-handle.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L73)

数据变更重查的合并窗口（ms），默认 80；`0` → 逐事件直通。

#### Remarks

数据变更走的是绕过 `debounceMs` 的直通通道（这是刻意设计），但**绕过防抖不等于不要节流**：
一次重查会展开成 `collections × fields` 条并发 `rawQuery`，批量导入产生几百个实体事件时
就是数千条 SQL 灌进单线程的 sqlite-wasm worker。窗口内的多次变更合并成一次重查。

---

### subscribeDataChanges? \{#subscribedatachanges\}

```ts
readonly subscribeDataChanges?: (onChange) => () => void;
```

Defined in: [rx-plugin-search/src/core/search-handle.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-handle.ts#L64)

订阅数据源变更通知（entity 事件）。返回解绑函数。

实现侧应过滤只有插件覆盖范围内的 collection 才回调；本工厂不感知具体 collection。

#### Parameters

| Parameter  | Type         |
| ---------- | ------------ |
| `onChange` | () => `void` |

#### Returns

() => `void`
