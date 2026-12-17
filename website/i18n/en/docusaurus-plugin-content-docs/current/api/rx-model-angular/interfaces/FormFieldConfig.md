# FormFieldConfig

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:10

表单字段配置

## Properties

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:14

显示名称

---

### encrypted? \{#encrypted\}

```ts
encrypted?: boolean;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:38

是否为加密列

---

### enumValues? \{#enumvalues\}

```ts
enumValues?: readonly string[];
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:26

枚举类型的可选值

---

### field \{#field\}

```ts
field: string;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:12

字段名

---

### format? \{#format\}

```ts
format?: FieldFormat;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:34

字段语义标注（只影响展示与控件选择，不改变运行时值类型）

---

### helpText? \{#helptext\}

```ts
helpText?: string;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:46

帮助文本

---

### hidden? \{#hidden\}

```ts
hidden?: boolean;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:40

是否隐藏

---

### keyValueSchema? \{#keyvalueschema\}

```ts
keyValueSchema?: Record<string, KeyValueSchemaEntry>;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:28

键值类型字段的 Schema

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:20

是否可为空

---

### options? \{#options\}

```ts
options?: Readonly<Record<string, FieldOptionDisplay>>;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:36

枚举/多选值的展示元数据（label / color / disabled）

---

### order? \{#order\}

```ts
order?: number;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:42

排序权重

---

### placeholder? \{#placeholder\}

```ts
placeholder?: string;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:44

占位提示

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:18

是否只读

---

### relatedEntityName? \{#relatedentityname\}

```ts
relatedEntityName?: string;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:30

关系字段关联的实体名

---

### relatedNamespace? \{#relatednamespace\}

```ts
relatedNamespace?: string;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:32

关系字段关联实体的命名空间

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:22

是否必填

---

### span? \{#span\}

```ts
span?: 1 | 2;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:48

占据的栅格列数（1 或 2）

---

### type \{#type\}

```ts
type: EntityFieldType;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:16

字段类型

---

### unique? \{#unique\}

```ts
unique?: boolean;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:24

是否唯一
