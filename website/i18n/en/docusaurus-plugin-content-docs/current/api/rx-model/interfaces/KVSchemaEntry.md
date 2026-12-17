# KVSchemaEntry

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L105)

keyValue 模式中单个键的属性描述

## Properties

### label? \{#label\}

```ts
label?: string;
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L107)

显示标签（默认用键名）

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L113)

是否可以为 null

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L111)

是否必填

---

### type? \{#type\}

```ts
type?: "string" | "number" | "boolean" | "date" | "integer";
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L109)

值类型（用于输入验证）
