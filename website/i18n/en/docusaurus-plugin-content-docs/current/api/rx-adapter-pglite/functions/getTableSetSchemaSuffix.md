# getTableSetSchemaSuffix()

```ts
function getTableSetSchemaSuffix(tableSet): string;
```

Defined in: [rx-adapter-pglite/src/table-name-resolver.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/table-name-resolver.ts#L80)

一套影子表集的 schema 名后缀：`$<后缀>`。目录里名字以它结尾的 schema 都属于这套表。

## Parameters

| Parameter  | Type                                                      | Description |
| ---------- | --------------------------------------------------------- | ----------- |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md) | 影子表集    |

## Returns

`string`

schema 名后缀

## Remarks

删表集按目录找 schema（US-314 B1.5），覆盖建到一半的、成员已从配置里移除的。前面紧跟的 `$` 让一个后缀不会匹配到
另一个以它结尾的后缀。按后缀比对而不是 `LIKE`：`wt_` 里的下划线在 `LIKE` 里是通配符。
