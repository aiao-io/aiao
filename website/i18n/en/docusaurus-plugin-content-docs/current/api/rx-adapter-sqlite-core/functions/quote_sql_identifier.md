# quote_sql_identifier()

```ts
function quote_sql_identifier(name): string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:532](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L532)

将标识符（表名、列名、触发器名等）转义为双引号引用的 SQL 标识符。

## Parameters

| Parameter | Type     | Description  |
| --------- | -------- | ------------ |
| `name`    | `string` | 标识符字符串 |

## Returns

`string`

双引号引用的 SQL 标识符

## Throws

AiaoRxError 标识符为空或含 NUL 时

## Remarks

直接复用核心的 [quoteSqlIdentifier](/api/rx/functions/quoteSqlIdentifier.md)，不另写一份：两份转义规则一旦分叉，
分叉的必然是**拒绝哪些输入**而不是加引号的写法——本适配器这份原先对空串与 NUL
一律放行，而 SQLite 在 NUL 处**静默截断**，拼出来的是一条语法正确、打在别的名字上的语句。
