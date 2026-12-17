# assertAiaoRxBackupCompatible()

```ts
function assertAiaoRxBackupCompatible(manifest, expected): void;
```

Defined in: [rx/src/backup/backup-manifest.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-manifest.ts#L161)

判定归档能否恢复到目标配置。

## Parameters

| Parameter  | Type                                                                           | Description                                                                        |
| ---------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `manifest` | [`AiaoRxBackupManifest`](/api/rx/interfaces/AiaoRxBackupManifest.md)           | [parseAiaoRxBackupManifest](/api/rx/functions/parseAiaoRxBackupManifest.md) 的结果 |
| `expected` | [`AiaoRxBackupCompatibility`](/api/rx/interfaces/AiaoRxBackupCompatibility.md) | 目标侧期望                                                                         |

## Returns

`void`

## Remarks

相等性检查：adapter 名、引擎、引擎数据兼容键、系统表结构版本、变更编码版本、实体结构指纹；
归档带约束指纹时它也要相等（0.0.28 及更早的归档没有这一项，只比其余各项）。
扩展只要求归档用到的全部由目标提供。AiaoRx 版本、引擎完整版本、源存储后端、创建时间只记录不比较。
加密归档要求目标认证域完全相同（`auth_domain_mismatch`），一边加密一边不加密报 `incompatible_archive`。

## Throws

AiaoRxBackupError `incompatible_archive` / `auth_domain_mismatch`
