# resolvePGliteInitOptions()

```ts
function resolvePGliteInitOptions(dbName, options, serverExtensions?): ResolvedPGliteClientOptions;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L74)

把 [PGliteClientOptions](/api/rx-adapter-pglite/interfaces/PGliteClientOptions.md) 规范化为 PGlite 构造函数能直接消费的形状。

- `store: 'memory'` 时不设 `dataDir`，并默认开启 `relaxedDurability`
- 其他情况 `dataDir` 默认为 `idb://<dbName>`
- 强制注入 `live` extension（liveQuery 依赖）
- 按实体元数据注入适配器负责的服务端扩展（目前只有区间排他要的 `btree_gist`）

公开导出供单测与高级用户预计算配置，正常使用无需直接调用。

## Parameters

| Parameter           | Type                                                                                                          | Default value                 | Description                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------- |
| `dbName`            | `string`                                                                                                      | `undefined`                   | 数据库名（用作 IndexedDB key）                                       |
| `options`           | [`PGliteClientOptions`](/api/rx-adapter-pglite/interfaces/PGliteClientOptions.md)                             | `undefined`                   | 原始用户选项                                                         |
| `serverExtensions?` | [`PGliteServerExtensionRequirements`](/api/rx-adapter-pglite/interfaces/PGliteServerExtensionRequirements.md) | `NO_PGLITE_SERVER_EXTENSIONS` | 适配器按实体元数据装载的服务端扩展，见 `pglite-server-extensions.ts` |

## Returns

`ResolvedPGliteClientOptions`

规范化后的 PGlite 选项
