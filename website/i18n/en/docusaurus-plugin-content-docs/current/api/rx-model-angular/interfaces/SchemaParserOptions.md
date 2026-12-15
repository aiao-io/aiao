# SchemaParserOptions

Defined in: packages/rx-model/dist/query-builder/services/schema-parser.service.d.ts:6

解析器配置选项

## Properties

### displayNameGenerator? \{#displaynamegenerator\}

```ts
displayNameGenerator?: (fieldName, metadata?) => string;
```

Defined in: packages/rx-model/dist/query-builder/services/schema-parser.service.d.ts:34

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

Defined in: packages/rx-model/dist/query-builder/services/schema-parser.service.d.ts:26

实体元数据映射（用于解析关系字段的目标实体字段）
键为实体名称，值为实体元数据

---

### fieldFilter? \{#fieldfilter\}

```ts
fieldFilter?: (field) => boolean;
```

Defined in: packages/rx-model/dist/query-builder/services/schema-parser.service.d.ts:30

自定义字段过滤器

#### Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `field`   | [`FieldMetadata`](/api/rx-model-angular/interfaces/FieldMetadata.md) |

#### Returns

`boolean`

---

### includeComputedProperties? \{#includecomputedproperties\}

```ts
includeComputedProperties?: boolean;
```

Defined in: packages/rx-model/dist/query-builder/services/schema-parser.service.d.ts:16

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

Defined in: packages/rx-model/dist/query-builder/services/schema-parser.service.d.ts:11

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

Defined in: packages/rx-model/dist/query-builder/services/schema-parser.service.d.ts:21

是否包含关系字段（用于 EXISTS 操作符）

#### Default

```ts
false;
```
