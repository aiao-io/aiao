# MetadataValidationRule

```ts
type MetadataValidationRule =
  | 'unknownFormat'
  | 'formatTypeMismatch'
  | 'formatOnRelation'
  | 'readonlyOnRelation'
  | 'missingFormatConfig'
  | 'invalidFormatConfig'
  | 'invalidRange'
  | 'missingEnum'
  | 'invalidEnumConfig'
  | 'duplicateEnum'
  | 'enumOptionsMismatch'
  | 'invalidOptionsConfig'
  | 'cardinalityConflict'
  | 'unsupportedRepositorySyncType'
  | 'missingQueryCacheAdapter'
  | 'invalidPermissions'
  | 'invalidAccess'
  | 'invalidManualOrder'
  | 'invalidCheck'
  | 'invalidIndexWhere'
  | 'invalidExclusion'
  | 'invalidGeneratedColumn'
  | 'invalidAdvancedIndex'
  | 'reservedName';
```

Defined in: [rx/src/entity/metadata-validate.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata-validate.ts#L44)

注册期元数据校验规则。

## Remarks

由 [validateEntityMetadata](/api/rx/functions/validateEntityMetadata.md) 产出。
`missingRelationPrimary` / `unsupportedRelationValueType` 属于 [RelationResolutionRule](/api/rx/type-aliases/RelationResolutionRule.md)，
由字段描述 DTO 的生成阶段产出，不在本联合内。
