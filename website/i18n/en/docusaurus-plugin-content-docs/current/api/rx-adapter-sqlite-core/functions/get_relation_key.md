# get_relation_key()

```ts
function get_relation_key(relations, joinTableName, relation): string;
```

Defined in: [rx-adapter-sqlite-core/src/query/sql\_alias.utils.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/sql_alias.utils.ts#L68)

获取关系键

## Parameters

| Parameter       | Type                                                                       |
| --------------- | -------------------------------------------------------------------------- |
| `relations`     | [`RelationPair`](/api/rx-adapter-sqlite-core/interfaces/RelationPair.md)[] |
| `joinTableName` | `string`                                                                   |
| `relation`      | [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) |

## Returns

`string`
