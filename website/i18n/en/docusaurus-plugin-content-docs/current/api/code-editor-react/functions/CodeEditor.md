# CodeEditor()

```ts
function CodeEditor(__namedParameters): Element;
```

Defined in: [code-editor-react/src/CodeEditor.tsx:292](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-react/src/CodeEditor.tsx#L292)

CodeMirror 代码编辑器 React 组件

## Parameters

| Parameter           | Type                                                                      |
| ------------------- | ------------------------------------------------------------------------- |
| `__namedParameters` | [`CodeEditorProps`](/api/code-editor-react/interfaces/CodeEditorProps.md) |

## Returns

`Element`

## Example

```tsx
import { CodeEditor } from '@aiao/code-editor-react';

function App() {
  const [code, setCode] = useState('SELECT * FROM users');

  return <CodeEditor value={code} onChange={setCode} language="sql" theme="dark" />;
}
```
