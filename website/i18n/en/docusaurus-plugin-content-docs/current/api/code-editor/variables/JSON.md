# JSON

```ts
const JSON: LanguageDescription;
```

Defined in: [code-editor/src/languages.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/languages.ts#L107)

JSON 语言描述，由 `@codemirror/lang-json` 提供**严格 JSON** 解析器。

## Remarks

`alias` 里的 `json5` 是**文件类型别名**，不代表支持 JSON5 语法。它来自上游
`@codemirror/language-data`——上游同样把 `json5` 绑在严格 JSON 解析器上，
CodeMirror 生态没有现成的 JSON5 parser。因此 `findLanguageByName('json5')`
拿到的编辑器在遇到 JSON5 的注释、无引号键、尾逗号时**会产生错误节点**，
表现为语法高亮中断与 lint 报错（CE-003）。

需要真正的 JSON5 编辑体验时，请自行实现 `CodeEditorLanguageDescription`
并通过各端的 `languages` 属性传入 —— 本包不做静默降级。
