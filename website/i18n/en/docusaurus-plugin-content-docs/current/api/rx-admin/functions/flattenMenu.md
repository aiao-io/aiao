# flattenMenu()

```ts
function flattenMenu<T>(nodes): MenuNode<T>[];
```

Defined in: [rx-admin/src/layout/menu.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L95)

展开成带路由的节点列表（先序）。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                     | Description |
| --------- | ------------------------------------------------------------------------ | ----------- |
| `nodes`   | readonly [`MenuNode`](/api/rx-admin/interfaces/MenuNode.md)&lt;`T`&gt;[] | 菜单树。    |

## Returns

[`MenuNode`](/api/rx-admin/interfaces/MenuNode.md)&lt;`T`&gt;[]

有 `route` 的节点。
