# CodeEditorHandle

Defined in: [code-editor-react/src/CodeEditor.tsx:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-react/src/CodeEditor.tsx#L42)

CodeEditor 命令式句柄。

## Properties

### host \{#host\}

```ts
readonly host: HTMLDivElement | null;
```

Defined in: [code-editor-react/src/CodeEditor.tsx:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-react/src/CodeEditor.tsx#L46)

宿主 div 元素，未挂载或已卸载时为 null。

---

### view \{#view\}

```ts
readonly view: EditorView | null;
```

Defined in: [code-editor-react/src/CodeEditor.tsx:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-react/src/CodeEditor.tsx#L44)

底层 CodeMirror EditorView，未挂载或已卸载时为 null。

## Methods

### blur() \{#blur\}

```ts
blur(): void;
```

Defined in: [code-editor-react/src/CodeEditor.tsx:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-react/src/CodeEditor.tsx#L47)

#### Returns

`void`

---

### focus() \{#focus\}

```ts
focus(): void;
```

Defined in: [code-editor-react/src/CodeEditor.tsx:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-react/src/CodeEditor.tsx#L48)

#### Returns

`void`
