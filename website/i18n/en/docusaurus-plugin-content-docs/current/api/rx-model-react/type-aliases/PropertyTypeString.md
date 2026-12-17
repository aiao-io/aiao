# PropertyTypeString

```ts
type PropertyTypeString =
  | 'uuid'
  | 'string'
  | 'enum'
  | 'number'
  | 'integer'
  | 'bigint'
  | 'boolean'
  | 'date'
  | 'binary'
  | 'stringArray'
  | 'numberArray'
  | 'keyValue'
  | 'json'
  | 'oneToOne'
  | 'manyToOne'
  | 'computed';
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:12

实体属性类型字符串字面量
与 `@aiao/rx` 的 `PropertyType` 枚举值一一对应，另扩展关系类型与计算属性
