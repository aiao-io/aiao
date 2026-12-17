# pickThemes()

```ts
function pickThemes(names): ThemeOption[];
```

Defined in: [rx-admin/src/theme/themes.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/theme/themes.ts#L63)

从外壳目录里按名字挑选主题；daisyUI 主题需由应用样式启用。

## Parameters

| Parameter | Type                | Description              |
| --------- | ------------------- | ------------------------ |
| `names`   | readonly `string`[] | 主题名，顺序即展示顺序。 |

## Returns

[`ThemeOption`](/api/rx-admin/interfaces/ThemeOption.md)[]

主题选项。

## Throws

名字不在目录中时抛错。
