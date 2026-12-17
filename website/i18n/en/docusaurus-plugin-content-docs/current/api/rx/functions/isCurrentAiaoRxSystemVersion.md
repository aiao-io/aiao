# isCurrentAiaoRxSystemVersion()

```ts
function isCurrentAiaoRxSystemVersion(state): boolean;
```

Defined in: [rx/src/system/migration.ts:341](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L341)

判断库是否已经停在当前水位，两个号都相等才算。

## Parameters

| Parameter | Type                                                                         | Description                                                                            |
| --------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `state`   | [`AiaoRxSystemVersionState`](/api/rx/interfaces/AiaoRxSystemVersionState.md) | [getAiaoRxSystemVersionState](/api/rx/functions/getAiaoRxSystemVersionState.md) 的结果 |

## Returns

`boolean`

两个号都与本进程常量相等时返回 `true`

## Remarks

各适配器 `migrateSystemSchema()` 唯一的门：`true` 直接返回，`false` 走那一整块**幂等**修复。
因为幂等，停在 4、停在 5、和全新的 `0` 共用同一条路径，适配器不需要按版本分支
（见 [RX\_SYSTEM\_SCHEMA\_VERSION](/api/rx/variables/RX_SYSTEM_SCHEMA_VERSION.md) 里 6 号水位的说明）。

用**相等**而不是 `>=`：库比进程新时这里返回 `false` 会把它推进迁移路径，
而那份 DDL 只认得往当前水位补。该情况由 [assertSupportedAiaoRxSystemVersions](/api/rx/functions/assertSupportedAiaoRxSystemVersions.md) 在更早处拦掉，
两者必须成对调用。
