# FieldMetadata

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:112

字段元数据

## Properties

### description? \{#description\}

```ts
description?: string;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:128

字段描述

---

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:120

显示名称

---

### enum? \{#enum\}

```ts
enum?: unknown[];
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:140

枚举值（如果适用）

---

### isRelation? \{#isrelation\}

```ts
isRelation?: boolean;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:148

是否是关系字段

---

### keyValueFields? \{#keyvaluefields\}

```ts
keyValueFields?: FieldMetadata[];
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:164

keyValue 子属性字段列表（用于嵌套属性查询）

---

### name \{#name\}

```ts
name: string;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:116

字段名称

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:136

是否可空

---

### pattern? \{#pattern\}

```ts
pattern?: string;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:144

正则验证（字符串类型）

---

### relationFields? \{#relationfields\}

```ts
relationFields?: FieldMetadata[];
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:160

关系目标实体的字段列表（用于 EXISTS 子查询）

---

### relationKind? \{#relationkind\}

```ts
relationKind?: "1:1" | "1:m" | "m:1" | "m:n";
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:156

关系类型（1:1, 1:m, m:1, m:n）

---

### relationTarget? \{#relationtarget\}

```ts
relationTarget?: string;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:152

关系目标实体名称

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:132

是否必填

---

### type \{#type\}

```ts
type: PropertyType;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:124

字段类型
