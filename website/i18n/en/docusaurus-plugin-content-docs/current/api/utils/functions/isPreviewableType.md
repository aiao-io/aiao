# isPreviewableType()

```ts
function isPreviewableType(filename): boolean;
```

Defined in: [utils/src/file/index.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/file/index.ts#L57)

判断文件是否属于可预览类型（图片 / 音频 / 视频 / 代码 / 文本）。

只看扩展名，不读文件内容，因此改名即改判定。

## Parameters

| Parameter  | Type     | Description  |
| ---------- | -------- | ------------ |
| `filename` | `string` | 文件名或路径 |

## Returns

`boolean`

扩展名在可预览白名单内则为 `true`；无扩展名或不在名单内返回 `false`
