# getAiaoRxBackupSchemaFingerprint()

```ts
function getAiaoRxBackupSchemaFingerprint(rx): string;
```

Defined in: [rx/src/backup/backup-target.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-target.ts#L36)

实体结构指纹。

## Parameters

| Parameter | Type                                  | Description        |
| --------- | ------------------------------------- | ------------------ |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 已 `init()` 的实例 |

## Returns

`string`

指纹

## Remarks

取的是 `init()` 之后的实体集合：多对多中间表、仓库生成的实体都在 `SchemaManager.init()` 里补进
`config.entities`，源库连过，目标还没连——两边都以「初始化后」为准才可比。
