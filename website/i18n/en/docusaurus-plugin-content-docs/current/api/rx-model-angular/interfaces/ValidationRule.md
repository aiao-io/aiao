# ValidationRule

Defined in: packages/rx-model/dist/query-builder/models/validation.interface.d.ts:6

验证规则

## Properties

### appliesTo? \{#appliesto\}

```ts
appliesTo?: PropertyType[];
```

Defined in: packages/rx-model/dist/query-builder/models/validation.interface.d.ts:14

适用的字段类型（可选，undefined 表示适用于所有类型）

---

### message \{#message\}

```ts
message: string;
```

Defined in: packages/rx-model/dist/query-builder/models/validation.interface.d.ts:18

错误消息

---

### messageKey? \{#messagekey\}

```ts
messageKey?: string;
```

Defined in: packages/rx-model/dist/query-builder/models/validation.interface.d.ts:20

内置文案目录键。

---

### name \{#name\}

```ts
name: string;
```

Defined in: packages/rx-model/dist/query-builder/models/validation.interface.d.ts:10

规则名称

---

### validate \{#validate\}

```ts
validate: context => boolean;
```

Defined in: packages/rx-model/dist/query-builder/models/validation.interface.d.ts:25

验证函数

#### Parameters

| Parameter | Type                                                                         |
| --------- | ---------------------------------------------------------------------------- |
| `context` | [`ValidationContext`](/api/rx-model-angular/interfaces/ValidationContext.md) |

#### Returns

`boolean`

true 表示通过，false 表示失败
