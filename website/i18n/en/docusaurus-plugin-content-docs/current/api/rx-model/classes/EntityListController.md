---
sidebar_label: 'EntityListController⟨T⟩'
---

# EntityListController`<T>`

Defined in: [rx-model/src/entity-list/headless.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L98)

列表筛选、分页、选择与数据状态的共享控制器。

## Extended by

- [`QueryTableController`](/api/rx-model/classes/QueryTableController.md)

## Type Parameters

| Type Parameter                                                                                               | Default type                                                     |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) |

## Constructors

### Constructor

```ts
new EntityListController<T>(options?): EntityListController<T>;
```

Defined in: [rx-model/src/entity-list/headless.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L127)

#### Parameters

| Parameter  | Type                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `options?` | [`EntityListControllerOptions`](/api/rx-model/interfaces/EntityListControllerOptions.md)&lt;`T`&gt; |

#### Returns

`EntityListController`&lt;`T`&gt;

## Accessors

### snapshot \{#snapshot\}

#### Get Signature

```ts
get snapshot(): EntityListSnapshot<T>;
```

Defined in: [rx-model/src/entity-list/headless.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L123)

读取当前列表状态；实体实例保留原有方法。

##### Returns

[`EntityListSnapshot`](/api/rx-model/interfaces/EntityListSnapshot.md)&lt;`T`&gt;

## Methods

### clearSelection() \{#clearselection\}

```ts
clearSelection(): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:405](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L405)

清空当前选择。

#### Returns

`void`

---

### create() \{#create\}

```ts
create(data): Promise<T>;
```

Defined in: [rx-model/src/entity-list/headless.ts:284](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L284)

创建实体；有查询数据源时保存成功后重新加载当前页。

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `data`    | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`Promise`&lt;`T`&gt;

#### Remarks

没有数据源时，未受约束的视图（无查询、无排序的首页）与默认列表的 `id desc`（UUID v7，最新在前）一致：
新记录排在最前并保持每页条数，被挤出本页的最旧一条连同选择一起移出；受约束的视图判断不了新记录的位置，清空当前页等宿主补数据。

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:410](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L410)

中止查询并移除订阅，销毁后的迟到结果不会回写。

#### Returns

`void`

---

### refresh() \{#refresh\}

```ts
refresh(loader?): Promise<readonly T[]>;
```

Defined in: [rx-model/src/entity-list/headless.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L242)

执行当前查询；刷新期间保留旧页，成功后替换，失败时保留旧页并暴露错误。

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loader?` | \| ((`context`) => \| [`EntityListLoadResult`](/api/rx-model/interfaces/EntityListLoadResult.md)&lt;`T`&gt; \| `Promise`&lt;[`EntityListLoadResult`](/api/rx-model/interfaces/EntityListLoadResult.md)&lt;`T`&gt;&gt;) \| `undefined` |

#### Returns

`Promise`&lt;readonly `T`[]&gt;

---

### remove() \{#remove\}

```ts
remove(ids): Promise<void>;
```

Defined in: [rx-model/src/entity-list/headless.ts:349](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L349)

删除实体；部分成功时先收敛成功项，再以 AggregateError 报告失败项。

#### Parameters

| Parameter | Type                |
| --------- | ------------------- |
| `ids`     | readonly `string`[] |

#### Returns

`Promise`&lt;`void`&gt;

---

### select() \{#select\}

```ts
select(ids): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:392](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L392)

选择当前页中存在的实体，自动去重和过滤未知 ID。

#### Parameters

| Parameter | Type                |
| --------- | ------------------- |
| `ids`     | readonly `string`[] |

#### Returns

`void`

---

### setCapabilities() \{#setcapabilities\}

```ts
setCapabilities(capabilities): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:235](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L235)

替换现有能力约束，后续写入动作按新约束判定。

#### Parameters

| Parameter      | Type                                                                                  |
| -------------- | ------------------------------------------------------------------------------------- |
| `capabilities` | [`EntityCapabilities`](/api/rx-model/interfaces/EntityCapabilities.md) \| `undefined` |

#### Returns

`void`

---

### setError() \{#seterror\}

```ts
setError(error): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L229)

暴露宿主数据源或写入动作的错误。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `error`   | `unknown` |

#### Returns

`void`

---

### setLoading() \{#setloading\}

```ts
setLoading(loading): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:223](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L223)

更新由宿主管理的数据源加载状态。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `loading` | `boolean` |

#### Returns

`void`

---

### setPage() \{#setpage\}

```ts
setPage(page, pageSize?): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L201)

设置从零开始的页码和每页条数，丢弃旧页；与当前页相同时不做任何事。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `page`      | `number` |
| `pageSize?` | `number` |

#### Returns

`void`

---

### setQuery() \{#setquery\}

```ts
setQuery(query): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L177)

切换查询并清除旧页与待完成请求，随后可调用 refresh 取数；与当前查询结构相同时不做任何事。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `query`   | `unknown` |

#### Returns

`void`

---

### setRecords() \{#setrecords\}

```ts
setRecords(records, total?): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L213)

用宿主记录替换当前页，可同时提供总数。

#### Parameters

| Parameter | Type           |
| --------- | -------------- |
| `records` | readonly `T`[] |
| `total?`  | `number`       |

#### Returns

`void`

---

### setSorts() \{#setsorts\}

```ts
setSorts(sorts): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:187](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L187)

替换排序规则并回到第一页，丢弃旧查询结果。

#### Parameters

| Parameter | Type                                                                  |
| --------- | --------------------------------------------------------------------- |
| `sorts`   | readonly [`OrderBy`](/api/rx/interfaces/OrderBy.md)&lt;`string`&gt;[] |

#### Returns

`void`

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-model/src/entity-list/headless.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L145)

订阅后续状态变化，返回取消订阅函数。

#### Parameters

| Parameter  | Type                      |
| ---------- | ------------------------- |
| `listener` | `ListListener`&lt;`T`&gt; |

#### Returns

() => `void`

---

### syncInput() \{#syncinput\}

```ts
syncInput(input): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L155)

同步宿主输入，只转发相对上一次输入（首次为构造选项）真正变化的项。

#### Parameters

| Parameter | Type                                                                          |
| --------- | ----------------------------------------------------------------------------- |
| `input`   | [`EntityListInput`](/api/rx-model/type-aliases/EntityListInput.md)&lt;`T`&gt; |

#### Returns

`void`

#### Remarks

按查询、排序、分页、记录、能力的次序应用，同一批输入里的新记录不会被随后的翻页清掉。
查询、排序、分页与记录缺省时保持当前状态；能力按输入原样同步，缺省即不再约束。

---

### toggleSelection() \{#toggleselection\}

```ts
toggleSelection(id): void;
```

Defined in: [rx-model/src/entity-list/headless.ts:399](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L399)

切换一个实体的选择状态。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`void`

---

### update() \{#update\}

```ts
update(id, changes): Promise<T>;
```

Defined in: [rx-model/src/entity-list/headless.ts:309](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L309)

更新实体；同一实体的并发更新按调用顺序执行并保留实例方法。

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `id`      | `string`                            |
| `changes` | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`Promise`&lt;`T`&gt;
