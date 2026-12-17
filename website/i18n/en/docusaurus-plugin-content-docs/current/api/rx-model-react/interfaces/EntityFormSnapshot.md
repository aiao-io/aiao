# EntityFormSnapshot

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:5

表单状态快照，消费方可以直接映射到自己的控件。

## Properties

### data \{#data\}

```ts
readonly data: EntityFormData;
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:13

当前表单值。

---

### dirty \{#dirty\}

```ts
readonly dirty: boolean;
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:21

数据是否相对最近一次输入发生变化。

---

### errors \{#errors\}

```ts
readonly errors: readonly FormFieldValidationError[];
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:17

当前字段错误。

---

### fields \{#fields\}

```ts
readonly fields: readonly FormFieldConfig[];
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:9

完整字段配置。

---

### fieldStates \{#fieldstates\}

```ts
readonly fieldStates: readonly EntityFormFieldSnapshot[];
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:11

每个字段当前值、错误、只读状态和默认展示文本。

---

### initialData \{#initialdata\}

```ts
readonly initialData: EntityFormData;
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:15

最近一次输入数据，用于取消。

---

### mode \{#mode\}

```ts
readonly mode: FormMode;
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:7

当前模式。

---

### readonly \{#readonly\}

```ts
readonly readonly: boolean;
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:23

view 模式或字段只读时为 true。

---

### valid \{#valid\}

```ts
readonly valid: boolean;
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:19

当前数据是否通过校验。
