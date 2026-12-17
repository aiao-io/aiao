# RenderHeaderWidget

```ts
type RenderHeaderWidget = (props) => unknown;
```

Defined in: [rx-admin-vue/src/types.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L41)

应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）的作用域插槽签名，对应 React 的 `renderHeaderWidget`。
在 [AdminLayout](/api/rx-admin-vue/variables/AdminShellProvider.md) / [Header](/api/rx-admin-vue/variables/AdminShellProvider.md) / [HeaderWidgets](/api/rx-admin-vue/variables/AdminShellProvider.md) 上插槽名都是 `header-widget`，参数 `widget` 是部件键；
内容包在 `span.admin-widget[data-widget]` 里，位置与显隐由偏好里的顺序决定，没有提供插槽时该部件不显示内容。

## Parameters

| Parameter      | Type                                                                    |
| -------------- | ----------------------------------------------------------------------- |
| `props`        | \{ `widget`: [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md); \} |
| `props.widget` | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)                  |

## Returns

`unknown`
