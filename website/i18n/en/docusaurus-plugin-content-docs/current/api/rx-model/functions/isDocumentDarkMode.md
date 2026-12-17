# isDocumentDarkMode()

```ts
function isDocumentDarkMode(): boolean;
```

Defined in: [rx-model/src/entity-table/vtable/table-theme.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-theme.ts#L84)

判断当前文档是否处于暗色模式

## Returns

`boolean`

暗色主题或系统暗色时为 true；非浏览器环境返回 false

## Remarks

优先读根节点计算样式的 `color-scheme`：daisyUI 的每个主题（dracula、night、business……）
都会声明它，因此不局限于名为 `dark` 的主题。读不到（`normal` / `light dark` / 无样式引擎）
时再看 `data-theme` 是否恰为 `dark` / `light`，最后跟随系统 `prefers-color-scheme`。
