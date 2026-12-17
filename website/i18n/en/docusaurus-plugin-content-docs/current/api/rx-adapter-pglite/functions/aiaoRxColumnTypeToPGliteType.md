# aiaoRxColumnTypeToPGliteType()

```ts
function aiaoRxColumnTypeToPGliteType(property): PGliteDataType;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:244](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L244)

将 AiaoRx 属性类型转换为 PGlite 数据类型

加密列无论声明的是哪种 `PropertyType`，实际都物化为 `text`——落盘的是不透明的信封字符串。

## Parameters

| Parameter  | Type                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `property` | [`EntityPropertyMetadata`](/api/rx/type-aliases/EntityPropertyMetadata.md) |

## Returns

`PGliteDataType`
