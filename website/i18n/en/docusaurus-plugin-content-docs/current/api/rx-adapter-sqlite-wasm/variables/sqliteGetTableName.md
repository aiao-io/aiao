# sqliteGetTableName

```ts
const sqliteGetTableName: (name, namespace) => string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/table-name-resolver.d.ts:13

拼主表集的物理名：`<命名空间>$<逻辑名>`。

## Parameters

| Parameter   | Type     | Description |
| ----------- | -------- | ----------- |
| `name`      | `string` | 逻辑名      |
| `namespace` | `string` | 命名空间    |

## Returns

`string`

未加引号的物理名

## Remarks

只拼字符串、不判表集。业务实体一律走 [get\_table\_name\_by\_metadata](/api/rx-adapter-sqlite-wasm/variables/sqliteGetTableNameByMetadata.md)；
这里给的只是主表集那一套的名字。
