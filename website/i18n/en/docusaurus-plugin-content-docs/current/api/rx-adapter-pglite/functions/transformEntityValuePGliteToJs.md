# transformEntityValuePGliteToJs()

```ts
function transformEntityValuePGliteToJs(metadata, entity): Record<string, unknown>;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:853](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L853)

将实体对象中的所有值从 PGlite 格式转换为 JS 类型
主要用于 AiaoRxChange 表的 patch/inversePatch 字段

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |
| `entity`   | `Record`&lt;`string`, `unknown`&gt;                        | 实体对象    |

## Returns

`Record`&lt;`string`, `unknown`&gt;

转换后的实体对象
