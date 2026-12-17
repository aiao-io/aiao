# moveHiddenWidget()

```ts
function moveHiddenWidget(widget, from, to): WidgetKey[];
```

Defined in: [rx-admin/src/widgets/widget-order.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-order.ts#L37)

在隐藏项内重排：只移动隐藏项，可见项相对顺序不变并保持在头部。

## Parameters

| Parameter       | Type                                                                                                                                         | Description                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `widget`        | \{ `hidden`: [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]; `order`: [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]; \} | 偏好里的部件配置。                                                       |
| `widget.hidden` | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]                                                                                     | 被隐藏的部件；`preferences` 与登记时标记为不可隐藏的自定义部件不可隐藏。 |
| `widget.order`  | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]                                                                                     | 部件顺序，始终是内置部件与已登记自定义部件的一个排列。                   |
| `from`          | `number`                                                                                                                                     | 隐藏列表内的起始下标。                                                   |
| `to`            | `number`                                                                                                                                     | 隐藏列表内的目标下标。                                                   |

## Returns

[`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]

新的完整顺序；下标越界或不变时返回原顺序副本。
