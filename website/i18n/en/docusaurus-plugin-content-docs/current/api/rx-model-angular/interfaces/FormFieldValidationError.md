# FormFieldValidationError

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:82

表单字段校验错误

## Properties

### field \{#field\}

```ts
field: string;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:84

出错字段名

---

### message \{#message\}

```ts
message: string;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:86

错误提示信息

---

### reason? \{#reason\}

```ts
reason?: object;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:88

用于按当前语言重新生成文案的确定性校验来源。

#### kind

```ts
kind: 'validation' | 'parse';
```

区分字段约束校验与输入解析失败。

#### value

```ts
value: unknown;
```

产生该错误时的原始字段值。
