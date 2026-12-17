# FieldMetadata

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L126)

字段元数据

## Properties

### description? \{#description\}

```ts
description?: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L145)

字段描述

---

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L135)

显示名称

---

### enum? \{#enum\}

```ts
enum?: unknown[];
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L160)

枚举值（如果适用）

---

### isRelation? \{#isrelation\}

```ts
isRelation?: boolean;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L170)

是否是关系字段

---

### keyValueFields? \{#keyvaluefields\}

```ts
keyValueFields?: FieldMetadata[];
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L190)

keyValue 子属性字段列表（用于嵌套属性查询）

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L130)

字段名称

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L155)

是否可空

---

### pattern? \{#pattern\}

```ts
pattern?: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L165)

正则验证（字符串类型）

---

### relationFields? \{#relationfields\}

```ts
relationFields?: FieldMetadata[];
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:185](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L185)

关系目标实体的字段列表（用于 EXISTS 子查询）

---

### relationKind? \{#relationkind\}

```ts
relationKind?: "1:1" | "1:m" | "m:1" | "m:n";
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L180)

关系类型（1:1, 1:m, m:1, m:n）

---

### relationTarget? \{#relationtarget\}

```ts
relationTarget?: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L175)

关系目标实体名称

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L150)

是否必填

---

### type \{#type\}

```ts
type: PropertyType;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L140)

字段类型
