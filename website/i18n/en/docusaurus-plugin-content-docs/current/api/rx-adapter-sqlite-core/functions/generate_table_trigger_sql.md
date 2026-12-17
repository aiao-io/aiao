# generate_table_trigger_sql()

```ts
function generate_table_trigger_sql(entityMetadata, options): string;
```

Defined in: [rx-adapter-sqlite-core/src/table/trigger\_sql.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table/trigger_sql.ts#L52)

生成表的触发器

## Parameters

| Parameter        | Type                                                       | Description                   |
| ---------------- | ---------------------------------------------------------- | ----------------------------- |
| `entityMetadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | -                             |
| `options`        | `TriggerOptions`                                           | 触发器选项，见 TriggerOptions |

## Returns

`string`
