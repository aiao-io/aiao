# SchemaParserOptions

Defined in: [rx-model/src/query-builder/services/schema-parser.service.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/schema-parser.service.ts#L31)

解析器配置选项

## Properties

### displayNameGenerator? \{#displaynamegenerator\}

```ts
displayNameGenerator?: (fieldName, metadata?) => string;
```

Defined in: [rx-model/src/query-builder/services/schema-parser.service.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/schema-parser.service.ts#L64)

自定义显示名称生成器

#### Parameters

| Parameter               | Type                            |
| ----------------------- | ------------------------------- |
| `fieldName`             | `string`                        |
| `metadata?`             | \{ `displayName?`: `string`; \} |
| `metadata.displayName?` | `string`                        |

#### Returns

`string`

---

### entityMetadataMap? \{#entitymetadatamap\}

```ts
entityMetadataMap?: Map<string, Readonly<EntityMetadataType>>;
```

Defined in: [rx-model/src/query-builder/services/schema-parser.service.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/schema-parser.service.ts#L54)

实体元数据映射（用于解析关系字段的目标实体字段）
键为实体名称，值为实体元数据

---

### fieldFilter? \{#fieldfilter\}

```ts
fieldFilter?: (field) => boolean;
```

Defined in: [rx-model/src/query-builder/services/schema-parser.service.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/schema-parser.service.ts#L59)

自定义字段过滤器

#### Parameters

| Parameter | Type                                                         |
| --------- | ------------------------------------------------------------ |
| `field`   | [`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md) |

#### Returns

`boolean`

---

### includeComputedProperties? \{#includecomputedproperties\}

```ts
includeComputedProperties?: boolean;
```

Defined in: [rx-model/src/query-builder/services/schema-parser.service.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/schema-parser.service.ts#L42)

是否包含计算属性

#### Default

```ts
false;
```

---

### includeForeignKeys? \{#includeforeignkeys\}

```ts
includeForeignKeys?: boolean;
```

Defined in: [rx-model/src/query-builder/services/schema-parser.service.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/schema-parser.service.ts#L36)

是否包含外键字段

#### Default

```ts
false;
```

---

### includeRelations? \{#includerelations\}

```ts
includeRelations?: boolean;
```

Defined in: [rx-model/src/query-builder/services/schema-parser.service.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/schema-parser.service.ts#L48)

是否包含关系字段（用于 EXISTS 操作符）

#### Default

```ts
false;
```
