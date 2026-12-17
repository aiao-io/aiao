# ValidationService

Defined in: packages/rx-model/dist/query-builder/services/validation.service.d.ts:50

校验服务
负责验证 QueryBuilder 规则和值

## Constructors

### Constructor

```ts
new ValidationService(options?): ValidationService;
```

Defined in: packages/rx-model/dist/query-builder/services/validation.service.d.ts:55

#### Parameters

| Parameter  | Type                                                                                       | Description                  |
| ---------- | ------------------------------------------------------------------------------------------ | ---------------------------- |
| `options?` | [`ValidationServiceOptions`](/api/rx-model-angular/interfaces/ValidationServiceOptions.md) | 校验服务配置（自定义规则等） |

#### Returns

`ValidationService`

## Methods

### getRules() \{#getrules\}

```ts
getRules(): ValidationRule[];
```

Defined in: packages/rx-model/dist/query-builder/services/validation.service.d.ts:75

获取所有校验规则

#### Returns

[`ValidationRule`](/api/rx-model-angular/interfaces/ValidationRule.md)[]

---

### registerRule() \{#registerrule\}

```ts
registerRule(rule): void;
```

Defined in: packages/rx-model/dist/query-builder/services/validation.service.d.ts:67

注册自定义校验规则

#### Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `rule`    | [`ValidationRule`](/api/rx-model-angular/interfaces/ValidationRule.md) |

#### Returns

`void`

---

### unregisterRule() \{#unregisterrule\}

```ts
unregisterRule(name): boolean;
```

Defined in: packages/rx-model/dist/query-builder/services/validation.service.d.ts:71

移除校验规则

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`boolean`

---

### validateGroup() \{#validategroup\}

```ts
validateGroup(group, fields): ValidationResult;
```

Defined in: packages/rx-model/dist/query-builder/services/validation.service.d.ts:63

校验整个规则组

#### Parameters

| Parameter | Type                                                                                        |
| --------- | ------------------------------------------------------------------------------------------- |
| `group`   | [`ValidationGroupInput`](/api/rx-model-angular/type-aliases/ValidationGroupInput.md)        |
| `fields`  | `Map`&lt;`string`, [`FieldMetadata`](/api/rx-model-angular/interfaces/FieldMetadata.md)&gt; |

#### Returns

[`ValidationResult`](/api/rx-model-angular/interfaces/ValidationResult.md)

---

### validateRule() \{#validaterule\}

```ts
validateRule(rule, field): ValidationResult;
```

Defined in: packages/rx-model/dist/query-builder/services/validation.service.d.ts:59

校验单条规则

#### Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `rule`    | `ValidationRuleInput`                                                |
| `field`   | [`FieldMetadata`](/api/rx-model-angular/interfaces/FieldMetadata.md) |

#### Returns

[`ValidationResult`](/api/rx-model-angular/interfaces/ValidationResult.md)
