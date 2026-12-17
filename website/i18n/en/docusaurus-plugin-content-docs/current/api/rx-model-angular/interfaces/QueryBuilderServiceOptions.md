---
sidebar_label: 'QueryBuilderServiceOptions⟨T⟩'
---

# QueryBuilderServiceOptions`<T>`

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:13

QueryBuilderService 选项

## Extended by

- [`QueryBuilderControllerOptions`](/api/rx-model-angular/interfaces/QueryBuilderControllerOptions.md)

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Properties

### config? \{#config\}

```ts
config?: QueryBuilderConfig<T>;
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:31

配置选项

---

### fields? \{#fields\}

```ts
fields?: FieldMetadata[];
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:27

字段元数据

---

### i18n? \{#i18n\}

```ts
i18n?: ModelI18n;
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:15

文案运行时。

---

### initialQuery? \{#initialquery\}

```ts
initialQuery?: RuleGroup<T>;
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:23

初始 AiaoRx Query

---

### initialState? \{#initialstate\}

```ts
initialState?: QueryBuilderState<T>;
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:19

初始查询状态

---

### operatorRegistry? \{#operatorregistry\}

```ts
operatorRegistry?: OperatorRegistry;
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:35

自定义操作符注册表

---

### queryConverter? \{#queryconverter\}

```ts
queryConverter?: QueryConverter<T>;
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:43

自定义转换器

---

### validationService? \{#validationservice\}

```ts
validationService?: ValidationService;
```

Defined in: packages/rx-model/dist/query-builder/services/query-builder.service.d.ts:39

自定义校验服务
