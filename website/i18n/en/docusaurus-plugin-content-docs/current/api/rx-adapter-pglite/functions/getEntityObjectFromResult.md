# getEntityObjectFromResult()

```ts
function getEntityObjectFromResult(metadata, row, opts?): Promise<Record<string, unknown>>;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:629](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L629)

从 PGlite 结果行获取实体对象数据
PGlite 返回行作为对象，主要用于类型转换

## Parameters

| Parameter  | Type                                                                          | Description                                                                                                                                  |
| ---------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                    | -                                                                                                                                            |
| `row`      | `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;                         | -                                                                                                                                            |
| `opts?`    | [`EncryptionContext`](/api/rx-adapter-pglite/interfaces/EncryptionContext.md) | 可选加密上下文；当包含 keyring 时，自动解密 envelope 字符串列。 任一列解密失败时，整行拒绝并清空已成功解密的明文（partial-failure policy）。 |

## Returns

`Promise`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;
