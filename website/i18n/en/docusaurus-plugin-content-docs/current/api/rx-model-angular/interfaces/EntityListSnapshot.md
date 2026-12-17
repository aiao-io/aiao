---
sidebar_label: 'EntityListSnapshot⟨T⟩'
---

# EntityListSnapshot`<T>`

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:5

当前查询、分页、选择、记录及能力约束的列表快照。

## Extended by

- [`QueryTableSnapshot`](/api/rx-model-angular/interfaces/QueryTableSnapshot.md)

## Type Parameters

| Type Parameter                                                                                                       | Default type                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) |

## Properties

### capabilities? \{#capabilities\}

```ts
readonly capabilities?: EntityCapabilities;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:18

---

### error \{#error\}

```ts
readonly error: unknown;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:17

---

### hasNext \{#hasnext\}

```ts
readonly hasNext: boolean | undefined;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:14

是否还有下一页；数据源未提供总数时为空。

---

### loading \{#loading\}

```ts
readonly loading: boolean;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:16

---

### page \{#page\}

```ts
readonly page: number;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:8

---

### pageSize \{#pagesize\}

```ts
readonly pageSize: number;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:9

---

### query \{#query\}

```ts
readonly query: unknown;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:6

---

### records \{#records\}

```ts
readonly records: readonly T[];
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:10

---

### selectedIds \{#selectedids\}

```ts
readonly selectedIds: readonly string[];
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:15

---

### sorts \{#sorts\}

```ts
readonly sorts: readonly OrderBy<string>[];
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:7

---

### total \{#total\}

```ts
readonly total: number | undefined;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:12

已知总数；数据源未提供时为空。
