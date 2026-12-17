# EntityRelationFieldDescriptor

```ts
type EntityRelationFieldDescriptor = EntityToManyRelationFieldDescriptor | EntityToOneRelationFieldDescriptor;
```

Defined in: [rx/src/entity/entity-field.utils.ts:321](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-field.utils.ts#L321)

关系字段描述。用顶层 `cardinality` 收窄到具体分支。
