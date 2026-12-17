# createSchemaFromEntities()

```ts
function createSchemaFromEntities(metadataMap, options?): Map<string, FieldMetadata[]>;
```

Defined in: [rx-model/src/query-builder/utils/schema-factory.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/schema-factory.ts#L69)

从多个 EntityMetadata 批量创建字段元数据

## Parameters

| Parameter     | Type                                                                                                      | Description            |
| ------------- | --------------------------------------------------------------------------------------------------------- | ---------------------- |
| `metadataMap` | `Map`&lt;`string`, `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;&gt; | 实体名称到元数据的映射 |
| `options?`    | [`SchemaParserOptions`](/api/rx-model/interfaces/SchemaParserOptions.md)                                  | 解析器选项             |

## Returns

`Map`&lt;`string`, [`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md)[]&gt;

实体名称到字段数组的映射

## Example

```typescript
const entities = new Map([
  ['User', userMetadata],
  ['Post', postMetadata],
  ['Comment', commentMetadata]
]);

const schemas = createSchemaFromEntities(entities, {
  includeForeignKeys: true
});

// 使用结果
const userFields = schemas.get('User');
const postFields = schemas.get('Post');
```
