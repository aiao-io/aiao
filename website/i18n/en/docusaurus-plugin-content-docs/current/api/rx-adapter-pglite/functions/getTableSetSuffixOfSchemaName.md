# getTableSetSuffixOfSchemaName()

```ts
function getTableSetSuffixOfSchemaName(schemaName): string | undefined;
```

Defined in: [rx-adapter-pglite/src/table-name-resolver.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/table-name-resolver.ts#L91)

从目录里的 schema 名认出它属于哪一套影子表集：最后一个 `$` 之后那段是表集后缀的形状就是（US-314 B2.6）。

## Parameters

| Parameter    | Type     | Description                   |
| ------------ | -------- | ----------------------------- |
| `schemaName` | `string` | `pg_namespace` 里的 schema 名 |

## Returns

`string` \| `undefined`

表集后缀；不是影子表集的 schema 返回 `undefined`

## Remarks

只看形状：配置里实体的命名空间恰好以 `$wt_…` 结尾时也会认出一个后缀，调用方要拿命名空间把它排除掉。
