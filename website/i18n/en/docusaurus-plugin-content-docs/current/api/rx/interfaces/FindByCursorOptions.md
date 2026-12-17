---
sidebar_label: 'FindByCursorOptions⟨T, U, W⟩'
---

# FindByCursorOptions`<T, U, W>`

Defined in: [rx/src/repository/query-options.interface.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L116)

FindByCursor 查询选项

## Type Parameters

| Type Parameter                                                                                 | Default type                                                                      |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md)                                |
| <a id="type-parameter-u"></a> `U`                                                              | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`InstanceType`&lt;`T`&gt;&gt; |
| <a id="type-parameter-w"></a> `W` _extends_ `string`                                           | `string`                                                                          |

## Properties

### after? \{#after\}

```ts
after?: InstanceType<T>;
```

Defined in: [rx/src/repository/query-options.interface.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L144)

获取这个实体之后的实体

---

### before? \{#before\}

```ts
before?: InstanceType<T>;
```

Defined in: [rx/src/repository/query-options.interface.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L139)

获取这个实体之前的实体

---

### limit? \{#limit\}

```ts
limit?: number;
```

Defined in: [rx/src/repository/query-options.interface.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L169)

获取数据量

#### Remarks

只约束**首次**结果（≤ limit）。之后这一页是活查询，条数和边界行会随变更变化，看走哪条合并路径：

- **CREATE 的 JS 增量合并**（常规路径）：原有的行一条不裁。页已满时，落进窗口的新行让页涨过
  limit、边界行不动，落在边界行之外的新行属于相邻页、照常裁掉；页未满时新行先补到 limit，
  边界行可能外移。
- **回 SQL 重查**（UPDATE 命中页内行、让某行新满足 where 或改了排序键；CREATE / DELETE 命中关系
  where；CREATE 事件比实体缓存陈旧）：整页按 limit 重裁，只靠增量涨出来的行随之裁掉、离开的行
  由后面的补上，边界行内移外移都有可能。
- **DELETE 的 JS 过滤**（常规路径）：被删的行直接滤掉、不补位，页可以短于 limit——
  「条数 \< limit」推不出「后面没有数据」。

相邻页不受牵连：每页锚定在 `after` / `before` 这一行上（每次回 SQL 都按这一行此刻已持久化的
排序键切窗口，锚点行被改了排序键也跟着它走），本页涨也好缩也好，下一页的起点都不动。
反过来，链式分页的消费者必须在本页**边界行**（`after` 链是页尾、`before`
链是页首）换成另一行时，用新的边界行重开相邻页，否则新旧边界之间的行会漏掉或重复。
三端的 `useInfiniteScroll` / `InfiniteScrollingList` 都按此重锚。

#### Default

```ts
100;
```

---

### orderBy \{#orderby\}

```ts
orderBy: (OrderBy < W) > [];
```

Defined in: [rx/src/repository/query-options.interface.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L134)

排序条件
指针查询的时候必须包含唯一值的排序例如: id 作为最后一个排序参数，不然无法定位指针

#### Example

```ts
orderBy: [
  { field: 'createdAt', sort: 'DESC' },
  { field: 'id', sort: 'ASC' } // 必须包含唯一值排序
];
```

---

### where \{#where\}

```ts
where: U;
```

Defined in: [rx/src/repository/query-options.interface.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L121)
