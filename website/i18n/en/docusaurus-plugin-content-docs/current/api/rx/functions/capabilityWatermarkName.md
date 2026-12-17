# capabilityWatermarkName()

```ts
function capabilityWatermarkName(claim): string;
```

Defined in: [rx/src/system/capability-watermark.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/capability-watermark.ts#L72)

把一次能力认领编码成迁移行名

## Parameters

| Parameter | Type                                                                   | Description          |
| --------- | ---------------------------------------------------------------------- | -------------------- |
| `claim`   | [`AiaoRxCapabilityClaim`](/api/rx/interfaces/AiaoRxCapabilityClaim.md) | 能力、版本与包说明符 |

## Returns

`string`

`rx_migration."name"` 的行名
