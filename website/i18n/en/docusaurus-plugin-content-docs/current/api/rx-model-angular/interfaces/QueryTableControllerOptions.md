---
sidebar_label: 'QueryTableControllerOptions⟨T⟩'
---

# QueryTableControllerOptions`<T>`

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:9

查询表格的初始列表状态及数据源动作。

## Extends

- [`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md)&lt;`T`&gt;

## Type Parameters

| Type Parameter                                                                                                       | Default type                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) |

## Properties

### capabilities? \{#capabilities\}

```ts
readonly capabilities?: EntityCapabilities;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:71

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`capabilities`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#capabilities)

---

### load? \{#load\}

```ts
readonly load?: (context) =>
  | EntityListLoadResult<T>
  | Promise<EntityListLoadResult<T>>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:73

查询数据源；返回值过期时会自动丢弃。

#### Parameters

| Parameter | Type                                                                                 |
| --------- | ------------------------------------------------------------------------------------ |
| `context` | [`EntityListLoadContext`](/api/rx-model-angular/interfaces/EntityListLoadContext.md) |

#### Returns

\| [`EntityListLoadResult`](/api/rx-model-angular/interfaces/EntityListLoadResult.md)&lt;`T`&gt;
\| `Promise`&lt;[`EntityListLoadResult`](/api/rx-model-angular/interfaces/EntityListLoadResult.md)&lt;`T`&gt;&gt;

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`load`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#load)

---

### onCreate? \{#oncreate\}

```ts
readonly onCreate?: (data) => T | Promise<T>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:74

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `data`    | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`T` \| `Promise`&lt;`T`&gt;

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`onCreate`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#oncreate)

---

### onDelete? \{#ondelete\}

```ts
readonly onDelete?: (record) => void | Promise<void>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:76

#### Parameters

| Parameter | Type |
| --------- | ---- |
| `record`  | `T`  |

#### Returns

`void` \| `Promise`&lt;`void`&gt;

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`onDelete`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#ondelete)

---

### onUpdate? \{#onupdate\}

```ts
readonly onUpdate?: (record, changes) => void | T | Promise<void | T>;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:75

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `record`  | `T`                                 |
| `changes` | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`void` \| `T` \| `Promise`&lt;`void` \| `T`&gt;

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`onUpdate`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#onupdate)

---

### page? \{#page\}

```ts
readonly page?: number;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:68

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`page`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#page)

---

### pageSize? \{#pagesize\}

```ts
readonly pageSize?: number;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:69

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`pageSize`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#pagesize)

---

### query? \{#query\}

```ts
readonly query?: unknown;
```

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:10

#### Overrides

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`query`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#query)

---

### records? \{#records\}

```ts
readonly records?: readonly T[];
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:70

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`records`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#records)

---

### sorts? \{#sorts\}

```ts
readonly sorts?: readonly OrderBy<string>[];
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:67

#### Inherited from

[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md).[`sorts`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md#sorts)
