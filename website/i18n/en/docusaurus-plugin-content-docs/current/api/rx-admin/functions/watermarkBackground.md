# watermarkBackground()

```ts
function watermarkBackground(content): string;
```

Defined in: [rx-admin/src/widgets/watermark.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/watermark.ts#L57)

生成可直接用作 `background-image` 的 CSS `url(...)`。

## Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `content` | `string` | 水印文案。  |

## Returns

`string`

CSS 值；文案为空返回空串。
