# findLanguageByName()

```ts
function findLanguageByName(name, supportedLanguages?): CodeEditorLanguageDescription | null;
```

Defined in: [code-editor/src/languages.ts:218](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/languages.ts#L218)

## Parameters

| Parameter             | Type                                                                                                       | Default value       |
| --------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------- |
| `name`                | `string`                                                                                                   | `undefined`         |
| `supportedLanguages?` | readonly [`CodeEditorLanguageDescription`](/api/code-editor/interfaces/CodeEditorLanguageDescription.md)[] | `SUPPORT_LANGUAGES` |

## Returns

\| [`CodeEditorLanguageDescription`](/api/code-editor/interfaces/CodeEditorLanguageDescription.md)
\| `null`
