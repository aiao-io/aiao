# EntityFieldConfig

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:24

实体字段配置

## Properties

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:28

显示名称

---

### encrypted? \{#encrypted\}

```ts
encrypted?: boolean;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:61

是否为加密列
仅在元数据声明 `encrypted: true` 时输出该键

---

### enumValues? \{#enumvalues\}

```ts
enumValues?: readonly string[];
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:40

枚举类型的可选值

---

### field \{#field\}

```ts
field: string;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:26

字段名

---

### format? \{#format\}

```ts
format?: FieldFormat;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:51

字段语义标注（只影响展示与控件选择，不改变运行时值类型）
仅在元数据声明 `format` 时输出该键

---

### keyValueSchema? \{#keyvalueschema\}

```ts
keyValueSchema?: Record<string, KeyValueSchemaEntry>;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:42

键值类型字段的 Schema

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:34

是否可为空

---

### options? \{#options\}

```ts
options?: Readonly<Record<string, FieldOptionDisplay>>;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:56

枚举/多选值的展示元数据（label / color / disabled），键是 `enum` 的子集
仅在元数据声明 `options` 时输出该键

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:32

是否只读

---

### relatedEntityName? \{#relatedentityname\}

```ts
relatedEntityName?: string;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:44

关系字段关联的实体名

---

### relatedNamespace? \{#relatednamespace\}

```ts
relatedNamespace?: string;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:46

关系字段关联实体的命名空间

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:36

是否必填

---

### type \{#type\}

```ts
type: EntityFieldType;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:30

字段类型

---

### unique? \{#unique\}

```ts
unique?: boolean;
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:38

是否唯一
