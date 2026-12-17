# get_table_name()

```ts
function get_table_name(name, namespace): string;
```

Defined in: [rx-adapter-sqlite-core/src/table-name-resolver.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table-name-resolver.ts#L40)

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

只拼字符串、不判表集。业务实体一律走 [get\_table\_name\_by\_metadata](/api/rx-adapter-sqlite-core/functions/get_table_name_by_metadata.md)；
这里给的只是主表集那一套的名字。
