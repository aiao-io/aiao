# getAiaoRxBackupAuthDomain()

```ts
function getAiaoRxBackupAuthDomain(rx): string | null;
```

Defined in: [rx/src/backup/backup-target.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-target.ts#L21)

加密认证域：有实体声明加密列时为库名（与 keyring 的 namespace 同源），否则 `null`。

## Parameters

| Parameter | Type                                  | Description        |
| --------- | ------------------------------------- | ------------------ |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 已 `init()` 的实例 |

## Returns

`string` \| `null`

认证域

## Remarks

备份端写进 manifest、恢复端拿来比较，两端必须是同一个算法，所以放在核心而不是各 adapter 里各写一份。
