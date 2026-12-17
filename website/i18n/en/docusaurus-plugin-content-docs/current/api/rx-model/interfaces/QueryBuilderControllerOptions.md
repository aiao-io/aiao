---
sidebar_label: 'QueryBuilderControllerOptions⟨T⟩'
---

# QueryBuilderControllerOptions`<T>`

Defined in: [rx-model/src/query-builder/services/headless.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L35)

创建查询状态机的选项。

## Extends

- [`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md)&lt;`T`&gt;

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Properties

### config? \{#config\}

```ts
config?: QueryBuilderConfig<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L49)

配置选项

#### Inherited from

[`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md).[`config`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md#config)

---

### fields? \{#fields\}

```ts
fields?: FieldMetadata[];
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L44)

字段元数据

#### Inherited from

[`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md).[`fields`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md#fields)

---

### i18n? \{#i18n\}

```ts
i18n?: ModelI18n;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L30)

文案运行时。

#### Inherited from

[`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md).[`i18n`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md#i18n)

---

### initialQuery? \{#initialquery\}

```ts
initialQuery?: RuleGroup<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L39)

初始 AiaoRx Query

#### Inherited from

[`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md).[`initialQuery`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md#initialquery)

---

### initialState? \{#initialstate\}

```ts
initialState?: QueryBuilderState<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L34)

初始查询状态

#### Inherited from

[`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md).[`initialState`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md#initialstate)

---

### operatorRegistry? \{#operatorregistry\}

```ts
operatorRegistry?: OperatorRegistry;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L54)

自定义操作符注册表

#### Inherited from

[`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md).[`operatorRegistry`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md#operatorregistry)

---

### queryConverter? \{#queryconverter\}

```ts
queryConverter?: QueryConverter<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L64)

自定义转换器

#### Inherited from

[`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md).[`queryConverter`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md#queryconverter)

---

### readonly? \{#readonly\}

```ts
readonly readonly?: boolean;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L36)

---

### validationService? \{#validationservice\}

```ts
validationService?: ValidationService;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L59)

自定义校验服务

#### Inherited from

[`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md).[`validationService`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md#validationservice)
