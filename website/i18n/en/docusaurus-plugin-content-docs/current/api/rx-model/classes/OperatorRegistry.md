# OperatorRegistry

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L31)

操作符注册表服务
管理可用操作符及其元数据

## Constructors

### Constructor

```ts
new OperatorRegistry(options?): OperatorRegistry;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L42)

#### Parameters

| Parameter  | Type                                                                             | Description          |
| ---------- | -------------------------------------------------------------------------------- | -------------------- |
| `options?` | [`OperatorRegistryOptions`](/api/rx-model/interfaces/OperatorRegistryOptions.md) | 初始注册的操作符集合 |

#### Returns

`OperatorRegistry`

## Accessors

### size \{#size\}

#### Get Signature

```ts
get size(): number;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L37)

获取操作符数量

##### Returns

`number`

## Methods

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L203)

清空所有操作符

#### Returns

`void`

---

### get() \{#get\}

```ts
get(key): OperatorDefinition | undefined;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L106)

获取操作符定义

#### Parameters

| Parameter | Type                                                         | Description |
| --------- | ------------------------------------------------------------ | ----------- |
| `key`     | [`OperatorName`](/api/rx-model/type-aliases/OperatorName.md) | 操作符键值  |

#### Returns

[`OperatorDefinition`](/api/rx-model/interfaces/OperatorDefinition.md) \| `undefined`

操作符定义或 undefined

---

### getAll() \{#getall\}

```ts
getAll(): OperatorDefinition[];
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L115)

获取所有操作符

#### Returns

[`OperatorDefinition`](/api/rx-model/interfaces/OperatorDefinition.md)[]

所有操作符定义数组

---

### getForField() \{#getforfield\}

```ts
getForField(field): OperatorDefinition[];
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L141)

根据字段元数据获取适用的操作符

#### Parameters

| Parameter | Type                                                         | Description |
| --------- | ------------------------------------------------------------ | ----------- |
| `field`   | [`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md) | 字段元数据  |

#### Returns

[`OperatorDefinition`](/api/rx-model/interfaces/OperatorDefinition.md)[]

适用的操作符数组

---

### getForType() \{#getfortype\}

```ts
getForType(fieldType): OperatorDefinition[];
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L131)

根据字段类型获取适用的操作符

#### Parameters

| Parameter   | Type                                                         | Description |
| ----------- | ------------------------------------------------------------ | ----------- |
| `fieldType` | [`PropertyType`](/api/rx-model/type-aliases/PropertyType.md) | 字段类型    |

#### Returns

[`OperatorDefinition`](/api/rx-model/interfaces/OperatorDefinition.md)[]

适用的操作符数组

#### Example

```typescript
const stringOperators = registry.getForType('string');
// [{ key: '=', ... }, { key: 'contains', ... }, ...]
```

---

### getValueType() \{#getvaluetype\}

```ts
getValueType(operatorKey): "array" | "single" | "range" | "none" | "subquery" | undefined;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:195](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L195)

获取操作符的值类型

#### Parameters

| Parameter     | Type                                                         | Description |
| ------------- | ------------------------------------------------------------ | ----------- |
| `operatorKey` | [`OperatorName`](/api/rx-model/type-aliases/OperatorName.md) | 操作符键值  |

#### Returns

`"array"` \| `"single"` \| `"range"` \| `"none"` \| `"subquery"` \| `undefined`

值类型

---

### isOperatorSupportedForField() \{#isoperatorsupportedforfield\}

```ts
isOperatorSupportedForField(operatorKey, field): boolean;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:185](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L185)

检查操作符是否支持指定字段

#### Parameters

| Parameter     | Type                                                         | Description |
| ------------- | ------------------------------------------------------------ | ----------- |
| `operatorKey` | [`OperatorName`](/api/rx-model/type-aliases/OperatorName.md) | 操作符键值  |
| `field`       | [`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md) | 字段元数据  |

#### Returns

`boolean`

是否支持

---

### isOperatorSupportedForType() \{#isoperatorsupportedfortype\}

```ts
isOperatorSupportedForType(operatorKey, fieldType): boolean;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L173)

检查操作符是否支持指定类型

#### Parameters

| Parameter     | Type                                                         | Description |
| ------------- | ------------------------------------------------------------ | ----------- |
| `operatorKey` | [`OperatorName`](/api/rx-model/type-aliases/OperatorName.md) | 操作符键值  |
| `fieldType`   | [`PropertyType`](/api/rx-model/type-aliases/PropertyType.md) | 字段类型    |

#### Returns

`boolean`

是否支持

---

### register() \{#register\}

```ts
register(operator): void;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L75)

注册新操作符

#### Parameters

| Parameter  | Type                                                                   | Description |
| ---------- | ---------------------------------------------------------------------- | ----------- |
| `operator` | [`OperatorDefinition`](/api/rx-model/interfaces/OperatorDefinition.md) | 操作符定义  |

#### Returns

`void`

#### Example

```typescript
registry.register({
  key: 'contains',
  label: '包含',
  applicableTypes: ['string'],
  valueType: 'single'
});
```

---

### registerMany() \{#registermany\}

```ts
registerMany(operators): void;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L84)

批量注册操作符

#### Parameters

| Parameter   | Type                                                                     | Description    |
| ----------- | ------------------------------------------------------------------------ | -------------- |
| `operators` | [`OperatorDefinition`](/api/rx-model/interfaces/OperatorDefinition.md)[] | 操作符定义数组 |

#### Returns

`void`

---

### reset() \{#reset\}

```ts
reset(): void;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L210)

重置为默认操作符

#### Returns

`void`

---

### unregister() \{#unregister\}

```ts
unregister(key): boolean;
```

Defined in: [rx-model/src/query-builder/services/operator-registry.service.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/operator-registry.service.ts#L96)

移除操作符

#### Parameters

| Parameter | Type                                                         | Description |
| --------- | ------------------------------------------------------------ | ----------- |
| `key`     | [`OperatorName`](/api/rx-model/type-aliases/OperatorName.md) | 操作符键值  |

#### Returns

`boolean`

是否成功移除
