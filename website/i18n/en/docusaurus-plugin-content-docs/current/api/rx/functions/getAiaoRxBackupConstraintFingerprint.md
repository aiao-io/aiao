# getAiaoRxBackupConstraintFingerprint()

```ts
function getAiaoRxBackupConstraintFingerprint(rx): string;
```

Defined in: [rx/src/backup/backup-target.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-target.ts#L49)

实体级存储约束指纹（CHECK / 条件唯一索引 / 区间排他），写进清单的 `constraintFingerprint`。

## Parameters

| Parameter | Type                                  | Description        |
| --------- | ------------------------------------- | ------------------ |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 已 `init()` 的实例 |

## Returns

`string`

64 位十六进制 SHA-256

## Remarks

与 [getAiaoRxBackupSchemaFingerprint](/api/rx/functions/getAiaoRxBackupSchemaFingerprint.md) 同样取 `init()` 之后的实体集合。备份端写进清单、恢复端算出期望，
两端共用这一份算法；结构指纹看不见只差这些约束的两份配置，靠它在写目标之前拒绝。
