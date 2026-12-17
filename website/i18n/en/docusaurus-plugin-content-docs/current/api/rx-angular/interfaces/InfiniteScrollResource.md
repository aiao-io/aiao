---
sidebar_label: 'InfiniteScrollResource⟨T⟩'
---

# InfiniteScrollResource`<T>`

Defined in: [rx-angular/src/use-infinite-scroll.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L20)

Angular 无限滚动资源。

## Remarks

字段语义与 React 侧的 `InfiniteScrollResource`（`@aiao/rx-react`）逐项对齐，
差别只在于这里每个字段都是 Signal —— 三框架同功能同 API（RAN-015）。

RAN-009：`isLoading` / `error` / `hasMore` 早先声明为 `WritableSignal`，
把内部状态机的写入口暴露给了消费者 —— 外部把 `isLoading` 强改成 `false`
就能绕过 `loadMore` 的并发 guard，把 `hasMore` 改成 `true` 就能越过终页。
现已收窄为只读 `Signal`，状态只能经 `loadMore` / `refresh` 改变，
与 React 侧「返回纯值」的只读语义对称。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Properties

### error \{#error\}

```ts
readonly error: Signal<Error | undefined>;
```

Defined in: [rx-angular/src/use-infinite-scroll.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L28)

最近一次加载错误；下一次成功加载会清空它。

---

### hasMore \{#hasmore\}

```ts
readonly hasMore: Signal<boolean>;
```

Defined in: [rx-angular/src/use-infinite-scroll.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L30)

是否仍可能存在下一页。返回不足一页即置 `false`。

---

### isEmpty \{#isempty\}

```ts
readonly isEmpty: Signal<boolean>;
```

Defined in: [rx-angular/src/use-infinite-scroll.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L24)

已完成首次加载且结果为空。首次加载完成前恒为 `false`。

---

### isLoading \{#isloading\}

```ts
readonly isLoading: Signal<boolean>;
```

Defined in: [rx-angular/src/use-infinite-scroll.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L26)

当前是否正在加载新页面。

---

### loadMore \{#loadmore\}

```ts
readonly loadMore: () => void;
```

Defined in: [rx-angular/src/use-infinite-scroll.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L32)

加载下一页。`isLoading` 为真或 `hasMore` 为假时为 no-op。

#### Returns

`void`

---

### refresh \{#refresh\}

```ts
readonly refresh: () => void;
```

Defined in: [rx-angular/src/use-infinite-scroll.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L34)

清空当前页面并重新加载第一页。

#### Returns

`void`

---

### value \{#value\}

```ts
readonly value: Signal<T[]>;
```

Defined in: [rx-angular/src/use-infinite-scroll.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L22)

已加载页面合并后的实体。
