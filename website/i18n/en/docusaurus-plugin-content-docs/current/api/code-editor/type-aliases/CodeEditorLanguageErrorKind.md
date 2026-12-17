# CodeEditorLanguageErrorKind

```ts
type CodeEditorLanguageErrorKind = 'not-found' | 'load-failed';
```

Defined in: [code-editor/src/language-error.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/language-error.ts#L28)

语言失败的类别。

- `not-found`：语言名在候选列表里查不到 —— 属**配置错误**，宿主应当修配置。
- `load-failed`：语言查到了但 `load()` rejected —— 通常是**网络或分包问题**，宿主可以重试。

刻意分成两类：前者重试没有意义，后者重试往往就能恢复。
