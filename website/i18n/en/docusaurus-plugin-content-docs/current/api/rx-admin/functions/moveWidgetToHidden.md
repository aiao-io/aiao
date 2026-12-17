# moveWidgetToHidden()

```ts
function moveWidgetToHidden(widget, key, index): object;
```

Defined in: [rx-admin/src/widgets/widget-order.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-order.ts#L54)

把可见部件拖进隐藏区：从可见列表移到「已隐藏」列表的指定位置（相对隐藏项的下标），
顺序重建为可见项在前、隐藏项在后。不可隐藏的部件（如设置入口）调用方要自行拦截。

## Parameters

| Parameter       | Type                                                                                                                                         | Description                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `widget`        | \{ `hidden`: [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]; `order`: [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]; \} | 偏好里的部件配置。                                                       |
| `widget.hidden` | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]                                                                                     | 被隐藏的部件；`preferences` 与登记时标记为不可隐藏的自定义部件不可隐藏。 |
| `widget.order`  | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)[]                                                                                     | 部件顺序，始终是内置部件与已登记自定义部件的一个排列。                   |
| `key`           | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md)                                                                                       | 部件键。                                                                 |
| `index`         | `number`                                                                                                                                     | 插入到隐藏列表的下标，越界时夹取到两端。                                 |

## Returns

新的部件配置；部件不在可见列表时返回原配置副本。

### hidden

```ts
hidden: WidgetKey[];
```

被隐藏的部件；`preferences` 与登记时标记为不可隐藏的自定义部件不可隐藏。

### order

```ts
order: WidgetKey[];
```

部件顺序，始终是内置部件与已登记自定义部件的一个排列。
