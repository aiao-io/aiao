# buildBreadcrumb()

```ts
function buildBreadcrumb<T>(nodes, url, home?): BreadcrumbItem<T>[];
```

Defined in: [rx-admin/src/layout/menu.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L140)

构建面包屑。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                      | Description                                              |
| --------- | ------------------------------------------------------------------------- | -------------------------------------------------------- |
| `nodes`   | readonly [`MenuNode`](/api/rx-admin/interfaces/MenuNode.md)&lt;`T`&gt;[]  | 菜单树。                                                 |
| `url`     | `string`                                                                  | 当前地址。                                               |
| `home?`   | [`BreadcrumbItem`](/api/rx-admin/interfaces/BreadcrumbItem.md)&lt;`T`&gt; | 首页项；传入时作为第一项（对应 `breadcrumb.showHome`）。 |

## Returns

[`BreadcrumbItem`](/api/rx-admin/interfaces/BreadcrumbItem.md)&lt;`T`&gt;[]

面包屑项；没有匹配返回空数组。
