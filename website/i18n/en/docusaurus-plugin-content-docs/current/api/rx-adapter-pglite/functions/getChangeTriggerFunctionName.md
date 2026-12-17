# getChangeTriggerFunctionName()

```ts
function getChangeTriggerFunctionName(metadata, tableSet): string;
```

Defined in: [rx-adapter-pglite/src/table-name-resolver.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/table-name-resolver.ts#L117)

实体变更触发器函数的完全限定名：`"<schema>"."<表名>_change_trigger_fn"`。

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)  | 表集        |

## Returns

`string`

双引号包裹的函数名，可直接插入 SQL

## Remarks

函数按 schema 划分：挂在逻辑命名空间下的话，影子表集的 `CREATE OR REPLACE FUNCTION` 会把主表集那份
（分支 id 是写死的字面量）静默换成自己的，主检出位此后的写入全记到别的分支名下。
