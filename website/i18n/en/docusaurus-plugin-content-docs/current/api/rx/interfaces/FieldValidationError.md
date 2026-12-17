# FieldValidationError

Defined in: [rx/src/entity/entity-value.utils.ts:234](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L234)

字段值校验失败的描述。

## Remarks

`rule` 与 `value` 只由 [validateFieldValue](/api/rx/functions/validateFieldValue.md) 产出；冻结的
[validateEntityFieldValue](/api/rx/functions/validateEntityFieldValue.md) 永远只返回 `field` 与 `message` 两个键。

## Properties

### field \{#field\}

```ts
field: string;
```

Defined in: [rx/src/entity/entity-value.utils.ts:236](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L236)

字段的物理名

---

### message \{#message\}

```ts
message: string;
```

Defined in: [rx/src/entity/entity-value.utils.ts:238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L238)

面向用户的错误文案

---

### rule? \{#rule\}

```ts
rule?: FieldValidationRule;
```

Defined in: [rx/src/entity/entity-value.utils.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L240)

命中的规则标识，供调用方做程序化分支

---

### value? \{#value\}

```ts
value?: JsonValue;
```

Defined in: [rx/src/entity/entity-value.utils.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L242)

触发失败的值，已规范化为 JSON-safe 形态；无法安全转换或字段加密时该键不存在
