# menuSource()

```ts
function menuSource<T>(shell): PaletteSource;
```

Defined in: [rx-admin/src/shell/builtins.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/builtins.ts#L59)

菜单来源：每个带路由的菜单项一条（带路由的节点也照常收录它的后代），副标题是它所在的父级路径。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                              | Description |
| --------- | ----------------------------------------------------------------- | ----------- |
| `shell`   | [`AdminShell`](/api/rx-admin/interfaces/AdminShell.md)&lt;`T`&gt; | 外壳。      |

## Returns

[`PaletteSource`](/api/rx-admin/interfaces/PaletteSource.md)

同步来源。
