# EntityFormSnapshot

Defined in: [rx-model/src/entity-form/headless.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L28)

表单状态快照，消费方可以直接映射到自己的控件。

## Properties

### data \{#data\}

```ts
readonly data: EntityFormData;
```

Defined in: [rx-model/src/entity-form/headless.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L36)

当前表单值。

---

### dirty \{#dirty\}

```ts
readonly dirty: boolean;
```

Defined in: [rx-model/src/entity-form/headless.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L44)

数据是否相对最近一次输入发生变化。

---

### errors \{#errors\}

```ts
readonly errors: readonly FormFieldValidationError[];
```

Defined in: [rx-model/src/entity-form/headless.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L40)

当前字段错误。

---

### fields \{#fields\}

```ts
readonly fields: readonly FormFieldConfig[];
```

Defined in: [rx-model/src/entity-form/headless.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L32)

完整字段配置。

---

### fieldStates \{#fieldstates\}

```ts
readonly fieldStates: readonly EntityFormFieldSnapshot[];
```

Defined in: [rx-model/src/entity-form/headless.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L34)

每个字段当前值、错误、只读状态和默认展示文本。

---

### initialData \{#initialdata\}

```ts
readonly initialData: EntityFormData;
```

Defined in: [rx-model/src/entity-form/headless.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L38)

最近一次输入数据，用于取消。

---

### mode \{#mode\}

```ts
readonly mode: FormMode;
```

Defined in: [rx-model/src/entity-form/headless.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L30)

当前模式。

---

### readonly \{#readonly\}

```ts
readonly readonly: boolean;
```

Defined in: [rx-model/src/entity-form/headless.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L46)

view 模式或字段只读时为 true。

---

### valid \{#valid\}

```ts
readonly valid: boolean;
```

Defined in: [rx-model/src/entity-form/headless.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L42)

当前数据是否通过校验。
