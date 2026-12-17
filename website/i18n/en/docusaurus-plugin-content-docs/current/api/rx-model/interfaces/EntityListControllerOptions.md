---
sidebar_label: 'EntityListControllerOptions⟨T⟩'
---

# EntityListControllerOptions`<T>`

Defined in: [rx-model/src/entity-list/headless.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L53)

列表初始状态、查询数据源与持久化动作。

## Extended by

- [`QueryTableControllerOptions`](/api/rx-model/interfaces/QueryTableControllerOptions.md)

## Type Parameters

| Type Parameter                                                                                               | Default type                                                     |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) |

## Properties

### capabilities? \{#capabilities\}

```ts
readonly capabilities?: EntityCapabilities;
```

Defined in: [rx-model/src/entity-list/headless.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L59)

---

### load? \{#load\}

```ts
readonly load?: (context) =>
  | EntityListLoadResult<T>
  | Promise<EntityListLoadResult<T>>;
```

Defined in: [rx-model/src/entity-list/headless.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L61)

查询数据源；返回值过期时会自动丢弃。

#### Parameters

| Parameter | Type                                                                         |
| --------- | ---------------------------------------------------------------------------- |
| `context` | [`EntityListLoadContext`](/api/rx-model/interfaces/EntityListLoadContext.md) |

#### Returns

\| [`EntityListLoadResult`](/api/rx-model/interfaces/EntityListLoadResult.md)&lt;`T`&gt;
\| `Promise`&lt;[`EntityListLoadResult`](/api/rx-model/interfaces/EntityListLoadResult.md)&lt;`T`&gt;&gt;

---

### onCreate? \{#oncreate\}

```ts
readonly onCreate?: (data) => T | Promise<T>;
```

Defined in: [rx-model/src/entity-list/headless.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L62)

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `data`    | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`T` \| `Promise`&lt;`T`&gt;

---

### onDelete? \{#ondelete\}

```ts
readonly onDelete?: (record) => void | Promise<void>;
```

Defined in: [rx-model/src/entity-list/headless.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L64)

#### Parameters

| Parameter | Type |
| --------- | ---- |
| `record`  | `T`  |

#### Returns

`void` \| `Promise`&lt;`void`&gt;

---

### onUpdate? \{#onupdate\}

```ts
readonly onUpdate?: (record, changes) => void | T | Promise<void | T>;
```

Defined in: [rx-model/src/entity-list/headless.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L63)

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `record`  | `T`                                 |
| `changes` | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`void` \| `T` \| `Promise`&lt;`void` \| `T`&gt;

---

### page? \{#page\}

```ts
readonly page?: number;
```

Defined in: [rx-model/src/entity-list/headless.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L56)

---

### pageSize? \{#pagesize\}

```ts
readonly pageSize?: number;
```

Defined in: [rx-model/src/entity-list/headless.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L57)

---

### query? \{#query\}

```ts
readonly query?: unknown;
```

Defined in: [rx-model/src/entity-list/headless.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L54)

---

### records? \{#records\}

```ts
readonly records?: readonly T[];
```

Defined in: [rx-model/src/entity-list/headless.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L58)

---

### sorts? \{#sorts\}

```ts
readonly sorts?: readonly OrderBy<string>[];
```

Defined in: [rx-model/src/entity-list/headless.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L55)
