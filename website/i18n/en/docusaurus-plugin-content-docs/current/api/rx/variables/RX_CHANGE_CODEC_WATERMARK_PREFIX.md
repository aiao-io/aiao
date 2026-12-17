# RX_CHANGE_CODEC_WATERMARK_PREFIX

```ts
const RX_CHANGE_CODEC_WATERMARK_PREFIX: '__rx_change_codec__:';
```

Defined in: [rx/src/system/migration.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L93)

变更编解码版本水位行的名字前缀

## Remarks

与 [RX\_SYSTEM\_SCHEMA\_WATERMARK\_PREFIX](/api/rx/variables/RX_SYSTEM_SCHEMA_WATERMARK_PREFIX.md) 同一套机制、同一条「发布后不可改」的约束，
但两个号**必须各占一行**：codec 版本管的是 `rx_change` 里已落盘负载的解码方式，
没有迁移阶梯（旧客户端读不懂新负载，只能升客户端）；schema 版本管的是表结构，落后可补。
合成一行就没法让 [UnsupportedAiaoRxSystemVersionError](/api/rx/classes/UnsupportedAiaoRxSystemVersionError.md) 回答「该升客户端还是该跑迁移」。
