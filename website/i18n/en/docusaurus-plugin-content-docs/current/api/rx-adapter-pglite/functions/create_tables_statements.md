# create_tables_statements()

```ts
function create_tables_statements<T>(adapter, tableSet, EntityTypes, entities?): Promise<string[]>;
```

Defined in: [rx-adapter-pglite/src/table/create\_tables\_sql.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/table/create_tables_sql.ts#L83)

生成多张表的创建语句列表

按**阶段**排序，而不是按传入顺序边建表边建 trigger：

1. `CREATE SCHEMA`（所有非 public namespace）
2. 全部 `CREATE TABLE` 与 `ADD COLUMN`
3. 全部索引与 `ADD CONSTRAINT`（外键、区间排他：必须等所有表与关系列建完）
4. 全部触发器（仅对 log !== false 的实体）
5. 初始数据 INSERT（可选）

交错生成时，外键会指向还没建的表、trigger 会引用还没建的 change 表，
干净库上依次报 `schema … does not exist` / `relation … does not exist`（PGL-014）。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter     | Type                                                                           | Description            |
| ------------- | ------------------------------------------------------------------------------ | ---------------------- |
| `adapter`     | [`AiaoRxAdapterPGlite`](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGlite.md) | PGlite 适配器实例      |
| `tableSet`    | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                      | -                      |
| `EntityTypes` | `T`[]                                                                          | 实体类型数组           |
| `entities?`   | `InstanceType`&lt;`T`&gt;[]                                                    | 可选的初始数据实体数组 |

## Returns

`Promise`&lt;`string`[]&gt;

逐条可执行的 SQL 语句数组

## Example

```typescript
for (const statement of await create_tables_statements(adapter, [User, Todo])) {
  await adapter.internalQuery(statement);
}
```
