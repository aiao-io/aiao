# getFileCategory()

```ts
function getFileCategory(filename): 'image' | 'audio' | 'video' | 'code' | 'text' | 'archive' | 'unknown';
```

Defined in: [utils/src/file/index.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/file/index.ts#L83)

按扩展名归类文件。

分类互斥且**按固定顺序**匹配：image → audio → video → code → text → archive。
同时出现在多个集合里的扩展名（如 `ogg` 既是音频又是视频）落在靠前的那一类。

## Parameters

| Parameter  | Type     | Description  |
| ---------- | -------- | ------------ |
| `filename` | `string` | 文件名或路径 |

## Returns

`"image"` \| `"audio"` \| `"video"` \| `"code"` \| `"text"` \| `"archive"` \| `"unknown"`

分类名；无扩展名或不在任何集合内返回 `'unknown'`
