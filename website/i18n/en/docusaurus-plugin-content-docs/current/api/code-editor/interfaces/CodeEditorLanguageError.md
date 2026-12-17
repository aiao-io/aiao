# CodeEditorLanguageError

Defined in: [code-editor/src/language-error.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/language-error.ts#L31)

一次语言失败的结构化描述。

## Properties

### cause \{#cause\}

```ts
readonly cause: unknown;
```

Defined in: [code-editor/src/language-error.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/language-error.ts#L39)

`load-failed` 时为 loader 的 rejection 值（任意类型）；`not-found` 时为 `undefined`。

---

### kind \{#kind\}

```ts
readonly kind: CodeEditorLanguageErrorKind;
```

Defined in: [code-editor/src/language-error.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/language-error.ts#L33)

失败类别，见 [CodeEditorLanguageErrorKind](/api/code-editor/type-aliases/CodeEditorLanguageErrorKind.md)。

---

### language \{#language\}

```ts
readonly language: string;
```

Defined in: [code-editor/src/language-error.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/language-error.ts#L35)

触发失败的语言名，原样保留大小写以便直接回显给用户。

---

### message \{#message\}

```ts
readonly message: string;
```

Defined in: [code-editor/src/language-error.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/language-error.ts#L37)

稳定的可读描述，三端同文案；不适合直接展示给终端用户，仅供日志与调试。
