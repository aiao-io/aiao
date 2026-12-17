---
sidebar_label: 'InfiniteScrollOptions⟨T⟩'
---

# InfiniteScrollOptions`<T>`

```ts
type InfiniteScrollOptions<T> =
  EntityStaticType<T, 'findByCursorOptions'> | (() => EntityStaticType<T, 'findByCursorOptions'>);
```

Defined in: [rx-angular/src/InfiniteScrollingList.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/InfiniteScrollingList.ts#L79)

Angular 无限滚动查询选项或响应式选项读取器。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Remarks

RAN-014：此前写死为通用的 `FindByCursorOptions<T>`，实体经 `ENTITY_STATIC_TYPES`
声明的自定义 `findByCursorOptions` 在 Angular 侧完全不生效 —— 同一份声明
React/Vue 会强制、Angular 放行。改走 [EntityStaticType](/api/rx/type-aliases/EntityStaticType.md) 派生后三端一致：
实体声明了就用声明的形状，没声明才退回 `FindByCursorOptions<T, object>`。
