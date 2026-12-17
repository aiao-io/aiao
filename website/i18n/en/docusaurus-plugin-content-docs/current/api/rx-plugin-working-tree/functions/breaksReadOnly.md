# breaksReadOnly()

```ts
function breaksReadOnly(sql): boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts:799](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts#L799)

这批语句在只读连接上该不该拒：会改数据的语句，加上会改会话状态的 `PRAGMA` / `SET` / `set_config()`。

## Parameters

| Parameter | Type     | Description                        |
| --------- | -------- | ---------------------------------- |
| `sql`     | `string` | 原始语句，可以是以分号分隔的语句批 |

## Returns

`boolean`

有一条该拒即为 `true`；「会改数据」与 [judgeRawWrite](/api/rx-plugin-working-tree/functions/judgeRawWrite.md) 的第 2 步同一口径

## Remarks

只读检出位的只读钩子用它拦 raw 调用（US-313）：那里没有版本化域可问，任何写都拒；会话设置也拒，
因为引擎封印本身就是一条会话状态，一句 `PRAGMA query_only = 0` 就能把它解开。
