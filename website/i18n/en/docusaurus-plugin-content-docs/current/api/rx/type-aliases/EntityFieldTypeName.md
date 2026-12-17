# EntityFieldTypeName

```ts
type EntityFieldTypeName = `${PropertyType}` | 'oneToOne' | 'manyToOne' | 'computed';
```

Defined in: [rx/src/entity/entity-value.utils.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L41)

[EntityFieldType](/api/rx/type-aliases/EntityFieldType.md) 的字符串字面量视图。

## Remarks

`PropertyType` 是字符串枚举，直接用 [EntityFieldType](/api/rx/type-aliases/EntityFieldType.md) 做参数类型会拒绝 `'date'` 这类
字面量，逼所有调用方 import 枚举——对公开工具是无谓的破坏性变更。模板字面量类型取出枚举的
字符串值集合，既接受枚举成员也接受等价字面量，同时仍然拒绝枚举外的任意字符串。
