# verifyPGliteRestored()

```ts
function verifyPGliteRestored(db, manifest, target): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/backup/restore-pglite-database.ts:185](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/restore-pglite-database.ts#L185)

校验恢复出来的库确实是 manifest 声明的那个库，而不只是一堆摘要正确的字节。

## Parameters

| Parameter  | Type                                                                      | Description                                          |
| ---------- | ------------------------------------------------------------------------- | ---------------------------------------------------- |
| `db`       | [`PGliteQueryable`](/api/rx-adapter-pglite/interfaces/PGliteQueryable.md) | 已在恢复出的数据目录上启动的 PGlite 或等价的查询入口 |
| `manifest` | [`AiaoRxBackupManifest`](/api/rx/interfaces/AiaoRxBackupManifest.md)      | 归档 manifest                                        |
| `target`   | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                     | 恢复目标的实例：按它声明的身份核对恢复出来的库       |

## Returns

`Promise`&lt;`void`&gt;

## Remarks

在恢复目标对外可见之前调用：引擎兼容键、系统表结构版本与变更编码版本都要与 manifest 一致；
库里绑定的身份必须与目标实例声明的一致（US-040：别人的备份不进当前身份的库）。
桌面 host 上的恢复经 IPC 查询目标运行时，同样走这一份校验。

## Throws

AiaoRxBackupError `corrupt_archive`，`details.field` 指出不一致的字段；
`incompatible_archive`（`details.field` 为 `identity`）：库里绑定的是别的身份
