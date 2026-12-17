# createEntitySyncResolver()

```ts
function createEntitySyncResolver(databaseSync, overrides?, junctionEndpointsOf?): EntitySyncResolver;
```

Defined in: [rx/src/sync-contract/entity-sync-resolver.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/entity-sync-resolver.ts#L98)

构造实体同步配置解析器。

## Parameters

| Parameter              | Type                                                                                                                                                          | Description                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `databaseSync`         | [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| `undefined`                                                                                           | 数据库级默认 `sync`                                                        |
| `overrides?`           | `ReadonlyMap`&lt;`Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;, [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md)&gt; | 实例级覆盖，以实体元数据为键；内部改按 `namespace:name` 查，省略即没有覆盖 |
| `junctionEndpointsOf?` | [`JunctionEndpointsLookup`](/api/rx/type-aliases/JunctionEndpointsLookup.md)                                                                                  | 查多对多中间表的两端；省略时中间表与普通实体一样解析                       |

## Returns

[`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md)

解析器

## Remarks

中间表跟随两端（US-228）：两端按给出的顺序看，第一个只在本地或不同步的一端（`local` / `none`）的配置
就是中间表的配置；两端都同步时中间表照旧按装饰器与数据库默认解析。中间表不能被 `syncOverrides`
直接覆盖（它不是接入方注册的实体），访客把两端设成只存本地时，中间表因此不会还按库级默认推拉。
两端是 `Filter` / `QueryCache` 的多对多不在支持范围内，按数据库默认解析。

## Example

```ts
const resolver = createEntitySyncResolver(rx.config.sync);
resolver.resolveType(Todo); // 'full'
```
