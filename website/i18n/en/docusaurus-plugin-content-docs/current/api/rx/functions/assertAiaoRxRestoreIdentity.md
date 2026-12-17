# assertAiaoRxRestoreIdentity()

```ts
function assertAiaoRxRestoreIdentity(rx, migrationNames): void;
```

Defined in: [rx/src/backup/backup-target.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-target.ts#L64)

恢复之前核对归档里的库绑定的身份（US-040）：库绑定了别的身份就拒绝，一个身份的备份不能恢复进另一个身份的库。

## Parameters

| Parameter        | Type                                  | Description                                              |
| ---------------- | ------------------------------------- | -------------------------------------------------------- |
| `rx`             | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 恢复目标的实例                                           |
| `migrationNames` | readonly `string`[]                   | 恢复出来的库里 `rx_migration` 全表的 `name` 列，顺序无关 |

## Returns

`void`

## Throws

[AiaoRxBackupError](/api/rx/classes/AiaoRxBackupError.md) `incompatible_archive`（`details.field` 为 `identity`）：库里绑定的是别的身份；
`corrupt_archive`（同一字段）：库里的首次绑定没有完成

## Remarks

目标没有声明 `identity`、库没有绑定、或绑定的正是目标的身份时放行；没有绑定的库由第一次连接就地绑定到目标的身份
（US-035）。判定与打开库时用的是同一个原语，两处口径不会分叉。各 adapter 在恢复事务提交之前调用，拒绝时整笔回滚。
