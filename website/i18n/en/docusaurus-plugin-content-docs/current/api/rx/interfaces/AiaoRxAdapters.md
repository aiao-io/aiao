# AiaoRxAdapters

Defined in: [rx/src/rx-adapter.ts:1264](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1264)

已注册适配器的类型注册表

## Remarks

这个接口**有意为空**：每个适配器包用 `declare module '@aiao/rx'` 把自己的名字
与实现类合并进来（`rx-adapter-sqlite` / `-sqlite-wasm` / `-wa-sqlite` /
`-pglite` / `-sqliteai` 五个包都这么做）。

此前这里带着 `[name: string]: IAiaoRxAdapter` 索引签名，
于是 `keyof AiaoRxAdapters` 恒为 `string`、`AiaoRxAdapters[K]` 恒为 `IAiaoRxAdapter` ——
那五处 `declare module` **一个都没生效**，`getAdapter('sqlite')` 永远只能拿到基接口。
索引签名已删除；「名字可以是任意字符串」这件事改由
[AiaoRxAdapterName](/api/rx/type-aliases/AiaoRxAdapterName.md) 和 `getAdapter` 的宽松重载承担。

## Example

```ts
declare module '@aiao/rx' {
  interface AiaoRxAdapters {
    sqlite: AiaoRxAdapterSqlite;
  }
}
```
