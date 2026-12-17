# RX_CAPABILITY_WATERMARK_PREFIX

```ts
const RX_CAPABILITY_WATERMARK_PREFIX: '__rx_capability__:';
```

Defined in: [rx/src/system/capability-watermark.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/capability-watermark.ts#L28)

能力认领水位行的名字前缀

## Remarks

与 `RX_SYSTEM_SCHEMA_WATERMARK_PREFIX` / `RX_CHANGE_CODEC_WATERMARK_PREFIX` 互不重叠，
因此 `readWatermarkVersion()` 读不到这些行、`runMigrations()` 的已执行名字集合也不会与它们撞名。
