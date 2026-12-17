# EntityFieldDescriptor

```ts
type EntityFieldDescriptor =
  EntityComputedFieldDescriptor | EntityPropertyFieldDescriptor | EntityRelationFieldDescriptor;
```

Defined in: [rx/src/entity/entity-field.utils.ts:324](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-field.utils.ts#L324)

单个字段的描述。用 `source` 收窄到具体分支（INV-5）。
