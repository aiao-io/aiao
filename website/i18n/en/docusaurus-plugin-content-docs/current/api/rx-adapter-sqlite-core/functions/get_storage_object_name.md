# get_storage_object_name()

```ts
function get_storage_object_name(constraintName, metadata, tableSet): string;
```

Defined in: [rx-adapter-sqlite-core/src/table-name-resolver.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table-name-resolver.ts#L156)

库级约束对象（条件唯一索引、区间排他约束）在给定表集里的对象名。

## Parameters

| Parameter        | Type                                                       | Description                                       |
| ---------------- | ---------------------------------------------------------- | ------------------------------------------------- |
| `constraintName` | `string`                                                   | 核心给出的确定性约束名（`storageConstraintName`） |
| `metadata`       | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 约束所在实体的元数据                              |
| `tableSet`       | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)  | 表集                                              |

## Returns

`string`

主表集或没有副本时原样；否则换掉末尾的定义哈希

## Remarks

只换哈希不加后缀：约束名本来就贴着 63 字节上限生成，加后缀会让本来合法的名字超长。
区间排他的触发器名由 `exclusionTriggerNames` 在这个结果上派生。
