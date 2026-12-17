# EntityRelationMetadataOptions

```ts
type EntityRelationMetadataOptions =
  | EntityRelationOneToOneMetadataOptions
  | EntityRelationOneToManyMetadataOptions
  | EntityRelationManyToOneMetadataOptions
  | EntityRelationManyToManyMetadataOptions;
```

Defined in: [rx/src/entity/relation-types.interface.ts:457](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L457)

实体关系元数据联合类型
包含所有可能的关系类型（一对一、一对多、多对一、多对多）

在定义实体时，可以使用这些关系类型来配置实体之间的关联
系统会根据关系类型自动处理外键、查询和关联操作
