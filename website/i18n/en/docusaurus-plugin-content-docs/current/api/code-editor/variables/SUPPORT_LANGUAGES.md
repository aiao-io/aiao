# SUPPORT_LANGUAGES

```ts
const SUPPORT_LANGUAGES: readonly LanguageDescription[];
```

Defined in: [code-editor/src/languages.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/languages.ts#L213)

全部内置语言描述：上游 `@codemirror/language-data` 的语言，加上本仓覆盖的 15 个。

## Remarks

类型刻意保持 CodeMirror 的 `LanguageDescription`，而不是本包的结构化
[CodeEditorLanguageDescription](/api/code-editor/interfaces/CodeEditorLanguageDescription.md)。后者缺少 `LanguageDescription` 的私有字段
（`loadFunc` / `loading`），标称类型无法回流，把这个数组喂给
`LanguageDescription.matchFilename()` / `matchLanguageName()` 会直接编译失败（CE-001）——
而按文件名匹配语言正是消费者最常见的用法。

`satisfies` 保证它仍然满足本包对外承诺的结构约束（三端的 `languages` 属性用它做**入参**类型），
同时把推断出的类型留在 `readonly LanguageDescription[]`。
