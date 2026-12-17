# ValidationService

Defined in: [rx-model/src/query-builder/services/validation.service.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/validation.service.ts#L101)

校验服务
负责验证 QueryBuilder 规则和值

## Constructors

### Constructor

```ts
new ValidationService(options?): ValidationService;
```

Defined in: [rx-model/src/query-builder/services/validation.service.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/validation.service.ts#L107)

#### Parameters

| Parameter  | Type                                                                               | Description                  |
| ---------- | ---------------------------------------------------------------------------------- | ---------------------------- |
| `options?` | [`ValidationServiceOptions`](/api/rx-model/interfaces/ValidationServiceOptions.md) | 校验服务配置（自定义规则等） |

#### Returns

`ValidationService`

## Methods

### getRules() \{#getrules\}

```ts
getRules(): ValidationRule[];
```

Defined in: [rx-model/src/query-builder/services/validation.service.ts:274](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/validation.service.ts#L274)

获取所有校验规则

#### Returns

[`ValidationRule`](/api/rx-model/interfaces/ValidationRule.md)[]

---

### registerRule() \{#registerrule\}

```ts
registerRule(rule): void;
```

Defined in: [rx-model/src/query-builder/services/validation.service.ts:260](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/validation.service.ts#L260)

注册自定义校验规则

#### Parameters

| Parameter | Type                                                           |
| --------- | -------------------------------------------------------------- |
| `rule`    | [`ValidationRule`](/api/rx-model/interfaces/ValidationRule.md) |

#### Returns

`void`

---

### unregisterRule() \{#unregisterrule\}

```ts
unregisterRule(name): boolean;
```

Defined in: [rx-model/src/query-builder/services/validation.service.ts:267](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/validation.service.ts#L267)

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

Defined in: [rx-model/src/query-builder/services/validation.service.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/validation.service.ts#L224)

校验整个规则组

#### Parameters

| Parameter | Type                                                                                |
| --------- | ----------------------------------------------------------------------------------- |
| `group`   | [`ValidationGroupInput`](/api/rx-model/type-aliases/ValidationGroupInput.md)        |
| `fields`  | `Map`&lt;`string`, [`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md)&gt; |

#### Returns

[`ValidationResult`](/api/rx-model/interfaces/ValidationResult.md)

---

### validateRule() \{#validaterule\}

```ts
validateRule(rule, field): ValidationResult;
```

Defined in: [rx-model/src/query-builder/services/validation.service.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/validation.service.ts#L124)

校验单条规则

#### Parameters

| Parameter | Type                                                         |
| --------- | ------------------------------------------------------------ |
| `rule`    | `ValidationRuleInput`                                        |
| `field`   | [`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md) |

#### Returns

[`ValidationResult`](/api/rx-model/interfaces/ValidationResult.md)
