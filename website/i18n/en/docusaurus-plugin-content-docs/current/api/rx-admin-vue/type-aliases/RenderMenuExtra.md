# RenderMenuExtra

```ts
type RenderMenuExtra = (props) => unknown;
```

Defined in: [rx-admin-vue/src/types.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L34)

菜单项右侧附加内容（徽标、计数）的作用域插槽签名，对应 React 的 `renderMenuExtra`。
在 [AdminLayout](/api/rx-admin-vue/variables/AdminShellProvider.md) / [Sidebar](/api/rx-admin-vue/variables/AdminShellProvider.md) 上插槽名是 `menu-extra`，在 [MenuTree](/api/rx-admin-vue/variables/AdminShellProvider.md) 上是 `extra`。

## Parameters

| Parameter    | Type                                                                                 |
| ------------ | ------------------------------------------------------------------------------------ |
| `props`      | \{ `node`: [`MenuNode`](/api/rx-admin/interfaces/MenuNode.md)&lt;`Component`&gt;; \} |
| `props.node` | [`MenuNode`](/api/rx-admin/interfaces/MenuNode.md)&lt;`Component`&gt;                |

## Returns

`unknown`
