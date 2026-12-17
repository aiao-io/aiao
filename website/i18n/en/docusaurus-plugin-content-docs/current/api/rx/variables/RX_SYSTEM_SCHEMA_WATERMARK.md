# RX_SYSTEM_SCHEMA_WATERMARK

```ts
const RX_SYSTEM_SCHEMA_WATERMARK: '__rx_system_schema__:10';
```

Defined in: [rx/src/system/migration.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L102)

当前系统表结构水位行的完整名字，适配器 `migrateSystemSchema()` 补记时写入这一条

## Remarks

由前缀与 [RX\_SYSTEM\_SCHEMA\_VERSION](/api/rx/variables/RX_SYSTEM_SCHEMA_VERSION.md) 模板拼接而成，因此 bump 版本号会自动带着它走——
这也是「常量停在旧值不会让任何一处编译失败」的来源，见 [RX\_SYSTEM\_SCHEMA\_VERSION](/api/rx/variables/RX_SYSTEM_SCHEMA_VERSION.md) 的说明。
