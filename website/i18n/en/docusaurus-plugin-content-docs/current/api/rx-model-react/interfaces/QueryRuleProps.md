# QueryRuleProps

Defined in: [rx-model-react/src/query-builder/query-rule/query-rule.tsx:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-rule/query-rule.tsx#L27)

[QueryRule](/api/rx-model-react/functions/QueryRule.md) 的 props。

## Properties

### errors? \{#errors\}

```ts
errors?: ValidationError[];
```

Defined in: [rx-model-react/src/query-builder/query-rule/query-rule.tsx:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-rule/query-rule.tsx#L33)

校验错误列表。

---

### fields \{#fields\}

```ts
fields: FieldMetadata[];
```

Defined in: [rx-model-react/src/query-builder/query-rule/query-rule.tsx:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-rule/query-rule.tsx#L31)

字段列表。

---

### onRemove? \{#onremove\}

```ts
onRemove?: () => void;
```

Defined in: [rx-model-react/src/query-builder/query-rule/query-rule.tsx:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-rule/query-rule.tsx#L37)

删除规则。

#### Returns

`void`

---

### onUpdate? \{#onupdate\}

```ts
onUpdate?: (event) => void;
```

Defined in: [rx-model-react/src/query-builder/query-rule/query-rule.tsx:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-rule/query-rule.tsx#L35)

规则更新。

#### Parameters

| Parameter       | Type                                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `event`         | \{ `id`: `string`; `updates`: `Partial`&lt;[`UIRuleWithWhere`](/api/rx-model-react/type-aliases/UIRuleWithWhere.md)&gt;; \} |
| `event.id`      | `string`                                                                                                                    |
| `event.updates` | `Partial`&lt;[`UIRuleWithWhere`](/api/rx-model-react/type-aliases/UIRuleWithWhere.md)&gt;                                   |

#### Returns

`void`

---

### rule \{#rule\}

```ts
rule: UIRuleWithWhere;
```

Defined in: [rx-model-react/src/query-builder/query-rule/query-rule.tsx:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-rule/query-rule.tsx#L29)

规则。
