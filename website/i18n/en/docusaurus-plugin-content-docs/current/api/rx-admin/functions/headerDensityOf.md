# headerDensityOf()

```ts
function headerDensityOf(width, rem): HeaderDensity;
```

Defined in: [rx-admin/src/layout/header-density.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/header-density.ts#L27)

由顶栏宽度推导疏密档。

## Parameters

| Parameter | Type     | Description                                                              |
| --------- | -------- | ------------------------------------------------------------------------ |
| `width`   | `number` | 顶栏宽度（px）。                                                         |
| `rem`     | `number` | 根字号（px），阈值按它换算，字号偏好调大后同样的像素宽度会落在更紧的档。 |

## Returns

[`HeaderDensity`](/api/rx-admin/type-aliases/HeaderDensity.md)

疏密档。
