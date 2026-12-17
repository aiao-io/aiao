# getAiaoRxSystemVersionState()

```ts
function getAiaoRxSystemVersionState(migrationNames): AiaoRxSystemVersionState;
```

Defined in: [rx/src/system/migration.ts:290](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L290)

从迁移名集合里解出两个版本号。

## Parameters

| Parameter        | Type                       | Description                               |
| ---------------- | -------------------------- | ----------------------------------------- |
| `migrationNames` | `Iterable`&lt;`string`&gt; | `rx_migration` 全表的 `name` 列，顺序无关 |

## Returns

[`AiaoRxSystemVersionState`](/api/rx/interfaces/AiaoRxSystemVersionState.md)

两个号各自的最大值；没有对应水位行时为 `0`

## Throws

[UnsupportedAiaoRxSystemVersionError](/api/rx/classes/UnsupportedAiaoRxSystemVersionError.md) 任一水位行的版本段畸形时

## Remarks

取 `max` 而不是「最后一条」：水位行是历次迁移累积下来的，一个升到 6 的库里
`__rx_system_schema__:4` 那行仍在（迁移记录不删，删了等于丢掉执行历史），
而迁移表的读取顺序不保证。

用户自己的迁移名一律被跳过（前缀不匹配即 `undefined`），不会误判成水位。
