# groupsToOpen()

```ts
function groupsToOpen<T>(nodes, url, known?): string[];
```

Defined in: [rx-admin/src/layout/menu.ts:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L190)

菜单（首次出现或变化后）需要新增展开的分组：此前没见过的分组里，声明了 `expanded` 的，或者位于当前地址路径上的。
已见过的分组不重复展开，因此用户收起过的分组不会被菜单更新重新打开；地址变化时展开当前页所在分组仍用 [activeGroupIds](/api/rx-admin/functions/activeGroupIds.md)。

用法：绑定在首次渲染时传入空的 `known`；之后每次菜单引用变化，把返回值并入展开集合，并把 `known` 更新为 `groupIds(nodes)`。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                     | Description           |
| --------- | ------------------------------------------------------------------------ | --------------------- |
| `nodes`   | readonly [`MenuNode`](/api/rx-admin/interfaces/MenuNode.md)&lt;`T`&gt;[] | 当前菜单树。          |
| `url`     | `string`                                                                 | 当前地址。            |
| `known?`  | `ReadonlySet`&lt;`string`&gt;                                            | 此前已见过的分组 id。 |

## Returns

`string`[]

需要并入展开集合的分组 id。
