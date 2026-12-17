# pgliteServerExtensionRequirementsOf()

```ts
function pgliteServerExtensionRequirementsOf(entities, resolveMetadata?): PGliteServerExtensionRequirements;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L42)

一组实体要求适配器装载的 PGlite 服务端扩展（见 `pglite-server-extensions.ts`）：
有实体声明了区间排他（`exclusions`）即要 `btree_gist`。

## Parameters

| Parameter          | Type                                                                     | Default value       | Description                            |
| ------------------ | ------------------------------------------------------------------------ | ------------------- | -------------------------------------- |
| `entities`         | readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[]            | `undefined`         | 参与建库的实体（`rx.config.entities`） |
| `resolveMetadata?` | (`entity`) => [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | `getEntityMetadata` | -                                      |

## Returns

[`PGliteServerExtensionRequirements`](/api/rx-adapter-pglite/interfaces/PGliteServerExtensionRequirements.md)

## Remarks

浏览器 / Node 下适配器据此自动装载；桌面端（Electron）的 PGlite 由宿主在主进程创建，
宿主用同一个判定决定要不要在 `createRuntime` 里装 `@electric-sql/pglite/contrib/btree_gist`。
