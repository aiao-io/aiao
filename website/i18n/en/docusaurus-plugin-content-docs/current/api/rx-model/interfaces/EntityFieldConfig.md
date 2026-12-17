# EntityFieldConfig

Defined in: [rx-model/src/entity-field.utils.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L58)

实体字段配置

## Properties

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: [rx-model/src/entity-field.utils.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L62)

显示名称

---

### encrypted? \{#encrypted\}

```ts
encrypted?: boolean;
```

Defined in: [rx-model/src/entity-field.utils.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L95)

是否为加密列
仅在元数据声明 `encrypted: true` 时输出该键

---

### enumValues? \{#enumvalues\}

```ts
enumValues?: readonly string[];
```

Defined in: [rx-model/src/entity-field.utils.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L74)

枚举类型的可选值

---

### field \{#field\}

```ts
field: string;
```

Defined in: [rx-model/src/entity-field.utils.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L60)

字段名

---

### format? \{#format\}

```ts
format?: FieldFormat;
```

Defined in: [rx-model/src/entity-field.utils.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L85)

字段语义标注（只影响展示与控件选择，不改变运行时值类型）
仅在元数据声明 `format` 时输出该键

---

### keyValueSchema? \{#keyvalueschema\}

```ts
keyValueSchema?: Record<string, KeyValueSchemaEntry>;
```

Defined in: [rx-model/src/entity-field.utils.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L76)

键值类型字段的 Schema

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: [rx-model/src/entity-field.utils.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L68)

是否可为空

---

### options? \{#options\}

```ts
options?: Readonly<Record<string, FieldOptionDisplay>>;
```

Defined in: [rx-model/src/entity-field.utils.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L90)

枚举/多选值的展示元数据（label / color / disabled），键是 `enum` 的子集
仅在元数据声明 `options` 时输出该键

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: [rx-model/src/entity-field.utils.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L66)

是否只读

---

### relatedEntityName? \{#relatedentityname\}

```ts
relatedEntityName?: string;
```

Defined in: [rx-model/src/entity-field.utils.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L78)

关系字段关联的实体名

---

### relatedNamespace? \{#relatednamespace\}

```ts
relatedNamespace?: string;
```

Defined in: [rx-model/src/entity-field.utils.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L80)

关系字段关联实体的命名空间

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: [rx-model/src/entity-field.utils.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L70)

是否必填

---

### type \{#type\}

```ts
type: EntityFieldType;
```

Defined in: [rx-model/src/entity-field.utils.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L64)

字段类型

---

### unique? \{#unique\}

```ts
unique?: boolean;
```

Defined in: [rx-model/src/entity-field.utils.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L72)

是否唯一
