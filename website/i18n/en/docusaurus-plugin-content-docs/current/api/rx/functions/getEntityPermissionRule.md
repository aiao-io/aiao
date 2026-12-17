# getEntityPermissionRule()

```ts
function getEntityPermissionRule(metadata, operation): EntityOperationRule | undefined;
```

Defined in: [rx/src/entity/entity-permissions.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L70)

读取实体对某个写操作的规则（US-029）

## Parameters

| Parameter   | Type                                                                                      | Description |
| ----------- | ----------------------------------------------------------------------------------------- | ----------- |
| `metadata`  | `Pick`&lt;[`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md), `"permissions"`&gt; | 实体元数据  |
| `operation` | [`EntityOperation`](/api/rx/type-aliases/EntityOperation.md)                              | 写操作      |

## Returns

\| [`EntityOperationRule`](/api/rx/interfaces/EntityOperationRule.md)
\| `undefined`

规则形式时为该规则；`'both'` / `'system'` 两种简写时为 `undefined`
