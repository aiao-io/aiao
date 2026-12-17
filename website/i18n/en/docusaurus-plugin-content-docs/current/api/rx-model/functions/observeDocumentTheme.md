# observeDocumentTheme()

```ts
function observeDocumentTheme(onChange): () => void;
```

Defined in: [rx-model/src/entity-table/vtable/table-theme.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-theme.ts#L115)

观察文档主题变化：根节点的 `data-theme`、内联 `style`（运行时覆盖的主色 / 圆角写在这里），
以及在没有显式 `data-theme` 时系统明暗的变化。

## Parameters

| Parameter  | Type         | Description          |
| ---------- | ------------ | -------------------- |
| `onChange` | () => `void` | 主题可能已变化时调用 |

## Returns

停止观察的函数；非浏览器环境返回空操作

() => `void`

## Remarks

三端表格都用它触发 VTable 主题重绘。只观察「是否暗色」这个布尔值不够：
浅色 → cupcake、改主色这类变化不翻转布尔值，画布却需要按新的 CSS 变量重绘。
