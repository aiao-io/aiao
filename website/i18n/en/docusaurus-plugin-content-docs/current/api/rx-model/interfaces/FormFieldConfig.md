# FormFieldConfig

Defined in: [rx-model/src/entity-form/interfaces.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L16)

表单字段配置

## Properties

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L20)

显示名称

---

### encrypted? \{#encrypted\}

```ts
encrypted?: boolean;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L44)

是否为加密列

---

### enumValues? \{#enumvalues\}

```ts
enumValues?: readonly string[];
```

Defined in: [rx-model/src/entity-form/interfaces.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L32)

枚举类型的可选值

---

### field \{#field\}

```ts
field: string;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L18)

字段名

---

### format? \{#format\}

```ts
format?: FieldFormat;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L40)

字段语义标注（只影响展示与控件选择，不改变运行时值类型）

---

### helpText? \{#helptext\}

```ts
helpText?: string;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L52)

帮助文本

---

### hidden? \{#hidden\}

```ts
hidden?: boolean;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L46)

是否隐藏

---

### keyValueSchema? \{#keyvalueschema\}

```ts
keyValueSchema?: Record<string, KeyValueSchemaEntry>;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L34)

键值类型字段的 Schema

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L26)

是否可为空

---

### options? \{#options\}

```ts
options?: Readonly<Record<string, FieldOptionDisplay>>;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L42)

枚举/多选值的展示元数据（label / color / disabled）

---

### order? \{#order\}

```ts
order?: number;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L48)

排序权重

---

### placeholder? \{#placeholder\}

```ts
placeholder?: string;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L50)

占位提示

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L24)

是否只读

---

### relatedEntityName? \{#relatedentityname\}

```ts
relatedEntityName?: string;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L36)

关系字段关联的实体名

---

### relatedNamespace? \{#relatednamespace\}

```ts
relatedNamespace?: string;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L38)

关系字段关联实体的命名空间

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L28)

是否必填

---

### span? \{#span\}

```ts
span?: 1 | 2;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L54)

占据的栅格列数（1 或 2）

---

### type \{#type\}

```ts
type: EntityFieldType;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L22)

字段类型

---

### unique? \{#unique\}

```ts
unique?: boolean;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L30)

是否唯一
