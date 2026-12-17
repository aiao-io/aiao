# isAiaoRxBackupError()

```ts
function isAiaoRxBackupError(error, code?): error is AiaoRxBackupError;
```

Defined in: [rx/src/backup/backup-error.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-error.ts#L95)

判断一个值是否为指定 code 的 [AiaoRxBackupError](/api/rx/classes/AiaoRxBackupError.md)。

## Parameters

| Parameter | Type                                                                     | Description                  |
| --------- | ------------------------------------------------------------------------ | ---------------------------- |
| `error`   | `unknown`                                                                | 任意捕获值                   |
| `code?`   | [`AiaoRxBackupErrorCode`](/api/rx/type-aliases/AiaoRxBackupErrorCode.md) | 期望的分类；省略时只判断类型 |

## Returns

`error is AiaoRxBackupError`

类型守卫
