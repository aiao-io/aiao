# createBootstrapScript()

```ts
function createBootstrapScript(options): string;
```

Defined in: [rx-admin/src/bootstrap.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/bootstrap.ts#L17)

生成放在 `<head>` 里的内联脚本：在 JS 包加载之前就把已保存的主题、主色、圆角、字号与灰 / 弱色模式
写到 `<html>` 上，避免首屏闪烁。逻辑与外壳 `attach()` 写入的结果一致（有对拍测试守着）。

## Parameters

| Parameter | Type                                                                           | Description                      |
| --------- | ------------------------------------------------------------------------------ | -------------------------------- |
| `options` | [`BootstrapScriptOptions`](/api/rx-admin/interfaces/BootstrapScriptOptions.md) | 存储键与 `system` 对应的主题名。 |

## Returns

`string`

可直接放进 `<script>` 标签的 JS 文本。
