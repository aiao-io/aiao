# codeEditorLanguageNotFound()

```ts
function codeEditorLanguageNotFound(language): CodeEditorLanguageError;
```

Defined in: [code-editor/src/language-error.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/language-error.ts#L48)

构造「语言名查不到」的错误载荷。

## Parameters

| Parameter  | Type     | Description      |
| ---------- | -------- | ---------------- |
| `language` | `string` | 未能解析的语言名 |

## Returns

[`CodeEditorLanguageError`](/api/code-editor/interfaces/CodeEditorLanguageError.md)

`kind` 为 `'not-found'` 的载荷，`cause` 为 `undefined`
