# RepositoryMethodsGenerator

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:279](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L279)

Repository 生成器
为所有 Entity 生成通用的 CRUD 属性和方法：get, find, findOne, save, remove 等

## Extends

- [`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md)

## Constructors

### Constructor

```ts
new RepositoryMethodsGenerator(): RepositoryMethodsGenerator;
```

#### Returns

`RepositoryMethodsGenerator`

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`constructor`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#constructor)

## Properties

### abstractEntityMetadata? \{#abstractentitymetadata\}

```ts
readonly abstractEntityMetadata?: ReadonlyMap<string, EntityMetadataOptions[]>;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L102)

本生成器负责的抽象实体基类元数据，键为基类名，值按「自身 → 祖先」顺序排列。

#### Remarks

抽象基类的装饰器实参通常是一个常量标识符（`@Entity(GRAPH_ENTITY_BASE_OPTIONS)`），
CLI 的静态求值取不到它的值；而基类元数据又必须在分析实体源码时就位，否则
`extends GraphEntityBase` 的实体直接报「无法静态求值」。

由生成器随身携带这份数据后，分析器按 [entityBaseModuleSpecifier](/api/rx-client-generator/interfaces/IRepositoryGenerator.md#entitybasemodulespecifier) 指向的包名
加基类名回填——生成器包因此不必为每个插件的基类反向依赖该插件。
只声明了本字段而没有 [entityBaseModuleSpecifier](/api/rx-client-generator/interfaces/IRepositoryGenerator.md#entitybasemodulespecifier) 的生成器不会被分析器采纳：
少了包名就只能按类名匹配，用户自己写的同名类会被顶替。

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`abstractEntityMetadata`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#abstractentitymetadata)

---

### entityBaseModuleSpecifier? \{#entitybasemodulespecifier\}

```ts
readonly entityBaseModuleSpecifier?: string;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L99)

实体运行时基类的来源模块；未设置时使用 @aiao/rx。

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`entityBaseModuleSpecifier`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#entitybasemodulespecifier)

---

### name \{#name\}

```ts
readonly name: string = 'Repository';
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:280](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L280)

Generator 名称
必须与 EntityMetadata.repository 字段匹配

#### Example

```ts
('Repository', 'TreeRepository', 'GraphRepository', 'GeoRepository');
```

#### Overrides

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`name`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#name)

## Methods

### addInstanceMethod() \{#addinstancemethod\}

```ts
protected addInstanceMethod(context, config): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:234](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L234)

共享工具：添加实例方法

#### Parameters

| Parameter           | Type                                                                          |
| ------------------- | ----------------------------------------------------------------------------- |
| `context`           | [`GeneratorContext`](/api/rx-client-generator/interfaces/GeneratorContext.md) |
| `config`            | \{ `docs`: `string`[]; `name`: `string`; `returnType`: `string`; \}           |
| `config.docs`       | `string`[]                                                                    |
| `config.name`       | `string`                                                                      |
| `config.returnType` | `string`                                                                      |

#### Returns

`void`

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`addInstanceMethod`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#addinstancemethod)

---

### addInstanceProperty() \{#addinstanceproperty\}

```ts
protected addInstanceProperty(context, config): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:252](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L252)

共享工具：添加实例函数属性

#### Parameters

| Parameter     | Type                                                                          |
| ------------- | ----------------------------------------------------------------------------- |
| `context`     | [`GeneratorContext`](/api/rx-client-generator/interfaces/GeneratorContext.md) |
| `config`      | \{ `docs`: `string`[]; `name`: `string`; `type`: `string`; \}                 |
| `config.docs` | `string`[]                                                                    |
| `config.name` | `string`                                                                      |
| `config.type` | `string`                                                                      |

#### Returns

`void`

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`addInstanceProperty`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#addinstanceproperty)

---

### addStaticMethod() \{#addstaticmethod\}

```ts
protected addStaticMethod(context, config): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L153)

共享工具：添加静态查询方法

#### Parameters

| Parameter                             | Type                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`                             | [`GeneratorContext`](/api/rx-client-generator/interfaces/GeneratorContext.md)                                                                                                                                                                                                                                                                                   |
| `config`                              | \{ `baseSignature?`: \{ `entityBase`: `string`; `options`: `string`; `parameterName?`: `string`; `returnType`: `string`; \}; `example?`: `string`; `method`: `string`; `metHodDoc?`: `string`; `options`: `string`; `optionsIsRequired?`: `boolean`; `registerOptions?`: `boolean`; `resultWrapper?`: `"Observable"` \| `"Promise"`; `returnType`: `string`; \} |
| `config.baseSignature?`               | \{ `entityBase`: `string`; `options`: `string`; `parameterName?`: `string`; `returnType`: `string`; \}                                                                                                                                                                                                                                                          |
| `config.baseSignature.entityBase`     | `string`                                                                                                                                                                                                                                                                                                                                                        |
| `config.baseSignature.options`        | `string`                                                                                                                                                                                                                                                                                                                                                        |
| `config.baseSignature.parameterName?` | `string`                                                                                                                                                                                                                                                                                                                                                        |
| `config.baseSignature.returnType`     | `string`                                                                                                                                                                                                                                                                                                                                                        |
| `config.example?`                     | `string`                                                                                                                                                                                                                                                                                                                                                        |
| `config.method`                       | `string`                                                                                                                                                                                                                                                                                                                                                        |
| `config.metHodDoc?`                   | `string`                                                                                                                                                                                                                                                                                                                                                        |
| `config.options`                      | `string`                                                                                                                                                                                                                                                                                                                                                        |
| `config.optionsIsRequired?`           | `boolean`                                                                                                                                                                                                                                                                                                                                                       |
| `config.registerOptions?`             | `boolean`                                                                                                                                                                                                                                                                                                                                                       |
| `config.resultWrapper?`               | `"Observable"` \| `"Promise"`                                                                                                                                                                                                                                                                                                                                   |
| `config.returnType`                   | `string`                                                                                                                                                                                                                                                                                                                                                        |

#### Returns

`void`

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`addStaticMethod`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#addstaticmethod)

---

### addTypeImport() \{#addtypeimport\}

```ts
protected addTypeImport(context, name): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L141)

登记一个类型导入，按本生成器的 [entityBaseModuleSpecifier](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#entitybasemodulespecifier) 分流。

#### Parameters

| Parameter | Type                                                                          |
| --------- | ----------------------------------------------------------------------------- |
| `context` | [`GeneratorContext`](/api/rx-client-generator/interfaces/GeneratorContext.md) |
| `name`    | `string`                                                                      |

#### Returns

`void`

#### Remarks

树实体的基类与配套选项类型（`TreeAdjacencyListEntityBase` / `FindTreeOptions`）在
`@aiao/rx-plugin-tree`；没有声明 specifier 的生成器一律落回 `@aiao/rx`。

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`addTypeImport`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#addtypeimport)

---

### declareSymbols() \{#declaresymbols\}

```ts
declareSymbols(metadata): RepositoryGeneratorSymbols;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:283](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L283)

#### Parameters

| Parameter  | Type                                                       |
| ---------- | ---------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) |

#### Returns

[`RepositoryGeneratorSymbols`](/api/rx-client-generator/interfaces/RepositoryGeneratorSymbols.md)

#### Inherit Doc

---

### generate() \{#generate\}

```ts
generate(context): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L104)

生成 Repository 特有的属性和方法

#### Parameters

| Parameter | Type                                                                          | Description |
| --------- | ----------------------------------------------------------------------------- | ----------- |
| `context` | [`GeneratorContext`](/api/rx-client-generator/interfaces/GeneratorContext.md) | 生成上下文  |

#### Returns

`void`

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`generate`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#generate)

---

### generateMethods() \{#generatemethods\}

```ts
protected generateMethods(context): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:294](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L294)

子类实现：生成具体的 Repository 方法

#### Parameters

| Parameter | Type                                                                          |
| --------- | ----------------------------------------------------------------------------- |
| `context` | [`GeneratorContext`](/api/rx-client-generator/interfaces/GeneratorContext.md) |

#### Returns

`void`

#### Overrides

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`generateMethods`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#generatemethods)

---

### generateProperties() \{#generateproperties\}

```ts
protected generateProperties(context): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L125)

生成器钩子：生成特定的 Repository 属性
子类可选择性覆盖此方法，生成特定的计算属性、索引等

#### Parameters

| Parameter | Type                                                                          |
| --------- | ----------------------------------------------------------------------------- |
| `context` | [`GeneratorContext`](/api/rx-client-generator/interfaces/GeneratorContext.md) |

#### Returns

`void`

#### Example

```typescript
// Tree Generator 可能需要生成树级别缓存属性
protected generateProperties(context: GeneratorContext): void {
  context.classProperties.push({
    name: 'maxDepth',
    type: 'number',
    isReadonly: true
  });
}
```

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`generateProperties`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#generateproperties)

---

### getIdType() \{#getidtype\}

```ts
protected getIdType(metadata): IdType;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:270](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L270)

共享工具:获取 ID 类型

#### Parameters

| Parameter  | Type                                                                               |
| ---------- | ---------------------------------------------------------------------------------- |
| `metadata` | `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt; |

#### Returns

`IdType`

#### Inherited from

[`RepositoryGeneratorBase`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md).[`getIdType`](/api/rx-client-generator/classes/RepositoryGeneratorBase.md#getidtype)
