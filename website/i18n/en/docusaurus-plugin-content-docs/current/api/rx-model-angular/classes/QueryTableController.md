---
sidebar_label: 'QueryTableController⟨T⟩'
---

# QueryTableController`<T>`

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:13

QueryTable 的查询、分页、排序、选择状态；渲染可由消费方完全接管。

## Extends

- [`EntityListController`](/api/rx-model-angular/classes/EntityListController.md)&lt;`T`&gt;

## Type Parameters

| Type Parameter                                                                                                       | Default type                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) |

## Constructors

### Constructor

```ts
new QueryTableController<T>(options?): QueryTableController<T>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:86

#### Parameters

| Parameter  | Type                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| `options?` | [`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md)&lt;`T`&gt; |

#### Returns

`QueryTableController`&lt;`T`&gt;

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`constructor`](/api/rx-model-angular/classes/EntityListController.md#constructor)

## Accessors

### snapshot \{#snapshot\}

#### Get Signature

```ts
get snapshot(): QueryTableSnapshot<T>;
```

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:14

读取当前列表状态；实体实例保留原有方法。

##### Returns

[`QueryTableSnapshot`](/api/rx-model-angular/interfaces/QueryTableSnapshot.md)&lt;`T`&gt;

#### Overrides

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`snapshot`](/api/rx-model-angular/classes/EntityListController.md#snapshot)

## Methods

### clearSelection() \{#clearselection\}

```ts
clearSelection(): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:126

清空当前选择。

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`clearSelection`](/api/rx-model-angular/classes/EntityListController.md#clearselection)

---

### create() \{#create\}

```ts
create(data): Promise<T>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:116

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

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`create`](/api/rx-model-angular/classes/EntityListController.md#create)

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:128

中止查询并移除订阅，销毁后的迟到结果不会回写。

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`dispose`](/api/rx-model-angular/classes/EntityListController.md#dispose)

---

### refresh() \{#refresh\}

```ts
refresh(loader?): Promise<readonly T[]>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:110

执行当前查询；刷新期间保留旧页，成功后替换，失败时保留旧页并暴露错误。

#### Parameters

| Parameter | Type                                                                                                                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loader?` | (`context`) => \| [`EntityListLoadResult`](/api/rx-model-angular/interfaces/EntityListLoadResult.md)&lt;`T`&gt; \| `Promise`&lt;[`EntityListLoadResult`](/api/rx-model-angular/interfaces/EntityListLoadResult.md)&lt;`T`&gt;&gt; |

#### Returns

`Promise`&lt;readonly `T`[]&gt;

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`refresh`](/api/rx-model-angular/classes/EntityListController.md#refresh)

---

### remove() \{#remove\}

```ts
remove(ids): Promise<void>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:120

删除实体；部分成功时先收敛成功项，再以 AggregateError 报告失败项。

#### Parameters

| Parameter | Type                |
| --------- | ------------------- |
| `ids`     | readonly `string`[] |

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`remove`](/api/rx-model-angular/classes/EntityListController.md#remove)

---

### select() \{#select\}

```ts
select(ids): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:122

选择当前页中存在的实体，自动去重和过滤未知 ID。

#### Parameters

| Parameter | Type                |
| --------- | ------------------- |
| `ids`     | readonly `string`[] |

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`select`](/api/rx-model-angular/classes/EntityListController.md#select)

---

### setCapabilities() \{#setcapabilities\}

```ts
setCapabilities(capabilities): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:108

替换现有能力约束，后续写入动作按新约束判定。

#### Parameters

| Parameter      | Type                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------- |
| `capabilities` | [`EntityCapabilities`](/api/rx-model-angular/interfaces/EntityCapabilities.md) \| `undefined` |

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`setCapabilities`](/api/rx-model-angular/classes/EntityListController.md#setcapabilities)

---

### setError() \{#seterror\}

```ts
setError(error): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:106

暴露宿主数据源或写入动作的错误。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `error`   | `unknown` |

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`setError`](/api/rx-model-angular/classes/EntityListController.md#seterror)

---

### setLoading() \{#setloading\}

```ts
setLoading(loading): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:104

更新由宿主管理的数据源加载状态。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `loading` | `boolean` |

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`setLoading`](/api/rx-model-angular/classes/EntityListController.md#setloading)

---

### setPage() \{#setpage\}

```ts
setPage(page, pageSize?): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:100

设置从零开始的页码和每页条数，丢弃旧页；与当前页相同时不做任何事。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `page`      | `number` |
| `pageSize?` | `number` |

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`setPage`](/api/rx-model-angular/classes/EntityListController.md#setpage)

---

### setQuery() \{#setquery\}

```ts
setQuery(query): void;
```

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:15

切换查询并清除旧页与待完成请求，随后可调用 refresh 取数；与当前查询结构相同时不做任何事。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `query`   | `unknown` |

#### Returns

`void`

#### Overrides

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`setQuery`](/api/rx-model-angular/classes/EntityListController.md#setquery)

---

### setRecords() \{#setrecords\}

```ts
setRecords(records, total?): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:102

用宿主记录替换当前页，可同时提供总数。

#### Parameters

| Parameter | Type           |
| --------- | -------------- |
| `records` | readonly `T`[] |
| `total?`  | `number`       |

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`setRecords`](/api/rx-model-angular/classes/EntityListController.md#setrecords)

---

### setSorts() \{#setsorts\}

```ts
setSorts(sorts): void;
```

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:16

替换排序规则并回到第一页，丢弃旧查询结果。

#### Parameters

| Parameter | Type                                                                  |
| --------- | --------------------------------------------------------------------- |
| `sorts`   | readonly [`OrderBy`](/api/rx/interfaces/OrderBy.md)&lt;`string`&gt;[] |

#### Returns

`void`

#### Overrides

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`setSorts`](/api/rx-model-angular/classes/EntityListController.md#setsorts)

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:88

订阅后续状态变化，返回取消订阅函数。

#### Parameters

| Parameter  | Type                      |
| ---------- | ------------------------- |
| `listener` | `ListListener`&lt;`T`&gt; |

#### Returns

() => `void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`subscribe`](/api/rx-model-angular/classes/EntityListController.md#subscribe)

---

### syncInput() \{#syncinput\}

```ts
syncInput(input): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:94

同步宿主输入，只转发相对上一次输入（首次为构造选项）真正变化的项。

#### Parameters

| Parameter | Type                                                                                  |
| --------- | ------------------------------------------------------------------------------------- |
| `input`   | [`EntityListInput`](/api/rx-model-angular/type-aliases/EntityListInput.md)&lt;`T`&gt; |

#### Returns

`void`

#### Remarks

按查询、排序、分页、记录、能力的次序应用，同一批输入里的新记录不会被随后的翻页清掉。
查询、排序、分页与记录缺省时保持当前状态；能力按输入原样同步，缺省即不再约束。

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`syncInput`](/api/rx-model-angular/classes/EntityListController.md#syncinput)

---

### toggleSelection() \{#toggleselection\}

```ts
toggleSelection(id): void;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:124

切换一个实体的选择状态。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`void`

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`toggleSelection`](/api/rx-model-angular/classes/EntityListController.md#toggleselection)

---

### update() \{#update\}

```ts
update(id, changes): Promise<T>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:118

更新实体；同一实体的并发更新按调用顺序执行并保留实例方法。

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `id`      | `string`                            |
| `changes` | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`Promise`&lt;`T`&gt;

#### Inherited from

[`EntityListController`](/api/rx-model-angular/classes/EntityListController.md).[`update`](/api/rx-model-angular/classes/EntityListController.md#update)
