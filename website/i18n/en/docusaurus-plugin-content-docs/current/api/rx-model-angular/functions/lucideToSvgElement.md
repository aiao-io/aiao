# lucideToSvgElement()

```ts
function lucideToSvgElement(icon, color, size?): SVGSVGElement;
```

Defined in: packages/rx-model/dist/entity-table/editors/lucide-svg.d.ts:11

将 `LucideIconData` 转为内联 SVG 元素（DOM API 构造，免疫标记注入）

## Parameters

| Parameter | Type                                                         | Description                              |
| --------- | ------------------------------------------------------------ | ---------------------------------------- |
| `icon`    | [`IconData`](/api/rx-model-angular/type-aliases/IconData.md) | lucide 图标数据                          |
| `color`   | `string`                                                     | stroke 颜色（不合法时回退 currentColor） |
| `size?`   | `number`                                                     | 宽高像素，默认 13                        |

## Returns

`SVGSVGElement`

内联 SVG 元素
