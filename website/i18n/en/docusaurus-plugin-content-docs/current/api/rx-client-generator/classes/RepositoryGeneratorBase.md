# RepositoryGeneratorBase

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L95)

基础 Repository 生成器（抽象基类）
提供通用工具方法，子类继承后生成各自的 Repository 属性和方法

## Extended by

- [`RepositoryMethodsGenerator`](/api/rx-client-generator/classes/RepositoryMethodsGenerator.md)

## Implements

- [`IRepositoryGenerator`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md)

## Constructors

### Constructor

```ts
new RepositoryGeneratorBase(): RepositoryGeneratorBase;
```

#### Returns

`RepositoryGeneratorBase`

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

#### Implementation of

[`IRepositoryGenerator`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md).[`abstractEntityMetadata`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md#abstractentitymetadata)

---

### entityBaseModuleSpecifier? \{#entitybasemodulespecifier\}

```ts
readonly entityBaseModuleSpecifier?: string;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L99)

实体运行时基类的来源模块；未设置时使用 @aiao/rx。

#### Implementation of

[`IRepositoryGenerator`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md).[`entityBaseModuleSpecifier`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md#entitybasemodulespecifier)

---

### name \{#name\}

```ts
abstract readonly name: string;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L96)

Generator 名称
必须与 EntityMetadata.repository 字段匹配

#### Example

```ts
('Repository', 'TreeRepository', 'GraphRepository', 'GeoRepository');
```

#### Implementation of

[`IRepositoryGenerator`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md).[`name`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md#name)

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

---

### addTypeImport() \{#addtypeimport\}

```ts
protected addTypeImport(context, name): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L141)

登记一个类型导入，按本生成器的 [entityBaseModuleSpecifier](#entitybasemodulespecifier) 分流。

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

#### Implementation of

[`IRepositoryGenerator`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md).[`generate`](/api/rx-client-generator/interfaces/IRepositoryGenerator.md#generate)

---

### generateMethods() \{#generatemethods\}

```ts
abstract protected generateMethods(context): void;
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L132)

子类实现：生成具体的 Repository 方法

#### Parameters

| Parameter | Type                                                                          |
| --------- | ----------------------------------------------------------------------------- |
| `context` | [`GeneratorContext`](/api/rx-client-generator/interfaces/GeneratorContext.md) |

#### Returns

`void`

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
