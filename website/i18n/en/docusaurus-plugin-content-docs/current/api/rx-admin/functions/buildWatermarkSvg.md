# buildWatermarkSvg()

```ts
function buildWatermarkSvg(content, options?): string;
```

Defined in: [rx-admin/src/widgets/watermark.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/watermark.ts#L41)

生成一个平铺单元的 SVG（内嵌旋转文本）。纯函数，不触碰 DOM；文本经 XML 转义。

## Parameters

| Parameter  | Type                                                               | Default value               | Description |
| ---------- | ------------------------------------------------------------------ | --------------------------- | ----------- |
| `content`  | `string`                                                           | `undefined`                 | 水印文案。  |
| `options?` | [`WatermarkOptions`](/api/rx-admin/interfaces/WatermarkOptions.md) | `DEFAULT_WATERMARK_OPTIONS` | 单元参数。  |

## Returns

`string`

SVG 文本。
