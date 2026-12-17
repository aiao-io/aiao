# createSchemaFromEntities()

```ts
function createSchemaFromEntities(metadataMap, options?): Map<string, FieldMetadata[]>;
```

Defined in: packages/rx-model/dist/query-builder/utils/schema-factory.d.ts:59

从多个 EntityMetadata 批量创建字段元数据

## Parameters

| Parameter     | Type                                                                                                      | Description            |
| ------------- | --------------------------------------------------------------------------------------------------------- | ---------------------- |
| `metadataMap` | `Map`&lt;`string`, `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;&gt; | 实体名称到元数据的映射 |
| `options?`    | [`SchemaParserOptions`](/api/rx-model-angular/interfaces/SchemaParserOptions.md)                          | 解析器选项             |

## Returns

`Map`&lt;`string`, [`FieldMetadata`](/api/rx-model-angular/interfaces/FieldMetadata.md)[]&gt;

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
