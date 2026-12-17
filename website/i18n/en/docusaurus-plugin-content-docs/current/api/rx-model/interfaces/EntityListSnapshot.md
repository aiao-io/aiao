---
sidebar_label: 'EntityListSnapshot⟨T⟩'
---

# EntityListSnapshot`<T>`

Defined in: [rx-model/src/entity-list/headless.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L8)

当前查询、分页、选择、记录及能力约束的列表快照。

## Extended by

- [`QueryTableSnapshot`](/api/rx-model/interfaces/QueryTableSnapshot.md)

## Type Parameters

| Type Parameter                                                                                               | Default type                                                     |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model/type-aliases/EntityInstance.md) |

## Properties

### capabilities? \{#capabilities\}

```ts
readonly capabilities?: EntityCapabilities;
```

Defined in: [rx-model/src/entity-list/headless.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L21)

---

### error \{#error\}

```ts
readonly error: unknown;
```

Defined in: [rx-model/src/entity-list/headless.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L20)

---

### hasNext \{#hasnext\}

```ts
readonly hasNext: boolean | undefined;
```

Defined in: [rx-model/src/entity-list/headless.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L17)

是否还有下一页；数据源未提供总数时为空。

---

### loading \{#loading\}

```ts
readonly loading: boolean;
```

Defined in: [rx-model/src/entity-list/headless.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L19)

---

### page \{#page\}

```ts
readonly page: number;
```

Defined in: [rx-model/src/entity-list/headless.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L11)

---

### pageSize \{#pagesize\}

```ts
readonly pageSize: number;
```

Defined in: [rx-model/src/entity-list/headless.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L12)

---

### query \{#query\}

```ts
readonly query: unknown;
```

Defined in: [rx-model/src/entity-list/headless.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L9)

---

### records \{#records\}

```ts
readonly records: readonly T[];
```

Defined in: [rx-model/src/entity-list/headless.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L13)

---

### selectedIds \{#selectedids\}

```ts
readonly selectedIds: readonly string[];
```

Defined in: [rx-model/src/entity-list/headless.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L18)

---

### sorts \{#sorts\}

```ts
readonly sorts: readonly OrderBy<string>[];
```

Defined in: [rx-model/src/entity-list/headless.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L10)

---

### total \{#total\}

```ts
readonly total: number | undefined;
```

Defined in: [rx-model/src/entity-list/headless.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/headless.ts#L15)

已知总数；数据源未提供时为空。
