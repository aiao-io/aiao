# ENTITY_FIELDS_DTO_VERSION

```ts
const ENTITY_FIELDS_DTO_VERSION: 1 = 1;
```

Defined in: [rx/src/entity/entity-field.utils.ts:182](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-field.utils.ts#L182)

字段描述 DTO 的协议版本。

## Remarks

唯一真相源：`describeEntityFields()` 写入它，`parseEntityFieldsDescriptor()` 先校验它。
版本不匹配一律解析失败，不做跨版本兼容。
