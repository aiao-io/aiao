---
sidebar_label: 'QueryTableSnapshot⟨T⟩'
---

# QueryTableSnapshot`<T>`

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:5

查询表格复用列表状态的无渲染快照。

## Extends

- [`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md)&lt;`T`&gt;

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

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`capabilities`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#capabilities)

---

### error \{#error\}

```ts
readonly error: unknown;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:17

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`error`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#error)

---

### hasNext \{#hasnext\}

```ts
readonly hasNext: boolean | undefined;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:14

是否还有下一页；数据源未提供总数时为空。

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`hasNext`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#hasnext)

---

### loading \{#loading\}

```ts
readonly loading: boolean;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:16

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`loading`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#loading)

---

### page \{#page\}

```ts
readonly page: number;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:8

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`page`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#page)

---

### pageSize \{#pagesize\}

```ts
readonly pageSize: number;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:9

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`pageSize`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#pagesize)

---

### query \{#query\}

```ts
readonly query: unknown;
```

Defined in: packages/rx-model/dist/entity-table/headless.d.ts:6

#### Overrides

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`query`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#query)

---

### records \{#records\}

```ts
readonly records: readonly T[];
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:10

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`records`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#records)

---

### selectedIds \{#selectedids\}

```ts
readonly selectedIds: readonly string[];
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:15

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`selectedIds`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#selectedids)

---

### sorts \{#sorts\}

```ts
readonly sorts: readonly OrderBy<string>[];
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:7

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`sorts`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#sorts)

---

### total \{#total\}

```ts
readonly total: number | undefined;
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:12

已知总数；数据源未提供时为空。

#### Inherited from

[`EntityListSnapshot`](/api/rx-model-angular/interfaces/EntityListSnapshot.md).[`total`](/api/rx-model-angular/interfaces/EntityListSnapshot.md#total)
